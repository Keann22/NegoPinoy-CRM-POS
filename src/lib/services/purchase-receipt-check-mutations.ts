import type { SupabaseClient } from '@supabase/supabase-js';
import { isBareVariantText } from '@/lib/receipt-ocr';
import { processProcurementPurchases, setSupplierProductCode } from './procurement-purchase-service';
import { editPurchaseLine } from './purchase-line-edit-service';
import { safeSupplierCode, textKey, type LineAction, type ReceiptEditor } from './purchase-receipt-service';

const aliasKey = (s: string | null | undefined) => {
  const key = textKey(s);
  return key && !isBareVariantText(key) ? key : '';
};

const supplierKeyOf = (supplierId: string | null | undefined) => supplierId || '';

/** Mark or unmark a snapped receipt as counter-checked by an owner. */
export async function setReceiptCheckedState(
  supabase: SupabaseClient,
  {
    receiptId,
    checked,
    note,
    editor,
  }: { receiptId: string; checked: boolean; note?: string | null; editor: ReceiptEditor },
) {
  const patch = checked
    ? {
        checked_at: new Date().toISOString(),
        checked_by_id: editor.id,
        checked_by_name: editor.name,
        check_note: note?.trim() || null,
      }
    : {
        checked_at: null,
        checked_by_id: null,
        checked_by_name: null,
        check_note: null,
      };

  const { error } = await supabase.from('purchase_receipts').update(patch).eq('id', receiptId);
  if (error) throw error;
}

/**
 * Edit an OCR-read quantity or unit cost on a snapped receipt line.
 * When the line is already recorded on a PO, keeps the linked PO item(s) in sync.
 */
export async function editReceiptLineForOwner(
  supabase: SupabaseClient,
  { lineId, qty, unitCost }: { lineId: string; qty: number; unitCost: number },
) {
  const cleanQty = Math.round(Number(qty));
  const cleanCost = Number(unitCost);
  if (!Number.isInteger(cleanQty) || cleanQty < 1) {
    throw new Error('Quantity must be a whole number of at least 1.');
  }
  if (!Number.isFinite(cleanCost) || cleanCost < 0) {
    throw new Error('Unit cost must be zero or more.');
  }

  const { data: line, error } = await supabase
    .from('purchase_receipt_lines')
    .select('id, receipt_id, status, product_id, po_id, qty, unit_cost')
    .eq('id', lineId)
    .single();
  if (error || !line) throw new Error('Receipt line not found.');

  const oldCost = Number(line.unit_cost) || 0;
  const { error: updErr } = await supabase
    .from('purchase_receipt_lines')
    .update({ qty: cleanQty, unit_cost: cleanCost })
    .eq('id', lineId);
  if (updErr) throw updErr;

  if (line.status !== 'recorded' || !line.po_id || !line.product_id) return;

  // Find matching PO items on this PO (direct product or 1/2-level child variants).
  const { data: pois } = await supabase
    .from('purchase_order_items')
    .select('id, product_id, products(parent_id)')
    .eq('po_id', line.po_id);
  const poList = (pois || []) as unknown as {
    id: string;
    product_id: string;
    products: { parent_id: string | null } | null;
  }[];
  if (poList.length === 0) return;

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

  const direct = poList.find((p) => p.product_id === line.product_id);
  if (direct) {
    // Multiple lines on the same receipt can point to the same (po_id, product_id).
    const { data: siblings } = await supabase
      .from('purchase_receipt_lines')
      .select('id, qty')
      .eq('receipt_id', line.receipt_id)
      .eq('po_id', line.po_id)
      .eq('product_id', line.product_id)
      .eq('status', 'recorded');
    const summedQty = (siblings || []).reduce((sum, s: { qty: number | string }) => sum + (Number(s.qty) || 0), 0);
    await editPurchaseLine(supabase, direct.id, { qty: Math.max(1, summedQty), unitCost: cleanCost }, true);
    return;
  }

  // Split onto child variants: only sync unitCost if it changed (never alter variant expected_qty).
  if (cleanCost !== oldCost) {
    const variants = poList.filter((p) => {
      const pid = p.products?.parent_id;
      return pid === line.product_id || (pid ? grandparentMap.get(pid) === line.product_id : false);
    });
    for (const v of variants) {
      await editPurchaseLine(supabase, v.id, { unitCost: cleanCost }, true);
    }
  }
}

