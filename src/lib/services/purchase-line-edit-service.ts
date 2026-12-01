import { SupabaseClient } from '@supabase/supabase-js';
import { VOID_ORDER_STATUSES, backfillOrderItemCosts } from './cost-backfill-service';
import {
  resolveSupplierName,
  applyProductCost,
  createBackfillPurchaseOrder,
  repairFromPurchaseItem,
} from './purchase-repair-service';

// Receiving writes this exact reason for an item staff added by hand because it
// wasn't on the pending list (see POST /api/inventory/receive/pending-pos).
export const UNEXPECTED_REASON = 'Unexpected Delivery Item';
// Stamped once the receipt has been turned into a purchase, so it stops being
// listed as unrecorded.
export const RECORDED_REASON = 'Unexpected Delivery Item (recorded as purchase)';
// Appended to a receipt's reason once an admin has checked the purchase that
// receiving auto-created for it against the supplier's receipt.
export const CONFIRMED_SUFFIX = ' [purchase confirmed]';

export const isConfirmedReason = (reason: string | null) =>
  reason === RECORDED_REASON || !!reason?.endsWith(CONFIRMED_SUFFIX);

export type PurchaseLineEdit = {
  qty?: number;
  // Management-only; the route drops these for everyone else.
  unitCost?: number;
  supplierId?: string | null;
};

interface SupplierPricingEntry {
  supplierId: string;
  supplierName?: string;
  unitCost?: number;
}

interface PurchaseLineRow {
  id: string;
  po_id: string;
  product_id: string;
  expected_qty: number | null;
  received_qty: number | null;
  unit_cost: number | null;
  supplier_id: string | null;
  purchase_orders: { notes: string | null } | null;
}

interface OrderItemCostRow {
  id: string;
  quantity: number;
  orders: { status: string; created_at: string } | null;
}

/** Mark the receipt behind an auto-created purchase as checked by an admin. */
export async function confirmReceipt(supabase: SupabaseClient, movementId: string) {
  const { data: movement, error } = await supabase
    .from('inventory_movements')
    .select('id, reason')
    .eq('id', movementId)
    .single();
  if (error) throw error;
  if (isConfirmedReason(movement.reason)) return;
  await supabase
    .from('inventory_movements')
    .update({ reason: `${movement.reason || 'Received from PO'}${CONFIRMED_SUFFIX}` })
    .eq('id', movementId);
}

/**
 * Put a received line on a new PO dated to the receipt, and push the cost and
 * supplier everywhere a normal buy puts them. Stock is not touched.
 */
async function createPurchaseForReceipt(
  supabase: SupabaseClient,
  movement: { id: string; product_id: string; quantity_change: number; timestamp: string },
  supplierId: string | null,
  unitCost: number,
  boughtQty: number | null,
  newReason: string,
) {
  const movementId = movement.id;
  const qty = Number(movement.quantity_change) || 0;
  if (!(qty > 0)) throw new Error('This receipt has no quantity to record.');
  const expected = boughtQty ?? qty;

  const supplierName = await resolveSupplierName(supabase, supplierId);

  const poId = await createBackfillPurchaseOrder(supabase, movement.timestamp);
  const { data: newLine, error: insErr } = await supabase.from('purchase_order_items').insert({
    po_id: poId,
    product_id: movement.product_id,
    supplier_id: supplierId || null,
    expected_qty: expected,
    received_qty: qty,
    unit_cost: unitCost,
    status: qty >= expected ? 'received' : 'pending_receipt',
  }).select('id').single();
  if (insErr) {
    await supabase.from('purchase_orders').delete().eq('id', poId);
    throw insErr;
  }

  await supabase
    .from('inventory_movements')
    .update({ unit_cost: unitCost, supplier_name: supplierName, reason: newReason })
    .eq('id', movementId);
  // Separate, best-effort: lets an admin's later receipt correction keep this
  // line's received qty in step. Kept apart so a missing column can't block the
  // update above.
  await supabase.from('inventory_movements').update({ po_item_id: newLine.id }).eq('id', movementId);

  await applyProductCost(supabase, movement.product_id, unitCost, supplierId, supplierName);
  if (supplierId) {
    await supabase.from('products').update({ supplier_id: supplierId }).eq('id', movement.product_id);
  }
  await backfillOrderItemCosts(supabase, movement.product_id, expected, unitCost);
}

