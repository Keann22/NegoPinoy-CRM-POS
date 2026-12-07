import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderFormValues } from '@/lib/schemas/order';
import {
  STATUSES_THAT_CLEAR_ORDER_ISSUES,
  resolveOpenOrderIssues,
  resolveOrderIssuesForRemovedProducts,
  createOnHoldIssue,
  STATUSES_AFTER_PICKING,
  flagItemsAddedAfterPicking
} from '../order-issues-service';
import { computeOrderTotals, readOrderCarriedAmounts, saveOrderItemPriceTypes } from './order-utils';
import { diffOrderItems } from './order-change-rules';
import { findDuplicateTrackingConflicts, formatTrackingConflictMessage } from '@/lib/services/shipping/tracking-validation';

// ---------------------------------------------------------------------------
// Cancellation stock effects
// ---------------------------------------------------------------------------

/**
 * Applies a stock delta for every item on an order, exploding bundle products
 * onto their components exactly the way process_order_transaction does at sale
 * time. `sign` is +1 to restore stock (cancel) or -1 to re-deduct (un-cancel).
 */
export async function applyOrderStockDelta(
  supabase: SupabaseClient,
  orderId: string,
  sign: 1 | -1,
  reason: string
): Promise<void> {
  const { data: items, error } = await supabase
    .from('order_items')
    .select('product_id, quantity')
    .eq('order_id', orderId);
  if (error) throw error;
  // Part-only replacement lines have no product (no stock was taken for them).
  const stockItems = (items || []).filter((i) => !!i.product_id);
  if (stockItems.length === 0) return;

  const productIds = Array.from(new Set(stockItems.map(i => i.product_id)));
  const { data: products, error: prodErr } = await supabase
    .from('products')
    .select('id, name, assembly_recipe')
    .in('id', productIds);
  if (prodErr) throw prodErr;

  const recipeMap = new Map(
    (products || []).map(p => [p.id, { name: p.name, recipe: Array.isArray(p.assembly_recipe) ? p.assembly_recipe : [] }])
  );

  const applyOne = async (productId: string, qtyChange: number, movementReason: string) => {
    const { error: rpcError } = await supabase.rpc('increment_stock', {
      p_product_id: productId,
      qty: qtyChange,
      new_unit_cost: 0,
    });
    if (rpcError) throw rpcError;
    await supabase.from('inventory_movements').insert({
      product_id: productId,
      quantity_change: qtyChange,
      movement_type: qtyChange < 0 ? 'sale' : 'adjustment',
      reason: movementReason,
    });
  };

  for (const item of stockItems) {
    const entry = recipeMap.get(item.product_id);
    const recipe = entry?.recipe || [];
    if (recipe.length > 0) {
      for (const comp of recipe) {
        const componentId = comp.productId || comp.component_id;
        if (!componentId) continue;
        const compQty = sign * item.quantity * (comp.quantity || 1);
        await applyOne(componentId, compQty, `${reason} (Bundle: ${entry?.name || item.product_id})`);
      }
    } else {
      await applyOne(item.product_id, sign * item.quantity, reason);
    }
  }
}

/**
 * Applies the stock side-effect of an order status change.
 * process_order_transaction deducts stock when the order is CREATED, so moving
 * through Picked / Packed / Shipped changes nothing — deducting again there
 * double-counts every picked order (the 2026-10-08 regression). Only cancelling
 * (restore) and un-cancelling (re-deduct) touch stock.
 */
export async function handleStockStatusTransition(
  supabase: SupabaseClient,
  orderId: string,
  oldStatus: string | undefined,
  newStatus: string
): Promise<void> {
  if (oldStatus === newStatus) return;
  if (newStatus === 'Cancelled') {
    await restoreStockForCancelledOrder(supabase, orderId);
  } else if (oldStatus === 'Cancelled') {
    await deductStockForUncancelledOrder(supabase, orderId);
  }
}

/**
 * Restores stock for every item on an order that is being cancelled.
 * Stock is deducted immediately at order creation, so cancelling must reverse that deduction.
 */
export async function restoreStockForCancelledOrder(
  supabase: SupabaseClient,
  orderId: string
): Promise<void> {
  await applyOrderStockDelta(supabase, orderId, 1, `Order Cancelled: #${orderId}`);
}

/** Symmetric reversal for when a Cancelled order is moved back to an active status. */
export async function deductStockForUncancelledOrder(
  supabase: SupabaseClient,
  orderId: string
): Promise<void> {
  await applyOrderStockDelta(supabase, orderId, -1, `Order Un-cancelled: #${orderId}`);
}


// ---------------------------------------------------------------------------
// editOrder
// ---------------------------------------------------------------------------

