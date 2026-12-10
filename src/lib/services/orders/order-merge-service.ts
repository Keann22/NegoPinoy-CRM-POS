import type { SupabaseClient } from '@supabase/supabase-js';
import type { TaskCaller } from '@/lib/services/staff-tasks/staff-task-service';
import { recordOrderChange } from './order-change-service';
import {
  extractBoxTrackingNumber,
  hasBoxesConfigItems,
  isBlockingOpenReturn,
  MERGE_PAYMENT_METHODS,
  shortCodeOf,
  UNPICKED_MERGE_STATUSES,
  validateOrdersForMerge,
} from './order-merge-rules';
import type { OrderItemChange } from '@/types/order-changes';
import type { OrderStatus, PaymentType } from '@/types/order.types';
import type {
  MergeCandidateOrder,
  MergeOrdersRequest,
  MergeOrdersResponse,
  MergePaymentMethod,
} from '@/types/order-merge.types';

export class OrderMergeError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'OrderMergeError';
    this.status = status;
  }
}

interface CustomerRow {
  id: string;
  full_name: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
}

interface OrderBoxTrack {
  tracking_number?: string | null;
}

interface OrderQueryRow {
  id: string;
  customer_id: string;
  order_date: string;
  status: string;
  payment_method: string;
  total_amount: number | string | null;
  amount_paid: number | string | null;
  balance_due: number | string | null;
  shipping_fee: number | string | null;
  tracking_number: string | null;
  installment_months: number | null;
  boxes_config: OrderBoxTrack[] | null;
  packed_at: string | null;
  shipping_verified: boolean | null;
  shipping_payment_type: string | null;
  customers: CustomerRow | CustomerRow[] | null;
}

interface ReturnCaseRow {
  order_id: string;
  status: string | null;
  source: string | null;
  partial: boolean | null;
  outcome: string | null;
  outcome_done_at: string | null;
  replacement_order_id: string | null;
}

interface OrderItemQtyRow {
  order_id: string;
  product_id: string | null;
  product_name: string | null;
  quantity: number | null;
  is_packed: boolean | null;
}