/**
 * The to-order case. The received line is still sitting on the STAFF_DRAFT PO,
 * so this is the same repair the Purchases report banner runs
 * (repairFromPurchaseItem moves it onto a real PO dated to the receipt and
 * pushes the cost everywhere), followed by the bought-vs-received correction.
 */
async function recordDraftReceipt(
  supabase: SupabaseClient,
  movement: { id: string; product_id: string; quantity_change: number; timestamp: string; reason: string | null },
  supplierId: string | null,
  unitCost: number,
  boughtQty: number | null,
) {
  if (isConfirmedReason(movement.reason)) {
    throw new Error('This receipt was already recorded as a purchase.');
  }

  const { data: drafts, error } = await supabase
    .from('purchase_order_items')
    .select('id, purchase_orders!inner(notes)')
    .eq('product_id', movement.product_id)
    .eq('purchase_orders.notes', 'STAFF_DRAFT')
    .gt('received_qty', 0)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  if (!drafts || drafts.length === 0) {
    // The line it was received against is gone (removed after receiving), so
    // record a fresh purchase for it. Keep the receipt's own note.
    await createPurchaseForReceipt(
      supabase, movement, supplierId, unitCost, boughtQty,
      `${movement.reason || 'Received from PO'}${CONFIRMED_SUFFIX}`,
    );
    return;
  }

  await repairFromPurchaseItem(supabase, drafts[0].id, supplierId, unitCost, null, movement.timestamp);

  if (boughtQty !== null) {
    // The repaired line now sits on a PO created at the receipt's timestamp.
    const { data: moved } = await supabase
      .from('purchase_order_items')
      .select('id, expected_qty, purchase_orders!inner(notes, created_at)')
      .eq('product_id', movement.product_id)
      .eq('purchase_orders.created_at', movement.timestamp)
      .limit(1);
    if (moved && moved.length > 0 && Number(moved[0].expected_qty) !== boughtQty) {
      await editPurchaseLine(supabase, moved[0].id, { qty: boughtQty }, true);
    }
  }

  await confirmReceipt(supabase, movement.id);
}

/**
 * Record a receipt that has no purchase behind it - either an "unexpected"
 * hand-added item, or a to-order (STAFF_DRAFT) line received before anyone knew
 * its price.
 *
 * The unexpected case turns the receipt into a proper purchase: a received line
 * on a PO dated to when the goods landed, with the cost pushed everywhere a
 * normal buy puts it. Stock is NOT touched - receiving already counted these units.
 *
 * boughtQty is what the supplier's receipt says, which can differ from what
 * staff counted; the line keeps both so the shortfall/overage stays visible.
 */
export async function recordReceiptAsPurchase(
  supabase: SupabaseClient,
  movementId: string,
  supplierId: string | null,
  unitCost: number,
  boughtQty: number | null = null,
) {
  if (!Number.isFinite(unitCost) || !(unitCost > 0)) {
    throw new Error('Enter the unit cost to record this as a purchase.');
  }
  if (boughtQty !== null && (!Number.isInteger(boughtQty) || boughtQty < 1)) {
    throw new Error('Bought quantity must be a whole number of at least 1.');
  }

  const { data: movement, error } = await supabase
    .from('inventory_movements')
    .select('id, product_id, quantity_change, timestamp, reason')
    .eq('id', movementId)
    .single();
  if (error) throw error;
  if (movement.reason === RECORDED_REASON) {
    throw new Error('This receipt was already recorded as a purchase.');
  }
  if (movement.reason !== UNEXPECTED_REASON) {
    return recordDraftReceipt(supabase, movement, supplierId, unitCost, boughtQty);
  }

  await createPurchaseForReceipt(supabase, movement, supplierId, unitCost, boughtQty, RECORDED_REASON);
}

