import type { SupabaseClient } from '@supabase/supabase-js';
import { safeSupplierCode } from './purchase-receipt-service';

/**
 * Helpers for re-opening a receipt line (receipt-line-reopen-service.ts).
 * A wrong match must be undone without losing what it replaced: the staff
 * request it took over, and without leaving behind the supplier code that
 * would make the next receipt repeat the same wrong match.
 */

type SourceRow = { id: string; order_id: string | null; quantity: number | string };

export class PoItemConflictError extends Error {
  constructor(message = 'Stock on this receipt was just received or updated. Refresh the page and try again.') {
    super(message);
    this.name = 'PoItemConflictError';
  }
}

export type ReopenPoItem = {
  id: string;
  po_id: string;
  product_id: string;
  expected_qty: number | string | null;
  received_qty?: number | string | null;
  manual_qty?: number | string | null;
};

const num = (v: unknown) => Number(v) || 0;

/** The product plus its variants (two levels), for movement lookups. */
export async function productFamilyIds(supabase: SupabaseClient, productId: string): Promise<string[]> {
  const ids = new Set([productId]);
  const { data: l1, error: l1Err } = await supabase.from('products').select('id').eq('parent_id', productId);
  if (l1Err) throw l1Err;
  const l1Ids = (l1 || []).map((p: { id: string }) => p.id);
  l1Ids.forEach((id) => ids.add(id));
  if (l1Ids.length > 0) {
    const { data: l2, error: l2Err } = await supabase.from('products').select('id').in('parent_id', l1Ids);
    if (l2Err) throw l2Err;
    (l2 || []).forEach((p: { id: string }) => ids.add(p.id));
  }
  return Array.from(ids);
}

/**
 * Stock of this product (or a variant) received around the receipt's time:
 * the purchase line is gone but the goods came in on another purchase.
 * Re-matching would record them as bought a second time.
 */
export async function findReceivedElsewhere(
  supabase: SupabaseClient,
  familyIds: string[],
  receiptCreatedAt: string,
): Promise<{ qty: number; at: string } | null> {
  const rMs = new Date(receiptCreatedAt).getTime();
  const { data } = await supabase
    .from('inventory_movements')
    .select('quantity_change, timestamp')
    .in('product_id', familyIds)
    .ilike('movement_type', 'restock')
    .gt('quantity_change', 0)
    .gte('timestamp', new Date(rMs - 12 * 3600000).toISOString())
    .lte('timestamp', new Date(rMs + 7 * 86400000).toISOString())
    .order('timestamp', { ascending: true });
  const rows = (data || []) as { quantity_change: number | string; timestamp: string }[];
  if (rows.length === 0) return null;
  return { qty: rows.reduce((s, m) => s + num(m.quantity_change), 0), at: rows[0].timestamp };
}

async function openStaffDraftPoId(supabase: SupabaseClient): Promise<string> {
  const { data: existing } = await supabase
    .from('purchase_orders')
    .select('id')
    .eq('notes', 'STAFF_DRAFT')
    .eq('status', 'pending_receipt')
    .order('created_at', { ascending: false })
    .limit(1);
  if (existing && existing.length > 0) return existing[0].id as string;
  const { data: po, error } = await supabase
    .from('purchase_orders')
    .insert({ status: 'pending_receipt', notes: 'STAFF_DRAFT' })
    .select('id')
    .single();
  if (error) throw error;
  return po.id as string;
}

/**
 * A purchase line recorded from a receipt takes over the product's open staff
 * request (its order links and manual qty move with it). When that match is
 * undone the request goes back on the shopping list instead of being deleted.
 * Returns false when the line carried no request (the caller deletes it).
 */