interface ShelfPickRow {
  order_id: string;
  picked_qty: number | null;
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

/**
 * Validates ownership, stage rules, and blocks, then atomically merges
 * `sourceOrderIds` into `targetOrderId` via `public.merge_orders(...)`.
 */
export async function mergeOrders(
  supabase: SupabaseClient,
  input: MergeOrdersRequest,
  caller: TaskCaller
): Promise<MergeOrdersResponse> {
  if (!caller.isManagement && !caller.isSales) {
    throw new OrderMergeError('Only Sales and Owners can merge orders.', 403);
  }

  const targetOrderId = String(input.targetOrderId || '').trim();
  if (!targetOrderId) throw new OrderMergeError('Target order is required.');

  const sourceOrderIds = Array.from(
    new Set(
      (input.sourceOrderIds || [])
        .map((id) => String(id || '').trim())
        .filter((id) => id && id !== targetOrderId)
    )
  );
  if (sourceOrderIds.length === 0) {
    throw new OrderMergeError('Select at least one other order to merge.');
  }

  const paymentMethod = input.paymentMethod as MergePaymentMethod;
  if (!MERGE_PAYMENT_METHODS.includes(paymentMethod)) {
    throw new OrderMergeError('Choose a valid payment type for the combined order.');
  }

  const allIds = [targetOrderId, ...sourceOrderIds];

  const [ordersRes, busRes, returnsRes, issuesRes, allItemsRes, shelfPicksRes] = await Promise.all([
    supabase
      .from('orders')
      .select(
        'id, customer_id, order_date, status, payment_method, total_amount, amount_paid, balance_due, shipping_fee, tracking_number, installment_months, boxes_config, packed_at, shipping_verified, shipping_payment_type, customers(id, full_name, assigned_agent_id, assigned_agent_name)'
      )
      .in('id', allIds),
    supabase.from('bus_shipment_orders').select('order_id').in('order_id', allIds),
    supabase
      .from('customer_returns')
      .select('order_id, status, source, partial, outcome, outcome_done_at, replacement_order_id')
      .in('order_id', allIds)
      .not('status', 'in', '("closed","cancelled")'),
    supabase
      .from('order_issues')
      .select('order_id')
      .in('order_id', allIds)
      .eq('status', 'open'),
    supabase
      .from('order_items')
      .select('order_id, product_id, product_name, quantity, is_packed')
      .in('order_id', allIds),
    supabase
      .from('shelf_stock_order_picks')
      .select('order_id, picked_qty')
      .in('order_id', allIds),
  ]);

  if (ordersRes.error) throw ordersRes.error;
  if (busRes.error) throw busRes.error;
  if (returnsRes.error) throw returnsRes.error;
  if (issuesRes.error) throw issuesRes.error;
  if (allItemsRes.error) throw allItemsRes.error;
  if (shelfPicksRes.error) throw shelfPicksRes.error;

  const rows = (ordersRes.data || []) as unknown as OrderQueryRow[];
  if (rows.length !== allIds.length) {
    throw new OrderMergeError('One or more selected orders were not found.', 404);
  }

  const busRows = (busRes.data || []) as { order_id: string }[];
  if (busRows.length > 0) {
    const blocked = busRows.map((r) => `#${shortCodeOf(r.order_id)}`).join(', ');
    throw new OrderMergeError(`Already assigned to a bus shipment: ${blocked}.`);
  }

  const returnRows = ((returnsRes.data || []) as ReturnCaseRow[]).filter(isBlockingOpenReturn);
  if (returnRows.length > 0) {
    const blocked = returnRows.map((r) => `#${shortCodeOf(r.order_id)}`).join(', ');
    throw new OrderMergeError(`Has an open return case: ${blocked}.`);
  }

  const firstCust = one(rows[0].customers);
  if (!caller.isManagement && firstCust?.assigned_agent_id && firstCust.assigned_agent_id !== caller.id) {
    throw new OrderMergeError(
      `This customer belongs to ${firstCust.assigned_agent_name || 'another sales agent'}.`,
      403
    );
  }

  const openIssueOrderIds = new Set(((issuesRes.data || []) as { order_id: string }[]).map((r) => r.order_id));
  const items = (allItemsRes.data || []) as OrderItemQtyRow[];
  const shelfPickOrderIds = new Set(
    ((shelfPicksRes.data || []) as ShelfPickRow[])
      .filter((r) => Number(r.picked_qty || 0) > 0)
      .map((r) => r.order_id)
  );

  const itemsByOrder = new Map<string, OrderItemQtyRow[]>();
  for (const it of items) {
    const list = itemsByOrder.get(it.order_id) || [];
    list.push(it);
    itemsByOrder.set(it.order_id, list);
  }

  const candidates: MergeCandidateOrder[] = rows.map((r) => {
    const ordItems = itemsByOrder.get(r.id) || [];
    const totalCount = ordItems.length;
    const packedCount = ordItems.filter((it) => Boolean(it.is_packed)).length;
    const hasPick = packedCount > 0 || shelfPickOrderIds.has(r.id);
    const isUnpickedStatus = UNPICKED_MERGE_STATUSES.includes(r.status as OrderStatus);
    const hasPartiallyPackedItems = isUnpickedStatus && hasPick && (totalCount === 0 || packedCount < totalCount);
    const hasPackedItems = isUnpickedStatus && hasPick && totalCount > 0 && packedCount >= totalCount;
    const hasBoxesConfig = hasBoxesConfigItems(r.boxes_config);
    const boxTracking = extractBoxTrackingNumber(r.boxes_config);

    return {
      id: r.id,
      customerId: r.customer_id,
      customerName: one(r.customers)?.full_name || 'Customer',
      orderDate: r.order_date,
      orderStatus: r.status as OrderStatus,
      paymentType: r.payment_method as PaymentType,
      totalAmount: Number(r.total_amount || 0),
      amountPaid: Number(r.amount_paid || 0),
      balanceDue: Number(r.balance_due || 0),
      shippingFee: Number(r.shipping_fee || 0),
      trackingNumber: r.tracking_number || boxTracking,
      installmentMonths: r.installment_months,
      hasOpenIssues: openIssueOrderIds.has(r.id),
      itemCount: ordItems.reduce((sum, it) => sum + Math.max(0, Number(it.quantity || 0)), 0),
      hasPackedItems,
      hasPartiallyPackedItems,
      hasBoxesConfig,
      hasPackedMetadata: Boolean(r.packed_at || r.shipping_verified),
      shippingPaymentType: r.shipping_payment_type,
    };
  });

  const validation = validateOrdersForMerge(candidates, targetOrderId);
  if (!validation.ok) {
    throw new OrderMergeError(validation.errors[0] || 'These orders cannot be merged.');
  }

  // Snapshot pre-merge target & source item quantities per product_id for accurate change alerts/reprints.
  const targetBeforeByProduct = new Map<string, number>();
  const productNameById = new Map<string, string>();
  for (const item of itemsByOrder.get(targetOrderId) || []) {
    if (!item.product_id) continue;
    const qty = Number(item.quantity || 0);
    if (qty <= 0) continue;
    targetBeforeByProduct.set(item.product_id, (targetBeforeByProduct.get(item.product_id) || 0) + qty);
    if (item.product_name) productNameById.set(item.product_id, item.product_name);
  }

  const sourceAddedByProduct = new Map<string, number>();
  for (const srcId of sourceOrderIds) {
    for (const item of itemsByOrder.get(srcId) || []) {
      if (!item.product_id) continue;
      const qty = Number(item.quantity || 0);
      if (qty <= 0) continue;
      sourceAddedByProduct.set(item.product_id, (sourceAddedByProduct.get(item.product_id) || 0) + qty);
      if (item.product_name && !productNameById.has(item.product_id)) {
        productNameById.set(item.product_id, item.product_name);
      }
    }
  }

  const addedChanges: OrderItemChange[] = [];
  sourceAddedByProduct.forEach((addedQty, productId) => {
    const before = targetBeforeByProduct.get(productId) || 0;
    addedChanges.push({
      product_id: productId,
      name: productNameById.get(productId) || 'Item',
      before,
      after: before + addedQty,
    });
  });

  const { data: rpcData, error: rpcErr } = await supabase.rpc('merge_orders', {
    p_target_order_id: targetOrderId,
    p_source_order_ids: sourceOrderIds,
    p_payment_method: paymentMethod,
    p_actor_name: caller.name,
    p_installment_months: input.installmentMonths ?? null,
  });

  if (rpcErr) {
    throw new OrderMergeError(rpcErr.message || 'Failed to merge orders.');
  }

  const result = rpcData as MergeOrdersResponse;

  // Surface on "Orders changed after printing" when any merged order was already printed or picked.
  if (result.needsReprintAlert && addedChanges.length > 0) {
    await recordOrderChange(supabase, targetOrderId, addedChanges, caller.name, { force: true }).catch((err) => {
      console.error('Failed to record order change alert after merge:', err);
    });
  }

  return { ...result, itemChanges: addedChanges };
}