async function loadPurchaseLine(supabase: SupabaseClient, itemId: string): Promise<PurchaseLineRow> {
  const { data: item, error } = await supabase
    .from('purchase_order_items')
    .select('id, po_id, product_id, expected_qty, received_qty, unit_cost, supplier_id, purchase_orders!inner(notes)')
    .eq('id', itemId)
    .single();
  if (error) throw error;
  const typed = item as unknown as PurchaseLineRow;
  if (typed.purchase_orders?.notes === 'STAFF_DRAFT') {
    throw new Error('This is a staff request, not a recorded purchase.');
  }
  return typed;
}

/**
 * Undo the COGS a mis-priced buy stamped onto waiting orders (see
 * backfillOrderItemCosts). There is no link from an order line back to the buy
 * that costed it, so this only acts when the wrong price is unique to this one
 * purchase line - if another buy of the product genuinely cost the same, the
 * order lines can't be told apart and are left for manual review.
 */
async function recostOrderLines(
  supabase: SupabaseClient,
  itemId: string,
  productId: string,
  purchasedQty: number,
  oldCost: number,
  newCost: number,
): Promise<number> {
  const { data: samePrice } = await supabase
    .from('purchase_order_items')
    .select('id')
    .eq('product_id', productId)
    .eq('unit_cost', oldCost)
    .neq('id', itemId)
    .limit(1);
  if (samePrice && samePrice.length > 0) return 0;

  const { data: lines } = await supabase
    .from('order_items')
    .select('id, quantity, orders(status, created_at)')
    .eq('product_id', productId)
    .eq('cost_price_at_sale', oldCost);

  const typedLines = (lines || []) as unknown as OrderItemCostRow[];
  const candidates = typedLines
    .filter((l) => l.orders && !VOID_ORDER_STATUSES.includes(l.orders.status))
    .sort((a, b) => new Date(a.orders!.created_at).getTime() - new Date(b.orders!.created_at).getTime());

  let remaining = purchasedQty;
  let updated = 0;
  for (const line of candidates) {
    if (remaining <= 0) break;
    if (line.quantity > remaining) continue;
    await supabase.from('order_items').update({ cost_price_at_sale: newCost }).eq('id', line.id);
    remaining -= line.quantity;
    updated += 1;
  }
  return updated;
}

/**
 * Correct a mis-keyed buy (wrong quantity, price or supplier).
 *
 * Recording a buy does not move stock - that happens at receiving - so a
 * quantity fix only changes what receiving expects. Staff can't take it below
 * what has already been received; management can (allowBelowReceived), because
 * "bought 12, received 18" is a real finding when checking against the
 * supplier's receipt and has to be recordable.
 *
 * A wrong price is different: the buy flow copies it onto the product's default
 * cost, the supplier price book and the waiting orders' COGS, and receiving
 * copies it onto the stock ledger. Each of those is corrected only where it
 * still holds the old (wrong) value, so a cost that has since been set by a
 * newer purchase is left alone.
 */
