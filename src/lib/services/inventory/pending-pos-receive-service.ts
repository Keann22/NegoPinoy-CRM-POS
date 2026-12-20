import type { SupabaseClient } from '@supabase/supabase-js';
import { createStaffMessage, fanOutStaffNotifications, resolveRecipientNames } from '@/lib/services/staff-message-service';
import { getAffectedSalesRepOrders } from '@/lib/services/procurement-service';
import { suggestSupplierAndCost, repairFromPurchaseItem } from '@/lib/services/purchase-repair-service';
import { formatShortDelivery } from '@/lib/utils/messages';
import { insertLinkedMovement } from '@/lib/services/receipt-correction-service';
import { resolvePurchaseDiscrepancyIssues } from '@/lib/services/inventory/purchase-discrepancy-service';
import { ReceiveConflictError } from '@/lib/receive-stale-check';

export type ReceiptLinks = {
  warehouse_id: string | null;
  performed_by_id: string | null;
  performed_by_name: string | null;
};

/** Auto-resolve any open procurement issues for a product once stock is received. */
export async function autoResolveProcurementIssues(supabase: SupabaseClient, productId: string): Promise<void> {
  const { data: issues } = await supabase
    .from('procurement_issues')
    .select('id')
    .eq('product_id', productId)
    .eq('status', 'open');

  if (!issues || issues.length === 0) return;

  for (const issue of issues) {
    await supabase.from('procurement_issues').update({ status: 'resolved' }).eq('id', issue.id);
    await supabase.from('procurement_issue_messages').insert({
      issue_id: issue.id,
      sender_role: 'system',
      sender_name: 'System',
      message: 'Issue automatically resolved because the item was accepted into inventory.',
    });
  }
}

/**
 * Report a short delivery: urgent purchase_discrepancy issue for the Inbox +
 * Bell notification to Admin/Inventory leads, plus a product thread to sales
 * reps whose orders depend on this product.
 */
export async function reportShortDelivery(
  supabase: SupabaseClient,
  {
    poItem,
    receivedNow,
    note,
    actorName,
    getEscalationRecipients,
  }: {
    poItem: { po_id: string; product_id: string; expected_qty: number; received_qty: number | null };
    receivedNow: number;
    note: string;
    actorName: string;
    getEscalationRecipients: () => Promise<string[]>;
  },
): Promise<void> {
  const reason = formatShortDelivery({
    note,
    receivedNow,
    orderedTotal: poItem.expected_qty,
    receivedEarlier: poItem.received_qty || 0,
  });
  const recipientNames = await getEscalationRecipients();

  const { data: purchaseIssue, error: issueErr } = await supabase
    .from('order_issues')
    .insert({
      issue_type: 'purchase_discrepancy',
      po_id: poItem.po_id,
      product_id: poItem.product_id,
      status: 'open',
      reported_by_name: actorName,
    })
    .select('id')
    .single();

  if (issueErr) {
    console.error('Error creating purchase issue:', issueErr);
  } else {
    await supabase.from('order_issue_messages').insert({
      issue_id: purchaseIssue.id,
      sender_role: 'inventory',
      sender_name: actorName,
      message: reason,
      requires_attention: true,
      mentions: recipientNames,
    });

    await fanOutStaffNotifications(supabase, recipientNames, {
      senderName: actorName,
      message: reason,
    });
  }

  const repOrders = await getAffectedSalesRepOrders(supabase, poItem.product_id);
  const affectedSalesReps = resolveRecipientNames(Array.from(repOrders.keys()), actorName);
  if (affectedSalesReps.length > 0) {
    await createStaffMessage(supabase, {
      issueType: 'product',
      productId: poItem.product_id,
      message: reason,
      senderName: actorName,
      senderRole: 'inventory',
      recipientNames: affectedSalesReps,
      linkByRecipient: new Map(
        Array.from(repOrders, ([name, orderIdForRep]) => [name, `/dashboard/orders/${orderIdForRep}`]),
      ),
    });
  }
}

/**
 * Receive a single purchase_order_items line atomically against concurrent
 * edits, update stock, log movement, resolve issues, and auto-record cost.
 */
