import type { SupabaseClient } from '@supabase/supabase-js';
import { isBareVariantText } from '@/lib/receipt-ocr';
import { textKey } from './purchase-receipt-service';

type ReceiptLineRow = {
  id: string;
  receipt_id: string;
  status: string;
  product_id: string | null;
  po_id: string | null;
  qty: number | string;
  description: string | null;
  purchase_receipts: { supplier_id: string | null; created_at: string } | { supplier_id: string | null; created_at: string }[] | null;
};

type PoItemRow = {
  id: string;
  po_id: string;
  product_id: string;
  expected_qty: number | string | null;
  received_qty: number | string | null;
  products: { parent_id: string | null } | null;
};

/**
 * Re-open a receipt line so it can be matched or split again.
 *
 * Safe for staff use: never returns or throws supplier names, IDs, costs, or
 * receipt photo details. Refuses if any stock has already been received
 * against the linked purchase order item(s) or if it was partially received
 * before removal.
 */
export async function unmatchReceiptLine(
  supabase: SupabaseClient,
  { lineId }: { lineId: string },
): Promise<{ receiptId: string; alreadyUnmatched: boolean }> {
  const { data: rawLine, error } = await supabase
    .from('purchase_receipt_lines')
    .select('id, receipt_id, status, product_id, po_id, qty, description, purchase_receipts!inner(supplier_id, created_at)')
    .eq('id', lineId)
    .single();

  if (error || !rawLine) {
    throw new Error('Receipt line not found.');
  }

  const line = rawLine as unknown as ReceiptLineRow;
  const receiptMeta = Array.isArray(line.purchase_receipts)
    ? line.purchase_receipts[0]
    : line.purchase_receipts;
  const supplierId = receiptMeta?.supplier_id || null;
  const receiptCreatedAt = receiptMeta?.created_at || new Date().toISOString();

  if (line.status === 'unmatched') {
    return { receiptId: line.receipt_id, alreadyUnmatched: true };
  }

  if (line.status === 'recorded' && line.product_id) {
    if (line.po_id) {
      await detachFromPurchaseOrder(supabase, {
        lineId: line.id,
        receiptId: line.receipt_id,
        poId: line.po_id,
        productId: line.product_id,
        receiptCreatedAt,
      });
    }

    const key = textKey(line.description);
    if (key && !isBareVariantText(key)) {
      await supabase
        .from('receipt_line_aliases')
        .delete()
        .eq('supplier_key', supplierId || '')
        .eq('text_key', key)
        .eq('product_id', line.product_id);
    }
  }

  const { error: updErr } = await supabase
    .from('purchase_receipt_lines')
    .update({
      status: 'unmatched',
      product_id: null,
      po_id: null,
      matched_by: null,
      resolved_by_name: null,
      resolved_at: null,
    })
    .eq('id', lineId);

  if (updErr) throw updErr;

  return { receiptId: line.receipt_id, alreadyUnmatched: false };
}

async function detachFromPurchaseOrder(
  supabase: SupabaseClient,
  {
    lineId,
    receiptId,
    poId,
    productId,
    receiptCreatedAt,
  }: {
    lineId: string;
    receiptId: string;
    poId: string;
    productId: string;
    receiptCreatedAt: string;
  },
) {
  const [{ data: siblings, error: sibErr }, { data: pois, error: poErr }] = await Promise.all([
    supabase
      .from('purchase_receipt_lines')
      .select('id, qty')
      .eq('receipt_id', receiptId)
      .eq('po_id', poId)
      .eq('product_id', productId)
      .eq('status', 'recorded')
      .neq('id', lineId),
    supabase
      .from('purchase_order_items')
      .select('id, po_id, product_id, expected_qty, received_qty, products(parent_id)')
      .eq('po_id', poId),
  ]);

  if (sibErr) throw sibErr;
  if (poErr) throw poErr;

  const siblingList = (siblings || []) as { id: string; qty: number | string }[];
  const remainingSiblingQty = siblingList.reduce(
    (sum, s) => sum + Math.max(0, Math.round(Number(s.qty) || 0)),
    0,
  );
  const poList = (pois || []) as unknown as PoItemRow[];

  const direct = poList.find((p) => p.product_id === productId);
  if (direct) {
    const received = Number(direct.received_qty) || 0;
    if (siblingList.length === 0) {
      if (received > 0) {
        throw new Error(`Already received (${received} pcs) — cannot change product.`);
      }
      const { error: delErr } = await supabase.from('purchase_order_items').delete().eq('id', direct.id);
      if (delErr) throw delErr;
      await deletePoIfEmpty(supabase, poId);
    } else {
      if (received > remainingSiblingQty) {
        throw new Error(`Already received (${received} pcs) — cannot change product.`);
      }
      const nextExpected = Math.max(1, remainingSiblingQty);
      const { error: updErr } = await supabase
        .from('purchase_order_items')
        .update({
          expected_qty: nextExpected,
          status: received > 0 && received >= nextExpected ? 'received' : 'pending_receipt',
        })
        .eq('id', direct.id);
      if (updErr) throw updErr;
    }
    return;
  }

  // Check 1- or 2-level child variant splits on the same PO.
  const parentIds = Array.from(
    new Set(poList.map((p) => p.products?.parent_id).filter((id): id is string => !!id)),
  );
  const grandparentMap = new Map<string, string>();
  if (parentIds.length > 0) {
    const { data: parents } = await supabase.from('products').select('id, parent_id').in('id', parentIds);
    for (const p of (parents || []) as { id: string; parent_id: string | null }[]) {
      if (p.parent_id) grandparentMap.set(p.id, p.parent_id);
    }
  }

  const variants = poList.filter((p) => {
    const pid = p.products?.parent_id;
    return pid === productId || (pid ? grandparentMap.get(pid) === productId : false);
  });

  if (variants.length > 0) {
    const totalVariantReceived = variants.reduce((s, v) => s + (Number(v.received_qty) || 0), 0);
    if (totalVariantReceived > 0) {
      throw new Error(`Already received (${totalVariantReceived} pcs) — cannot change product.`);
    }
    if (siblingList.length > 0) {
      throw new Error('Cannot change product while another line on this slip shares its variant split.');
    }
    const { error: delErr } = await supabase
      .from('purchase_order_items')
      .delete()
      .in('id', variants.map((v) => v.id));
    if (delErr) throw delErr;
    await deletePoIfEmpty(supabase, poId);
    return;
  }

  // Case C: PO item was already removed; block if partially received before removal.
  const rMs = new Date(receiptCreatedAt).getTime();
  const { data: partialShort } = await supabase
    .from('inventory_movements')
    .select('id')
    .eq('product_id', productId)
    .is('po_item_id', null)
    .ilike('reason', 'Short delivery%')
    .gt('quantity_change', 0)
    .gte('timestamp', new Date(rMs - 12 * 3600000).toISOString())
    .lte('timestamp', new Date(rMs + 7 * 86400000).toISOString())
    .limit(1);

  if (partialShort && partialShort.length > 0) {
    throw new Error('Partially received before removal — cannot change product.');
  }
}

async function deletePoIfEmpty(supabase: SupabaseClient, poId: string) {
  const { data: remaining } = await supabase
    .from('purchase_order_items')
    .select('id')
    .eq('po_id', poId)
    .limit(1);
  if (!remaining || remaining.length === 0) {
    await supabase.from('purchase_orders').delete().eq('id', poId);
  }
}
