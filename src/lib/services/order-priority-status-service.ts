import type { SupabaseClient } from '@supabase/supabase-js';
import { applyOwedReplacements } from '@/lib/priority/owed-replacements';
import {
  PRIORITY_RULES,
  STATE_DAYS,
  STATE_OWNER,
  STATE_PRECEDENCE,
  type MissingItem,
  type PriorityOwner,
  type PriorityStep,
} from '@/lib/priority/priority-rules';
import { getUnpickedQtyForProduct, shelfNumberOf } from './inventory/shelf-stock-service';
import {
  loadBorrows,
  loadEvents,
  maxIso,
  missingItems,
  type PriorityIssueRow,
  type PriorityPoiRow,
  type PrioritySourceRow,
  type ProductRefRow,
} from './priority-list-helpers';
import { getOwedReplacements } from './supplier-return-service';
import { loadShelfRaisedAt, markOsBackOnShelf } from './priority-shelf-service';
import { loadShelfPoolCoverage } from './priority-shelf-pool';
import type { OrderMissingItemStatus, OrderPriorityIssueContext } from '@/types';

const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * DAY_MS).toISOString();
}

function earliest(dates: string[]): string | null {
  return dates.length > 0 ? dates.reduce((a, b) => (a < b ? a : b)) : null;
}

function daysLateFor(dueAt: string | null, now: Date): number {
  if (!dueAt) return 0;
  const over = now.getTime() - new Date(dueAt).getTime();
  return over > 0 ? Math.ceil(over / DAY_MS) : 0;
}

/**
 * Summarizes the order-level OS resolution step, owner, dueAt, and daysLate
 * without applying the 30-day stale override so the Order Detail page always
 * shows what is blocking the order right now.
 */
export function summarizeOrderIssueStep(
  orderStatus: string,
  missing: MissingItem[],
  lastActivityAt: string | null,
  orderDate: string,
  now: Date
): { step: PriorityStep | null; owner: PriorityOwner | null; dueAt: string | null; daysLate: number } {
  if (missing.length === 0) {
    if (orderStatus === 'Picked (with issue)') {
      const stepSince = lastActivityAt || orderDate;
      const dueAt = addDays(stepSince, PRIORITY_RULES.arrivedDays);
      return { step: 'recheck', owner: 'warehouse', dueAt, daysLate: daysLateFor(dueAt, now) };
    }
    return { step: null, owner: null, dueAt: null, daysLate: 0 };
  }

  const state = STATE_PRECEDENCE.find((s) => missing.some((m) => m.state === s))!;
  const items = missing.filter((m) => m.state === state);
  const stepSince = earliest(items.map((m) => m.since));
  const days = STATE_DAYS[state];
  const dueAt =
    days == null
      ? earliest(items.map((m) => m.eta).filter(Boolean) as string[])
      : stepSince
      ? addDays(stepSince, days)
      : null;

  return {
    step: state,
    owner: STATE_OWNER[state],
    dueAt,
    daysLate: daysLateFor(dueAt, now),
  };
}

/**
 * Attaches live physical shelf stock flags to each MissingItem. With
 * shelfShared (the shelf was shared out like the Priority List), an item that
 * isn't "Back on shelf" while the shelf has enough is marked: paid/older
 * orders get those pieces first.
 */
export function attachShelfStockToMissing(
  missing: MissingItem[],
  shelfStockByProduct: Map<string, number>,
  shelfShared = false
): OrderMissingItemStatus[] {
  return missing.map((m) => {
    const shelfStock = Math.max(0, shelfStockByProduct.get(m.productId) ?? 0);
    const hasEnoughShelfStock = shelfStock >= m.qty;
    return {
      ...m,
      shelfStock,
      hasEnoughShelfStock,
      hasPartialShelfStock: shelfStock > 0 && shelfStock < m.qty,
      shelfForOthers: shelfShared && hasEnoughShelfStock && shelfStock > 0 && m.state !== 'on_shelf' && m.state !== 'remove_item',
    };
  });
}

interface OrderHeaderRow {
  id: string;
  status: string;
  order_date: string | null;
  created_at: string;
  packed_at: string | null;
}

interface ProductShelfRow extends ProductRefRow {
  shelf_stock: number | null;
  stock_level: number | null;
}

/**
 * Loads the Priority List issue resolution context for a single order.
 * Strictly staff-safe: selects zero supplier names, unit costs, or receipt photos.
 */
