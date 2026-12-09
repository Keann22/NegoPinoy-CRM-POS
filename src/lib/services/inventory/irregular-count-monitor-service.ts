import type { SupabaseClient } from '@supabase/supabase-js';
import type { IrregularCountMonitorReport, IrregularFlagReview } from '@/types/inventory-guardian.types';
import { fetchAllPages } from '../procurement-demand-service';
import type { RawAuditRow, ShelfLedgerEvent } from './irregular-count-rules';
import { analyzeIrregularCounts } from './irregular-count-report';

function formatProductName(product: any): { name: string; sku: string | null; shelfStock: number | null } {
  const p = Array.isArray(product) ? product[0] : product;
  if (!p) return { name: 'Unknown Product', sku: null, shelfStock: null };
  const baseName = String(p.name || 'Unknown Product');
  const variant = p.variant_name ? String(p.variant_name) : null;
  const displayName = variant && !baseName.includes(variant) ? `${baseName} [${variant}]` : baseName;
  return {
    name: displayName,
    sku: p.sku || null,
    shelfStock: p.shelf_stock != null ? Number(p.shelf_stock) : null,
  };
}

/**
 * Queries physical count audits and shelf ledger events over the requested
 * window (+3d buffer for conflict pairs) plus the owners' reviews, and produces
 * an owner report.
 */
export async function getIrregularCountMonitorReport(
  supabase: SupabaseClient,
  days = 14
): Promise<IrregularCountMonitorReport> {
  const nowMs = Date.now();
  const safeDays = Math.min(60, Math.max(1, Math.round(days)));
  const fetchCutoffIso = new Date(nowMs - (safeDays + 3) * 24 * 60 * 60 * 1000).toISOString();

  const rawRows = await fetchAllPages<any>((from, to) =>
    supabase
      .from('inventory_guardian_memory')
      .select(
        'id, product_id, physical_count, system_stock_before, system_stock_after, discrepancy, actor_name, notes, created_at, products(name, sku, variant_name, shelf_stock)'
      )
      .eq('action_type', 'physical_count_audit')
      .gte('created_at', fetchCutoffIso)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
  );

  const countPerProduct = new Map<string, number>();
  const audits: RawAuditRow[] = rawRows.map((r: any) => {
    const prod = formatProductName(r.products);
    if (r.product_id) {
      countPerProduct.set(r.product_id, (countPerProduct.get(r.product_id) || 0) + 1);
    }
    return {
      id: r.id,
      productId: r.product_id,
      productName: prod.name,
      sku: prod.sku,
      currentShelfStock: prod.shelfStock,
      physicalCount: r.physical_count != null ? Number(r.physical_count) : null,
      systemStockBefore: r.system_stock_before != null ? Number(r.system_stock_before) : null,
      systemStockAfter: r.system_stock_after != null ? Number(r.system_stock_after) : null,
      discrepancy: r.discrepancy != null ? Number(r.discrepancy) : null,
      actorName: r.actor_name,
      notes: r.notes,
      createdAt: r.created_at,
    };
  });

  const multiCountedProductIds: string[] = [];
  countPerProduct.forEach((cnt, pid) => {
    if (cnt >= 2) multiCountedProductIds.push(pid);
  });

  // What really moved the shelf between two counts: picks, put-backs, receiving,
  // returns (shelf_stock_movements). The count rows themselves are left out.
  const shelfEventsByProduct = new Map<string, ShelfLedgerEvent[]>();
  const CHUNK_SIZE = 100;
  const chunks: string[][] = [];
  for (let i = 0; i < multiCountedProductIds.length; i += CHUNK_SIZE) {
    chunks.push(multiCountedProductIds.slice(i, i + CHUNK_SIZE));
  }
  // The chunks don't depend on each other: fetch them at the same time.
  const eventLists = await Promise.all(
    chunks.map((chunk) =>
      fetchAllPages<any>((from, to) =>
        supabase
          .from('shelf_stock_movements')
          .select('id, product_id, qty_change, created_at')
          .in('product_id', chunk)
          .neq('event_type', 'count')
          .gte('created_at', fetchCutoffIso)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      )
    )
  );
  for (const events of eventLists) {
    for (const m of events) {
      const ms = new Date(m.created_at).getTime();
      if (!m.product_id || !Number.isFinite(ms)) continue;
      const list = shelfEventsByProduct.get(m.product_id) || [];
      list.push({ ms, qty: Number(m.qty_change) || 0 });
      shelfEventsByProduct.set(m.product_id, list);
    }
  }

  const reviewRows = await fetchAllPages<any>((from, to) =>
    supabase
      .from('irregular_count_reviews')
      .select('flag_id, outcome, reviewed_by_name, reviewed_at')
      .gte('flagged_at', fetchCutoffIso)
      .order('flag_id', { ascending: true })
      .range(from, to)
  );
  const reviews = new Map<string, IrregularFlagReview>(
    reviewRows.map((r: any) => [
      r.flag_id,
      { outcome: r.outcome, byName: r.reviewed_by_name || 'Owner', at: r.reviewed_at },
    ])
  );

  return analyzeIrregularCounts(audits, shelfEventsByProduct, safeDays, nowMs, reviews);
}

export interface IrregularFlagReviewInput {
  id: string;
  flaggedAt: string;
  productId?: string | null;
}

const FLAG_KINDS = ['rapid', 'conflict', 'single'] as const;

/** Saves the owners' review (or Recount) of monitor flags; the latest one wins. */
export async function saveIrregularFlagReviews(
  supabase: SupabaseClient,
  flags: IrregularFlagReviewInput[],
  outcome: 'reviewed' | 'recount',
  reviewer: { id: string; name: string }
): Promise<number> {
  const rows = flags
    .map((f) => {
      const kind = String(f.id || '').split(':')[0] as (typeof FLAG_KINDS)[number];
      const flaggedMs = new Date(f.flaggedAt).getTime();
      if (!FLAG_KINDS.includes(kind) || !Number.isFinite(flaggedMs)) return null;
      return {
        flag_id: f.id,
        flag_kind: kind,
        product_id: f.productId || null,
        flagged_at: new Date(flaggedMs).toISOString(),
        outcome,
        reviewed_by_id: reviewer.id,
        reviewed_by_name: reviewer.name,
        reviewed_at: new Date().toISOString(),
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
  if (rows.length === 0) return 0;
  const { error } = await supabase.from('irregular_count_reviews').upsert(rows, { onConflict: 'flag_id' });
  if (error) throw error;
  return rows.length;
}