export interface EditOrderContext {
  userProfileId: string;
  userProfileName: string;
  orderId: string;
  originalOrderDate: string;
  /** What was paid when the form opened. Not used to save: editOrder reads amount_paid again at save time. */
  originalAmountPaid: number;
  originalOrderItems: Array<{
    productId: string;
    productName: string;
    quantity: number;
    costPriceAtSale: number;
    sellingPriceAtSale: number;
  }>;
}

/**
 * Edits an existing order: reverts old inventory, re-applies new inventory, updates order record.
 * Throws on any error — caller handles toast/reload.
 */
export async function editOrder(
  supabase: SupabaseClient,
  values: OrderFormValues,
  context: EditOrderContext
): Promise<void> {
  const { subtotal, totalDiscount, insuranceFee } = computeOrderTotals(
    values.orderItems,
    values.includeInsurance ?? true
  );

  // Keep the store credit used at creation and any bus shipping fee: the RPC
  // recomputes the total from the items only.
  const carried = await readOrderCarriedAmounts(supabase, context.orderId);

  // Payments must always be recorded through Log Payment / Store Credit (which insert rows in `payments`),
  // never by raising amount_paid inside Edit Order. Use what is paid now, not when the form opened:
  // a payment logged meanwhile (Log Payment, Copilot) would otherwise be wiped.
  const actualAmountPaid = carried.amountPaid;
  const beforeCredit = subtotal - totalDiscount + insuranceFee + carried.shippingFee;
  const creditUsed = Math.min(carried.creditApplied, Math.max(0, beforeCredit));
  const creditReturned = Math.round((carried.creditApplied - creditUsed) * 100) / 100;
  const totalAmount = Math.round((beforeCredit - creditUsed) * 100) / 100;
  let balanceDue = totalAmount - actualAmountPaid;
  let overpayment = 0;

  if (balanceDue < 0) {
    overpayment = Math.abs(balanceDue);
    balanceDue = 0;
  }

  let finalOrderStatus = values.orderStatus;
  // Auto-correct status if they previously logged a COD payment but then edited the order to Full Payment
  if (balanceDue <= 0 && values.paymentType === 'Full Payment' && finalOrderStatus === 'Payment Received (COD)') {
    finalOrderStatus = 'Completed';
  }

  if (values.trackingNumber?.trim()) {
    const conflicts = await findDuplicateTrackingConflicts(supabase, values.trackingNumber, context.orderId);
    if (conflicts.length > 0) {
      throw new Error(formatTrackingConflictMessage(conflicts));
    }
  }

  const wasOldOrder = new Date(context.originalOrderDate) < new Date('2026-06-01T00:00:00+08:00');

  // Construct payload for RPC
  const payload = {
    isEdit: true,
    orderId: context.orderId,
    wasOldOrder,
    originalOrderItems: context.originalOrderItems,
    customerId: values.customerId,
    orderStatus: finalOrderStatus,
    totalAmount,
    paymentType: values.paymentType,
    shippingDetails: values.shippingDetails,
    installmentMonths: values.paymentType === 'Installment' ? values.installmentMonths : null,
    monthlyPayment: values.paymentType === 'Installment' ? values.monthlyPayment : null,
    orderDate: values.orderDate.toISOString(),
    subtotal,
    totalDiscount,
    insuranceFee,
    balanceDue,
    salesPersonId: context.userProfileId, // Note: using profile ID for recorded_by
    salesPersonName: null, // Doesn't need to be updated on edit
    platformFees: values.platformFees,
    trackingNumber: values.trackingNumber,
    amountPaid: actualAmountPaid,
    proofUrl: null, // Not updating proof on edit
    orderItems: values.orderItems,
    overpayment: overpayment
  };

  const { error } = await supabase.rpc('process_order_transaction', { payload });
  if (error) throw error;

  await saveOrderItemPriceTypes(supabase, context.orderId, values.orderItems);

  // Items removed so the order costs less than the credit it used: give the
  // unused credit back to the customer.
  if (creditReturned > 0 && values.customerId) {
    try {
      const { data: cust } = await supabase
        .from('customers')
        .select('store_credit')
        .eq('id', values.customerId)
        .single();
      const current = Number(cust?.store_credit) || 0;
      await supabase
        .from('customers')
        .update({ store_credit: Math.round((current + creditReturned) * 100) / 100 })
        .eq('id', values.customerId);
      await supabase.from('order_logs').insert({
        order_id: context.orderId,
        status: 'Store credit returned',
        user_name: context.userProfileName,
        snapshot_data: { amount: creditReturned, reason: 'Order edited below the credit it used' },
      });
    } catch (e) {
      console.error('Failed to return unused store credit:', e);
    }
  }

  // -- Auto-deduct from Procurement Sheet --
  const oldMap = new Map<string, number>();
  for (const item of context.originalOrderItems) {
    oldMap.set(item.productId, (oldMap.get(item.productId) || 0) + item.quantity);
  }
  const newMap = new Map<string, number>();
  for (const item of values.orderItems) {
    newMap.set(item.productId, (newMap.get(item.productId) || 0) + item.quantity);
  }

  const deductions: { productId: string; deductQty: number }[] = [];
  for (const [productId, oldQty] of Array.from(oldMap.entries())) {
    const newQty = newMap.get(productId) || 0;
    if (newQty < oldQty) {
      deductions.push({ productId, deductQty: oldQty - newQty });
    }
  }

  if (deductions.length > 0) {
    try {
      const { data: draftPo } = await supabase
        .from('purchase_orders')
        .select('id')
        .eq('notes', 'STAFF_DRAFT')
        .eq('status', 'pending_receipt')
        .limit(1)
        .maybeSingle();

      if (draftPo) {
        for (const deduction of deductions) {
          const { data: item } = await supabase
            .from('purchase_order_items')
            .select('id, expected_qty')
            .eq('po_id', draftPo.id)
            .eq('product_id', deduction.productId)
            .limit(1)
            .maybeSingle();

          if (item) {
            const newExpectedQty = item.expected_qty - deduction.deductQty;
            if (newExpectedQty <= 0) {
              // Deleting the draft line cascades its procurement_request_sources away.
              await supabase.from('purchase_order_items').delete().eq('id', item.id);
            } else {
              await supabase.from('purchase_order_items').update({ expected_qty: newExpectedQty }).eq('id', item.id);

              // Keep this order's source row in step with the lowered demand, so
              // the Staff Req. count and its detail dialog stay reconciled (and
              // autoCleanupStaffDrafts doesn't later over-deduct against a stale
              // source quantity).
              const { data: src } = await supabase
                .from('procurement_request_sources')
                .select('id, quantity')
                .eq('purchase_order_item_id', item.id)
                .eq('order_id', context.orderId)
                .maybeSingle();

              if (src) {
                const newSrcQty = src.quantity - deduction.deductQty;
                if (newSrcQty <= 0) {
                  await supabase.from('procurement_request_sources').delete().eq('id', src.id);
                } else {
                  await supabase.from('procurement_request_sources').update({ quantity: newSrcQty }).eq('id', src.id);
                }
              }
            }
          }
        }
      }
    } catch (e) {
      console.error("Failed to deduct from procurement:", e);
    }
  }

  // Log the edit, with what changed in the items.
  const itemChanges = diffOrderItems(
    context.originalOrderItems,
    values.orderItems.map((i) => ({ productId: i.productId, productName: i.productName, quantity: i.quantity }))
  );
  try {
    await supabase.from('order_logs').insert({
      order_id: context.orderId,
      status: 'Order Edited',
      user_name: context.userProfileName,
      snapshot_data: itemChanges.length > 0 ? { changes: itemChanges } : null,
    });
  } catch (e) {
    console.error("Failed to log order edit:", e);
  }

  // The warehouse may be picking from the old printed form: tell them.
  if (itemChanges.length > 0 && typeof window !== 'undefined') {
    await fetch('/api/orders/changes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: context.orderId, changes: itemChanges }),
    }).catch((e) => console.error('Failed to save order change notice:', e));
  }

  // -- Auto-resolve issues for removed products --
  try {
    const remainingProductIds = values.orderItems.map(i => i.productId);
    await resolveOrderIssuesForRemovedProducts(supabase, context.orderId, remainingProductIds);
  } catch (e) {
    console.error("Failed to auto-resolve issues for removed products:", e);
  }

  // -- Auto-resolve ALL issues if status clears them --
  if (STATUSES_THAT_CLEAR_ORDER_ISSUES.includes(finalOrderStatus)) {
    try {
      await resolveOpenOrderIssues(supabase, context.orderId);
    } catch(e) {
      console.error("Failed to resolve open issues on edit:", e);
    }
  }

  // -- Items added after picking were never picked: mark them so they get picked --
  // Runs after the auto-resolve above, which would otherwise close these new issues.
  if (STATUSES_AFTER_PICKING.includes(finalOrderStatus)) {
    try {
      const flagged = await flagItemsAddedAfterPicking(
        supabase,
        context.orderId,
        context.originalOrderItems,
        values.orderItems,
        context.userProfileName
      );
      if (flagged && finalOrderStatus !== 'Picked (with issue)') {
        await supabase.from('orders').update({ status: 'Picked (with issue)' }).eq('id', context.orderId);
        await supabase.from('order_logs').insert({
          order_id: context.orderId,
          status: 'Picked (with issue)',
          user_name: context.userProfileName,
          snapshot_data: { reason: 'Items added after picking' },
        });
      }
    } catch (e) {
      console.error('Failed to flag items added after picking:', e);
    }
  }

  if (finalOrderStatus === 'On-Hold') {
    try {
      await createOnHoldIssue(supabase, context.orderId);
    } catch (e) {
      console.error("Failed to create issue for On-Hold order:", e);
    }
  }
}
