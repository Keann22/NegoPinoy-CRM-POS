import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import type { UnboxBindablePo, UnboxLikelyOrder } from '@/types';
import { normalizeBoxCode } from './pdd-box-code-matcher';

/**
 * Longest shared batch prefix between two China courier box numbers (e.g.
 * `9840754409970` and `9840754410449` → `'98407544'`). Used to spot split
 * cartons from the same seller batch when PDD only synced box #1.
 */
export function sharedBatchPrefix(a: string, b: string): string | null {
  const na = normalizeBoxCode(a);
  const nb = normalizeBoxCode(b);
  if (na.length < 12 || nb.length < 12 || Math.abs(na.length - nb.length) > 1) return null;
  const minLen = Math.min(na.length, nb.length);
  let lcp = 0;
  while (lcp < minLen && na[lcp] === nb[lcp]) lcp += 1;
  const minPrefix = Math.max(8, Math.ceil(minLen * 0.58));
  return lcp >= minPrefix && lcp < minLen ? na.slice(0, lcp) : null;
}

/**
 * Open Pinduoduo POs that have no China box number yet: PDD Sync never saw the
 * order's tracking (the owner hasn't opened it in Pinduoduo with the extension on).
 * A scanned box nobody knows most likely belongs to one of these, so staff can
 * pick it, and linking saves the box number for the next scan and sync.
 */