export async function receiveSinglePoLine(
  supabase: SupabaseClient,
  {
    itemId,
    receivedQty,
    discrepancyReason,
    targetWarehouseId,
    receiptLinks,
    actorName,
    getEscalationRecipients,
  }: {
    itemId: string;
    receivedQty: number;
    discrepancyReason?: string;
    targetWarehouseId?: string;
    receiptLinks: ReceiptLinks;
    actorName: string;
    getEscalationRecipients: () => Promise<string[]>;
  },
): Promise<void> {
  const { data: poItem, error: poErr } = await supabase
    .from('purchase_order_items')
    .select('po_id, product_id, supplier_id, unit_cost, expected_qty, received_qty')
    .eq('id', itemId)
    .single();

  if (poErr) throw poErr;

  const newReceivedQty = (poItem.received_qty || 0) + receivedQty;
  const newStatus = newReceivedQty >= poItem.expected_qty ? 'received' : 'pending_receipt';

  // Conditional update: refuse if another screen/account modified status,
  // expected_qty, or received_qty since we read it.
  // Note: DB trigger trg_purchase_order_items_sync_header keeps purchase_orders.status in sync.
  let markQuery = supabase
    .from('purchase_order_items')
    .update({ received_qty: newReceivedQty, status: newStatus })
    .eq('id', itemId)
    .eq('status', 'pending_receipt')
    .eq('expected_qty', poItem.expected_qty);
  markQuery =
    poItem.received_qty == null
      ? markQuery.is('received_qty', null)
      : markQuery.eq('received_qty', poItem.received_qty);
  const { data: marked, error: updErr } = await markQuery.select('id');

  if (updErr) throw updErr;
  if (!marked || marked.length === 0) {
    throw new ReceiveConflictError('Someone else just received this item. Refresh the page and check what is still left.');
  }

  const lineMissing = !poItem.supplier_id || !(Number(poItem.unit_cost) > 0);
  const suggestion = lineMissing
    ? await suggestSupplierAndCost(supabase, poItem.product_id, poItem.unit_cost, poItem.supplier_id)
    : {
        supplierId: poItem.supplier_id,
        supplierName: null,
        unitCost: Number(poItem.unit_cost) || 0,
        source: 'already on this receipt',
      };
  const canAutoRecord = lineMissing && suggestion.unitCost > 0 && !!suggestion.supplierId;

  const stockCost = canAutoRecord ? null : Number(poItem.unit_cost) > 0 ? Number(poItem.unit_cost) : null;
  const { error: updateError } = targetWarehouseId
    ? await supabase.rpc('increment_warehouse_stock', {
        p_product_id: poItem.product_id,
        p_warehouse_id: targetWarehouseId,
        p_qty: receivedQty,
        p_new_unit_cost: stockCost,
      })
    : await supabase.rpc('increment_stock', {
        p_product_id: poItem.product_id,
        qty: receivedQty,
        new_unit_cost: stockCost,
      });

  if (updateError) {
    try {
      await supabase
        .from('purchase_order_items')
        .update({ received_qty: poItem.received_qty, status: 'pending_receipt' })
        .eq('id', itemId)
        .eq('received_qty', newReceivedQty)
        .eq('expected_qty', poItem.expected_qty);
    } catch (rbErr: unknown) {
      console.error('Failed to roll back purchase_order_items after stock RPC error:', rbErr);
    }
    throw updateError;
  }

  if (newStatus === 'received') {
    await resolvePurchaseDiscrepancyIssues(supabase, poItem.po_id, poItem.product_id);
  }

  const isActuallyShort = newReceivedQty < Number(poItem.expected_qty || 0);
  let reason = 'Received from PO';
  if (discrepancyReason && isActuallyShort) {
    reason = formatShortDelivery({
      note: discrepancyReason,
      receivedNow: receivedQty,
      orderedTotal: poItem.expected_qty,
      receivedEarlier: poItem.received_qty || 0,
    });
  }

  await insertLinkedMovement(
    supabase,
    {
      product_id: poItem.product_id,
      quantity_change: receivedQty,
      movement_type: 'RESTOCK',
      unit_cost: canAutoRecord ? 0 : poItem.unit_cost,
      reason,
    },
    { ...receiptLinks, po_item_id: itemId },
  ).catch((mvErr: unknown) =>
    console.error('Receipt movement insert failed:', mvErr instanceof Error ? mvErr.message : mvErr),
  );

  if (discrepancyReason && isActuallyShort) {
    await reportShortDelivery(supabase, {
      poItem,
      receivedNow: receivedQty,
      note: discrepancyReason,
      actorName,
      getEscalationRecipients,
    });
  }

  await autoResolveProcurementIssues(supabase, poItem.product_id);

  if (canAutoRecord && suggestion.supplierId) {
    try {
      await repairFromPurchaseItem(supabase, itemId, suggestion.supplierId, suggestion.unitCost);
    } catch (autoErr: unknown) {
      console.error(
        `Auto-record on receive failed for item ${itemId} (left for manual entry):`,
        autoErr instanceof Error ? autoErr.message : autoErr,
      );
    }
  }
}