export async function editPurchaseLine(
  supabase: SupabaseClient,
  itemId: string,
  edit: PurchaseLineEdit,
  allowBelowReceived = false,
) {
  const item = await loadPurchaseLine(supabase, itemId);

  const received = Number(item.received_qty) || 0;
  const oldQty = Number(item.expected_qty) || 0;
  const oldCost = Number(item.unit_cost) || 0;
  const oldSupplierId: string | null = item.supplier_id || null;

  const newQty = edit.qty !== undefined ? edit.qty : oldQty;
  const newCost = edit.unitCost !== undefined ? edit.unitCost : oldCost;
  const newSupplierId = edit.supplierId !== undefined ? (edit.supplierId || null) : oldSupplierId;

  if (!Number.isInteger(newQty) || newQty < 1) {
    throw new Error('Quantity must be a whole number of at least 1. To cancel the purchase, remove it instead.');
  }
  if (newQty < received && !allowBelowReceived) {
    throw new Error(`${received} pcs were already received, so the quantity can't go below ${received}.`);
  }
  if (!Number.isFinite(newCost) || newCost < 0) {
    throw new Error('Unit cost must be zero or more.');
  }

  const costChanged = newCost !== oldCost;
  const supplierChanged = newSupplierId !== oldSupplierId;

  const patch: Record<string, string | number | null> = {};
  if (newQty !== oldQty) {
    patch.expected_qty = newQty;
    patch.status = received > 0 && received >= newQty ? 'received' : 'pending_receipt';
  }
  if (costChanged) patch.unit_cost = newCost;
  if (supplierChanged) patch.supplier_id = newSupplierId;
  if (Object.keys(patch).length === 0) return { changed: false, orderLinesRecosted: 0 };

  const { error: updErr } = await supabase.from('purchase_order_items').update(patch).eq('id', itemId);
  if (updErr) throw updErr;

  let orderLinesRecosted = 0;

  if (costChanged || supplierChanged) {
    const supplierName = await resolveSupplierName(supabase, newSupplierId);

    const { data: product } = await supabase
      .from('products')
      .select('initial_unit_cost, supplier_id, supplier_pricing')
      .eq('id', item.product_id)
      .single();

    const productPatch: Record<string, unknown> = {};
    const currentDefault = Number(product?.initial_unit_cost) || 0;
    if (costChanged && newCost > 0 && (currentDefault === oldCost || currentDefault === 0)) {
      productPatch.initial_unit_cost = newCost;
    }
    if (supplierChanged && newSupplierId && (product?.supplier_id || null) === oldSupplierId) {
      productPatch.supplier_id = newSupplierId;
    }
    if (newSupplierId && newCost > 0) {
      const pricing: SupplierPricingEntry[] = Array.isArray(product?.supplier_pricing)
        ? [...(product.supplier_pricing as SupplierPricingEntry[])]
        : [];
      const idx = pricing.findIndex((sp) => sp.supplierId === newSupplierId);
      if (idx >= 0) {
        const bookCost = Number(pricing[idx].unitCost) || 0;
        if (bookCost === oldCost || bookCost === 0) pricing[idx] = { ...pricing[idx], unitCost: newCost };
      } else {
        pricing.push({ supplierId: newSupplierId, supplierName: supplierName || 'Unknown Supplier', unitCost: newCost });
      }
      productPatch.supplier_pricing = pricing;
    }
    if (Object.keys(productPatch).length > 0) {
      await supabase.from('products').update(productPatch).eq('id', item.product_id);
    }

    // Already (part) received: the restock entry carries the old cost/supplier.
    // inventory_movements has no FK back to the purchase line, so match the
    // latest restock of this product booked at the old cost.
    if (received > 0) {
      const { data: movements } = await supabase
        .from('inventory_movements')
        .select('id')
        .eq('product_id', item.product_id)
        .eq('unit_cost', oldCost)
        .ilike('movement_type', 'restock')
        .order('timestamp', { ascending: false })
        .limit(1);
      if (movements && movements.length > 0) {
        await supabase
          .from('inventory_movements')
          .update({ unit_cost: newCost, supplier_name: supplierName })
          .eq('id', movements[0].id);
      }
    }

    if (costChanged && oldCost > 0 && newCost > 0) {
      orderLinesRecosted = await recostOrderLines(supabase, itemId, item.product_id, oldQty, oldCost, newCost);
    }
  }

  return { changed: true, orderLinesRecosted };
}

/**
 * Remove a buy that was recorded by mistake. Only allowed before anything has
 * been received against it - after that the stock is real and the fix belongs
 * in receiving / stock adjustment, not here.
 */
export async function removePurchaseLine(supabase: SupabaseClient, itemId: string) {
  const item = await loadPurchaseLine(supabase, itemId);

  const received = Number(item.received_qty) || 0;
  if (received > 0) {
    throw new Error(`${received} pcs were already received against this purchase, so it can't be removed. Lower the quantity instead.`);
  }

  const { error } = await supabase.from('purchase_order_items').delete().eq('id', itemId);
  if (error) throw error;

  // Don't leave an empty PO behind.
  const { data: siblings } = await supabase
    .from('purchase_order_items')
    .select('id')
    .eq('po_id', item.po_id)
    .limit(1);
  if (!siblings || siblings.length === 0) {
    await supabase.from('purchase_orders').delete().eq('id', item.po_id);
  }
}