export async function listPosMissingBoxNumber(
  supabase: SupabaseClient,
  isManagement: boolean,
  limit = 40
): Promise<UnboxBindablePo[]> {
  const [{ data: openItems, error }, { data: parcels, error: parErr }] = await Promise.all([
    supabase
      .from('purchase_order_items')
      .select(`
        po_id, expected_qty, received_qty,
        products(name, variant_name),
        suppliers(name),
        purchase_orders!inner(id, created_at, notes, status, tracking_route, tracking_no, platform_order_no)
      `)
      .eq('status', 'pending_receipt')
      .eq('purchase_orders.tracking_route', 'china_import')
      .order('created_at', { ascending: true })
      .range(0, 2999),
    supabase
      .from('inbound_parcels')
      .select('po_id')
      .not('china_tracking_no', 'is', null)
      .not('po_id', 'is', null)
      .range(0, 9999),
  ]);
  if (error) throw error;
  if (parErr) throw parErr;

  const hasBox = new Set((parcels || []).map((p: any) => p.po_id));
  const byPo = new Map<string, UnboxBindablePo & { names: string[] }>();

  for (const row of (openItems || []) as any[]) {
    const po = Array.isArray(row.purchase_orders) ? row.purchase_orders[0] : row.purchase_orders;
    if (!po || po.notes === 'STAFF_DRAFT' || ['received', 'cancelled'].includes(po.status)) continue;
    if (hasBox.has(po.id)) continue;
    const t = String(po.tracking_no || '').trim();
    if (t && classifyTrackingCode(t).kind === 'china_express') continue;
    const rem = Math.max(0, Number(row.expected_qty) - Number(row.received_qty || 0));
    if (rem <= 0) continue;

    const prod = Array.isArray(row.products) ? row.products[0] : row.products;
    const sup = Array.isArray(row.suppliers) ? row.suppliers[0] : row.suppliers;
    const label =
      prod?.variant_name && !String(prod?.name || '').includes(prod.variant_name)
        ? `${prod?.name} [${prod.variant_name}]`
        : prod?.name || 'Item';
    const cur = byPo.get(po.id) || {
      poId: po.id,
      createdAt: po.created_at,
      platform: 'Pinduoduo' as const,
      trackingNo: isManagement ? t || null : null,
      platformOrderNo: isManagement ? po.platform_order_no || null : null,
      supplierName: isManagement ? sup?.name || null : null,
      itemsSummary: '',
      openQty: 0,
      names: [] as string[],
    };
    cur.openQty += rem;
    cur.names.push(`${label} ×${rem}`);
    byPo.set(po.id, cur);
  }

  return Array.from(byPo.values())
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(0, limit)
    .map(({ names, ...p }) => ({
      ...p,
      itemsSummary: names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3} more` : ''),
    }));
}

type ParcelRow = {
  id: string;
  po_id: string | null;
  china_tracking_no: string | null;
  package_id: string | null;
  status: string | null;
  inbound_parcel_items: { id: string; condition: string }[] | null;
};

type AggPo = {
  poId: string;
  createdAt: string;
  trackingNo: string | null;
  platformOrderNo: string | null;
  supplierName: string | null;
  names: string[];
  openQty: number;
  alreadyReceivedQty: number;
};

const TIER_RANK: Record<UnboxLikelyOrder['matchKind'], number> = {
  sibling_prefix: 0,
  partial_split: 1,
  missing_box: 2,
};

/**
 * Ranked likely open PDD orders for an unrecognized inner China box:
 * 1) sibling_prefix (shares batch prefix with a known box on the PO),
 * 2) partial_split (already has some pieces received / split_waiting),
 * 3) missing_box (no China box # saved yet).
 */
export async function listLikelyOrdersForBox(
  supabase: SupabaseClient,
  isManagement: boolean,
  boxNo: string,
  packageId?: string | null,
  limit = 40
): Promise<UnboxLikelyOrder[]> {
  const { data: openItems, error } = await supabase
    .from('purchase_order_items')
    .select(`
      po_id, expected_qty, received_qty,
      products(name, variant_name),
      suppliers(name),
      purchase_orders!inner(id, created_at, notes, status, tracking_route, tracking_no, platform_order_no)
    `)
    .eq('status', 'pending_receipt')
    .eq('purchase_orders.tracking_route', 'china_import')
    .order('created_at', { ascending: true })
    .range(0, 2999);
  if (error) throw error;

  const byPo = new Map<string, AggPo>();
  for (const row of (openItems || []) as Record<string, unknown>[]) {
    const poRaw = Array.isArray(row.purchase_orders) ? row.purchase_orders[0] : row.purchase_orders;
    const po = poRaw as Record<string, unknown> | null | undefined;
    const poStatus = String(po?.status || '');
    if (!po || po.notes === 'STAFF_DRAFT' || ['received', 'cancelled'].includes(poStatus)) continue;

    const expected = Number(row.expected_qty || 0);
    const received = Number(row.received_qty || 0);
    const rem = Math.max(0, expected - received);
    if (rem <= 0) continue;

    const prodRaw = Array.isArray(row.products) ? row.products[0] : row.products;
    const prod = prodRaw as { name?: string; variant_name?: string | null } | null | undefined;
    const supRaw = Array.isArray(row.suppliers) ? row.suppliers[0] : row.suppliers;
    const sup = supRaw as { name?: string | null } | null | undefined;
    const label =
      prod?.variant_name && !String(prod?.name || '').includes(prod.variant_name)
        ? `${prod?.name} [${prod.variant_name}]`
        : prod?.name || 'Item';

    const poId = String(po.id);
    const cur = byPo.get(poId) || {
      poId,
      createdAt: String(po.created_at),
      trackingNo: String(po.tracking_no || '').trim() || null,
      platformOrderNo: String(po.platform_order_no || '').trim() || null,
      supplierName: sup?.name ? String(sup.name) : null,
      names: [],
      openQty: 0,
      alreadyReceivedQty: 0,
    };
    cur.openQty += rem;
    cur.alreadyReceivedQty += Math.max(0, received);
    cur.names.push(`${label} ×${rem}`);
    byPo.set(poId, cur);
  }

  const poIds = Array.from(byPo.keys());
  if (poIds.length === 0) return [];

  const parcelRows: ParcelRow[] = [];
  for (let i = 0; i < poIds.length; i += 150) {
    const chunk = poIds.slice(i, i + 150);
    const { data, error: parErr } = await supabase
      .from('inbound_parcels')
      .select('id, po_id, china_tracking_no, package_id, status, inbound_parcel_items(id, condition)')
      .in('po_id', chunk);
    if (parErr) throw parErr;
    if (data) parcelRows.push(...(data as ParcelRow[]));
  }

  const parcelsByPo = new Map<string, ParcelRow[]>();
  for (const pr of parcelRows) {
    if (!pr.po_id) continue;
    const list = parcelsByPo.get(pr.po_id) || [];
    list.push(pr);
    parcelsByPo.set(pr.po_id, list);
  }

  const cleanBox = String(boxNo || '').trim();
  const candidates: (UnboxLikelyOrder & { _hasPartial: boolean })[] = [];

  for (const agg of byPo.values()) {
    const poParcels = parcelsByPo.get(agg.poId) || [];
    const knownBoxSet = new Set<string>();
    for (const p of poParcels) {
      const c = String(p.china_tracking_no || '').trim();
      if (c) knownBoxSet.add(c);
    }
    if (agg.trackingNo && classifyTrackingCode(agg.trackingNo).kind === 'china_express') {
      knownBoxSet.add(agg.trackingNo);
    }
    const knownBoxes = Array.from(knownBoxSet);
    const hasPartialSplit =
      agg.alreadyReceivedQty > 0 || poParcels.some((p) => p.status === 'partial_split');

    let inCurrentBagParcelId: string | null = null;
    let inCurrentBagPending = false;
    if (packageId) {
      for (const p of poParcels) {
        if (p.package_id !== packageId) continue;
        const pending = (p.inbound_parcel_items || []).some((it) => it.condition === 'pending');
        if (!inCurrentBagParcelId || pending) {
          inCurrentBagParcelId = p.id;
          inCurrentBagPending = pending;
        }
        if (pending) break;
      }
    }

    let bestPrefix: string | null = null;
    let bestSiblingBox: string | null = null;
    if (cleanBox) {
      for (const kb of knownBoxes) {
        const pref = sharedBatchPrefix(cleanBox, kb);
        if (pref && (!bestPrefix || pref.length > bestPrefix.length)) {
          bestPrefix = pref;
          bestSiblingBox = kb;
        }
      }
    }

    let matchKind: UnboxLikelyOrder['matchKind'] | null = null;
    if (bestPrefix) matchKind = 'sibling_prefix';
    else if (hasPartialSplit) matchKind = 'partial_split';
    else if (knownBoxes.length === 0) matchKind = 'missing_box';
    if (!matchKind) continue;

    const itemsSummary =
      agg.names.slice(0, 3).join(', ') + (agg.names.length > 3 ? ` +${agg.names.length - 3} more` : '');

    candidates.push({
      poId: agg.poId,
      createdAt: agg.createdAt,
      platform: 'Pinduoduo',
      trackingNo: isManagement ? agg.trackingNo : null,
      platformOrderNo: isManagement ? agg.platformOrderNo : null,
      supplierName: isManagement ? agg.supplierName : null,
      itemsSummary,
      openQty: agg.openQty,
      matchKind,
      matchedPrefix: bestPrefix,
      siblingBoxNo: isManagement ? bestSiblingBox : null,
      inCurrentBagParcelId,
      inCurrentBagPending,
      alreadyReceivedQty: agg.alreadyReceivedQty,
      _hasPartial: hasPartialSplit,
    });
  }

  candidates.sort((a, b) => {
    const tr = TIER_RANK[a.matchKind] - TIER_RANK[b.matchKind];
    if (tr !== 0) return tr;
    if (a.matchKind === 'sibling_prefix') {
      const lp = (b.matchedPrefix?.length || 0) - (a.matchedPrefix?.length || 0);
      if (lp !== 0) return lp;
      const bagDiff = (a.inCurrentBagParcelId ? 0 : 1) - (b.inCurrentBagParcelId ? 0 : 1);
      if (bagDiff !== 0) return bagDiff;
      const partDiff = (a._hasPartial ? 0 : 1) - (b._hasPartial ? 0 : 1);
      if (partDiff !== 0) return partDiff;
    }
    return String(a.createdAt).localeCompare(String(b.createdAt));
  });

  return candidates.slice(0, limit).map(({ _hasPartial: _, ...rest }) => rest);
}