export async function returnItemToStaffRequests(
  supabase: SupabaseClient,
  item: ReopenPoItem,
  opts: { requireUnreceived?: boolean } = {},
): Promise<boolean> {
  const unreceivedFilter = <
    R extends { select: (cols: string) => PromiseLike<{ data: { id: string }[] | null; error: unknown }> },
  >(query: {
    eq: (col: string, val: unknown) => R;
    is: (col: string, val: null) => R;
  }) =>
    item.received_qty == null
      ? query.is('received_qty', null)
      : query.eq('received_qty', item.received_qty);

  const { data: rawSources, error: sErr } = await supabase
    .from('procurement_request_sources')
    .select('id, order_id, quantity')
    .eq('purchase_order_item_id', item.id);
  if (sErr) throw sErr;
  const sources = (rawSources || []) as SourceRow[];
  const manual = Math.max(0, num(item.manual_qty));
  const requested = sources.reduce((s, x) => s + num(x.quantity), 0) + manual;
  if (requested <= 0) return false;

  const { data: drafts, error: dErr } = await supabase
    .from('purchase_order_items')
    .select('id, expected_qty, received_qty, manual_qty, purchase_orders!inner(notes, status)')
    .eq('purchase_orders.notes', 'STAFF_DRAFT')
    .eq('purchase_orders.status', 'pending_receipt')
    .eq('product_id', item.product_id)
    .eq('status', 'pending_receipt')
    .neq('id', item.id);
  if (dErr) throw dErr;
  const open = (drafts || []).find(
    (d: { received_qty: unknown; expected_qty: unknown }) =>
      num(d.received_qty) === 0 || num(d.received_qty) < num(d.expected_qty),
  ) as { id: string; expected_qty: unknown; manual_qty: unknown } | undefined;

  if (!open) {
    // Nothing left on the list for it: the line itself becomes the request again.
    const draftPoId = await openStaffDraftPoId(supabase);
    let updQuery = supabase
      .from('purchase_order_items')
      .update({ po_id: draftPoId, expected_qty: requested, unit_cost: 0, supplier_id: null, status: 'pending_receipt' })
      .eq('id', item.id);
    if (opts.requireUnreceived) {
      const { data: updated, error } = await unreceivedFilter(updQuery.eq('status', 'pending_receipt')).select('id');
      if (error) throw error;
      if (!updated || updated.length === 0) throw new PoItemConflictError();
    } else {
      const { error } = await updQuery;
      if (error) throw error;
    }
    return true;
  }

  if (opts.requireUnreceived) {
    const baseCheck = supabase
      .from('purchase_order_items')
      .select('id')
      .eq('id', item.id)
      .eq('status', 'pending_receipt');
    const { data: stillOpen, error: chkErr } = await (item.received_qty == null
      ? baseCheck.is('received_qty', null)
      : baseCheck.eq('received_qty', item.received_qty));
    if (chkErr) throw chkErr;
    if (!stillOpen || stillOpen.length === 0) throw new PoItemConflictError();
  }

  // Part of the request is still open (bought less than asked): add it back there.
  const { data: openSources, error: osErr } = await supabase
    .from('procurement_request_sources')
    .select('id, order_id, quantity')
    .eq('purchase_order_item_id', open.id);
  if (osErr) throw osErr;
  const byOrder = new Map(
    ((openSources || []) as SourceRow[]).filter((s) => s.order_id).map((s) => [s.order_id as string, s]),
  );
  for (const src of sources) {
    const same = src.order_id ? byOrder.get(src.order_id) : undefined;
    if (same) {
      const { error } = await supabase
        .from('procurement_request_sources')
        .update({ quantity: num(same.quantity) + num(src.quantity) })
        .eq('id', same.id);
      if (error) throw error;
    } else {
      const { error } = await supabase
        .from('procurement_request_sources')
        .update({ purchase_order_item_id: open.id })
        .eq('id', src.id);
      if (error) throw error;
    }
  }
  const { error: upErr } = await supabase
    .from('purchase_order_items')
    .update({ expected_qty: num(open.expected_qty) + requested, manual_qty: num(open.manual_qty) + manual })
    .eq('id', open.id);
  if (upErr) throw upErr;
  // Merged sources were added to the open line; whatever is left here goes with the row.
  let delQuery = supabase.from('purchase_order_items').delete().eq('id', item.id);
  if (opts.requireUnreceived) {
    const { data: deleted, error: delErr } = await unreceivedFilter(delQuery.eq('status', 'pending_receipt')).select('id');
    if (delErr) throw delErr;
    if (!deleted || deleted.length === 0) throw new PoItemConflictError();
  } else {
    const { error: delErr } = await delQuery;
    if (delErr) throw delErr;
  }
  return true;
}

/**
 * Matching saves the receipt's printed code on the product for that supplier,
 * and a code match is trusted fully. Remove it when the match was wrong, or
 * the next receipt from the same supplier records the wrong product again.
 */
export async function removeWrongSupplierCode(
  supabase: SupabaseClient,
  { productId, supplierId, code }: { productId: string; supplierId: string | null; code: string | null },
) {
  const target = safeSupplierCode(code);
  if (!supplierId || !target) return;
  const { data: product } = await supabase.from('products').select('supplier_pricing').eq('id', productId).single();
  const pricing = Array.isArray(product?.supplier_pricing) ? [...product.supplier_pricing] : [];
  let changed = false;
  const next = pricing.map((sp: Record<string, unknown>) => {
    if (sp?.supplierId !== supplierId) return sp;
    if (String(sp.supplierCode || '').trim().toUpperCase() !== target) return sp;
    changed = true;
    const rest = { ...sp };
    delete rest.supplierCode;
    return rest;
  });
  if (!changed) return;
  const { error } = await supabase.from('products').update({ supplier_pricing: next }).eq('id', productId);
  if (error) throw error;
}