export async function getOrderPriorityIssueContext(
  supabase: SupabaseClient,
  orderId: string,
  now = new Date()
): Promise<Omit<OrderPriorityIssueContext, 'canDecide'> | null> {
  const { data: order, error: orderErr } = await supabase
    .from('orders')
    .select('id, status, order_date, created_at, packed_at')
    .eq('id', orderId)
    .maybeSingle<OrderHeaderRow>();

  if (orderErr) throw orderErr;
  if (!order) return null;

  const [issuesRes, sourcesRes, events, borrows, latestLogRes, latestPaymentRes] = await Promise.all([
    supabase
      .from('order_issues')
      .select('order_id, product_id, status, out_of_stock_qty, created_at')
      .eq('issue_type', 'order')
      .eq('order_id', orderId)
      .order('id'),
    supabase
      .from('procurement_request_sources')
      .select('order_id, purchase_order_item_id, created_at')
      .eq('order_id', orderId)
      .order('id'),
    loadEvents(supabase, [orderId]),
    loadBorrows(supabase, [orderId]),
    supabase
      .from('order_logs')
      .select('created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: false })
      .limit(1),
    // The Priority List counts payments as activity too (lastActivityAt for "recheck").
    supabase
      .from('payments')
      .select('created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: false })
      .limit(1),
  ]);

  if (issuesRes.error) throw issuesRes.error;
  if (sourcesRes.error) throw sourcesRes.error;

  const issues = (issuesRes.data || []) as PriorityIssueRow[];
  const sources = (sourcesRes.data || []) as PrioritySourceRow[];

  const poiIds = Array.from(
    new Set(sources.map((s) => s.purchase_order_item_id).filter((id): id is string => Boolean(id)))
  );
  const openProductIds = Array.from(
    new Set(issues.filter((i) => i.status === 'open' && i.product_id).map((i) => i.product_id as string))
  );

  const [poisRes, receiptsRes, productsRes, owed] = await Promise.all([
    poiIds.length > 0
      ? supabase
          .from('purchase_order_items')
          .select(
            'id, product_id, expected_qty, received_qty, status, created_at, purchase_orders(notes, created_at, tracking_route, tracking_stage, expected_arrival)'
          )
          .in('id', poiIds)
      : Promise.resolve({ data: [] as PriorityPoiRow[], error: null }),
    poiIds.length > 0
      ? supabase
          .from('inventory_movements')
          .select('po_item_id, timestamp')
          .eq('movement_type', 'RESTOCK')
          .in('po_item_id', poiIds)
      : Promise.resolve({ data: [] as { po_item_id: string; timestamp: string }[], error: null }),
    openProductIds.length > 0
      ? supabase
          .from('products')
          .select('id, name, variant_name, shelf_stock, stock_level')
          .in('id', openProductIds)
      : Promise.resolve({ data: [] as ProductShelfRow[], error: null }),
    openProductIds.length > 0
      ? getOwedReplacements(supabase, openProductIds)
      : Promise.resolve(new Map()),
  ]);

  if (poisRes.error) throw poisRes.error;
  if (receiptsRes.error) throw receiptsRes.error;
  if (productsRes.error) throw productsRes.error;

  const pois = (poisRes.data || []) as unknown as PriorityPoiRow[];
  const receipts = (receiptsRes.data || []) as { po_item_id: string; timestamp: string }[];
  const products = (productsRes.data || []) as ProductShelfRow[];

  const poiById = new Map(pois.map((p) => [p.id, p]));
  const productById = new Map<string, ProductRefRow>(products.map((p) => [p.id, p]));
  const receivedAt = new Map<string, string>();
  receipts.forEach((r) => {
    receivedAt.set(r.po_item_id, maxIso(receivedAt.get(r.po_item_id) || null, r.timestamp)!);
  });

  // Compute live shelf stock using the locked shelfNumberOf() helper.
  const shelfStockByProduct = new Map<string, number>();
  await Promise.all(
    products.map(async (p) => {
      if (p.shelf_stock != null) {
        shelfStockByProduct.set(p.id, shelfNumberOf(p, 0));
      } else {
        const { qty: unpickedQty } = await getUnpickedQtyForProduct(supabase, p.id);
        shelfStockByProduct.set(p.id, shelfNumberOf(p, unpickedQty));
      }
    })
  );

  // Picked (with issue): share the shelf out like the Priority List (paid first,
  // then oldest); OS items it covers become "Back on shelf: re-pick".
  // Ship-later orders (and orders not on the list) don't take shelf pieces: no "for paid/older orders" claim.
  const pool = order.status === 'Picked (with issue)' && openProductIds.length > 0 ? await loadShelfPoolCoverage(supabase, now) : null;
  const shelfShared = Boolean(pool?.poolIds.has(order.id));
  const covered = pool?.coveredOs.get(order.id);
  const coveredIssues = issues.filter((i) => i.product_id && covered?.has(i.product_id));
  const raisedAt = coveredIssues.length
    ? await loadShelfRaisedAt(
        supabase,
        Array.from(new Set(coveredIssues.map((i) => i.product_id as string))),
        coveredIssues.reduce((min, i) => (i.created_at < min ? i.created_at : min), now.toISOString())
      )
    : new Map<string, string>();

  const rawMissing = markOsBackOnShelf(
    applyOwedReplacements(
      missingItems(issues, sources, poiById, receivedAt, productById, events.rows, borrows, now),
      owed
    ),
    covered,
    raisedAt
  );
  const missing = attachShelfStockToMissing(rawMissing, shelfStockByProduct, shelfShared);

  let lastActivityAt: string | null = order.packed_at;
  const latestLogAt = (latestLogRes.data?.[0] as { created_at?: string } | undefined)?.created_at || null;
  lastActivityAt = maxIso(lastActivityAt, latestLogAt);
  const latestPaymentAt = (latestPaymentRes.data?.[0] as { created_at?: string } | undefined)?.created_at || null;
  lastActivityAt = maxIso(lastActivityAt, latestPaymentAt);
  issues.forEach((i) => {
    lastActivityAt = maxIso(lastActivityAt, i.created_at);
  });
  events.rows.forEach((e) => {
    lastActivityAt = maxIso(lastActivityAt, e.created_at);
  });

  const orderDate = order.order_date || order.created_at;
  const summary = summarizeOrderIssueStep(order.status, rawMissing, lastActivityAt, orderDate, now);

  return {
    orderId: order.id,
    orderStatus: order.status,
    ...summary,
    missing,
    eventsReady: events.ready,
  };
}