/**
 * Owner resolution for an `unmatched` or `not_in_list` receipt line directly
 * from the Counter-Check tab. Records the purchase & remembers the alias.
 */
export async function resolveReceiptLineForOwner(
  supabase: SupabaseClient,
  {
    lineId,
    action,
    productId,
    qty,
    unitCost,
    editor,
  }: {
    lineId: string;
    action: LineAction;
    productId?: string;
    qty?: number;
    unitCost?: number;
    editor: ReceiptEditor;
  },
) {
  const { data: line, error } = await supabase
    .from('purchase_receipt_lines')
    .select('id, status, description, code, qty, unit_cost, purchase_receipts!inner(supplier_id)')
    .eq('id', lineId)
    .single();
  if (error || !line) throw new Error('Receipt line not found.');
  if (line.status === 'recorded') {
    throw new Error('This line is already recorded. Use Edit to adjust its quantity or cost.');
  }

  const finalQty = qty !== undefined ? Math.max(1, Math.round(Number(qty))) : Math.max(1, Math.round(Number(line.qty) || 1));
  const finalCost = unitCost !== undefined ? Math.max(0, Number(unitCost) || 0) : Number(line.unit_cost) || 0;
  const done = { resolved_by_name: editor.name, resolved_at: new Date().toISOString() };

  if (action !== 'product') {
    const { error: uErr } = await supabase
      .from('purchase_receipt_lines')
      .update({ status: action, qty: finalQty, unit_cost: finalCost, ...done })
      .eq('id', lineId);
    if (uErr) throw uErr;
    return;
  }

  if (!productId) throw new Error('Pick the product first.');

  const { data: prod } = await supabase.from('products').select('id, assembly_recipe').eq('id', productId).single();
  if (Array.isArray(prod?.assembly_recipe) && prod.assembly_recipe.length > 0) {
    throw new Error('That is a bundle. Pick the actual item that arrived.');
  }

  const supplierId: string | null =
    ((line as unknown as { purchase_receipts?: { supplier_id?: string | null } }).purchase_receipts?.supplier_id) || null;

  const { data: drafts } = await supabase
    .from('purchase_order_items')
    .select('id, purchase_orders!inner(notes)')
    .eq('purchase_orders.notes', 'STAFF_DRAFT')
    .eq('status', 'pending_receipt')
    .eq('product_id', productId)
    .limit(1);

  const draftItemId = drafts?.[0]?.id || null;
  const poId = await processProcurementPurchases(
    supabase,
    [{ productId, qty: finalQty, cost: finalCost, supplierId, draftItemId }],
    null,
    editor.name,
  );

  const { error: uErr } = await supabase
    .from('purchase_receipt_lines')
    .update({
      status: 'recorded',
      product_id: productId,
      po_id: poId,
      qty: finalQty,
      unit_cost: finalCost,
      matched_by: 'staff',
      ...done,
    })
    .eq('id', lineId);
  if (uErr) throw uErr;

  const key = aliasKey(line.description);
  if (key) {
    await supabase.from('receipt_line_aliases').upsert(
      { supplier_key: supplierKeyOf(supplierId), text_key: key, product_id: productId, created_by_name: editor.name },
      { onConflict: 'supplier_key,text_key' },
    );
  }
  const code = safeSupplierCode(line.code);
  if (supplierId && code) {
    try {
      await setSupplierProductCode(supabase, productId, supplierId, code);
    } catch (codeErr) {
      console.warn('Could not save supplier product code (non-fatal):', codeErr);
    }
  }
}
