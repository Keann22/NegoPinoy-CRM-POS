import type { SupabaseClient } from '@supabase/supabase-js';
import type { TaskCaller } from '@/lib/services/staff-tasks/staff-task-service';
import { extractBoxTrackingNumber, isBlockingOpenReturn, type ReturnCaseMergeCheck } from '@/lib/services/orders/order-merge-rules';
import { round2 } from '@/lib/services/payments/order-payment-rules';
import { checkNewlyPaid } from '@/lib/services/priority-notify-service';
import {
  isMovePaymentSourceStatus,
  isMovePaymentTargetStatus,
  movablePaymentPart,
  MOVE_PAYMENT_SOURCE_STATUSES,
} from './payment-move-rules';
import type {
  MovePaymentContext,
  MovePaymentInput,
  MovePaymentResult,
  MovePaymentSourceInfo,
  MovePaymentTargetOrder,
} from '@/types/payment-move.types';

export class PaymentMoveError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = 'PaymentMoveError';
  }
}

interface CustomerRef {
  full_name: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
}

interface OrderRow {
  id: string;
  customer_id: string | null;
  order_date: string;
  status: string;
  payment_method: string | null;
  total_amount: number | string | null;
  amount_paid: number | string | null;
  balance_due: number | string | null;
  tracking_number: string | null;
  boxes_config: unknown;
  shipping_verified: boolean | null;
  shipping_payment_type: string | null;
  customers?: CustomerRef | CustomerRef[] | null;
}

interface PaymentRow {
  amount: number | string | null;
  status: string | null;
  payment_method: string | null;
  fee_type: string | null;
  fee_amount: number | string | null;
  notes: string | null;
}

interface TargetReturnRow extends ReturnCaseMergeCheck {
  order_id: string;
}

interface ItemNameRow {
  order_id: string;
  product_name: string | null;
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const shortCodeOf = (id: string) => id.slice(0, 7).toUpperCase();

function hasTrackingOnOrder(o: Pick<OrderRow, 'tracking_number' | 'boxes_config'>): boolean {
  return Boolean((o.tracking_number || '').trim() || extractBoxTrackingNumber(o.boxes_config));
}

function summarizeItems(names: string[]): string | undefined {
  if (names.length === 0) return undefined;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}, ${names[1]}`;
  return `${names[0]}, ${names[1]} (+${names.length - 2} more)`;
}

export async function getMovePaymentContext(
  supabase: SupabaseClient,
  orderId: string,
  caller: TaskCaller,
): Promise<MovePaymentContext> {
  if (!caller.isManagement && !caller.isSales) {
    throw new PaymentMoveError('Only Sales and Owners can move payments.', 403);
  }
  const id = String(orderId || '').trim();
  if (!id) throw new PaymentMoveError('Order is required.');

  const [orderRes, payRes, retRes, busRes] = await Promise.all([
    supabase
      .from('orders')
      .select(
        'id, customer_id, order_date, status, payment_method, total_amount, amount_paid, balance_due, tracking_number, boxes_config, shipping_verified, shipping_payment_type, customers(full_name, assigned_agent_id, assigned_agent_name)',
      )
      .eq('id', id)
      .maybeSingle(),
    supabase.from('payments').select('amount, status, payment_method, fee_type, fee_amount, notes').eq('order_id', id),
    supabase
      .from('customer_returns')
      .select('status, source, partial, outcome, outcome_done_at, replacement_order_id')
      .eq('order_id', id),
    supabase.from('bus_shipment_orders').select('order_id').eq('order_id', id).limit(1),
  ]);
  for (const r of [orderRes, payRes, retRes, busRes]) if (r.error) throw r.error;

  const src = orderRes.data as unknown as OrderRow | null;
  if (!src) throw new PaymentMoveError('Order not found.', 404);

  const cust = one(src.customers);
  if (!caller.isManagement && cust?.assigned_agent_id && cust.assigned_agent_id !== caller.id) {
    throw new PaymentMoveError(
      `This customer belongs to ${cust.assigned_agent_name || 'another sales agent'}.`,
      403,
    );
  }

  const activePayments = ((payRes.data || []) as PaymentRow[]).filter(
    (p) => (p.status || '') !== 'Rejected' && Number(p.amount || 0) > 0,
  );
  const backedPaid = round2(activePayments.reduce((s, p) => s + Number(p.amount || 0), 0));
  const movablePaid = round2(activePayments.reduce((s, p) => s + movablePaymentPart(p), 0));
  const hasPendingPayment = activePayments.some((p) => (p.status || 'Pending') === 'Pending');

  const srcPaid = round2(Math.max(0, Number(src.amount_paid || 0)));
  const srcTotal = round2(Math.max(0, Number(src.total_amount || 0)));
  const effectiveSrcPaid = round2(Math.min(srcPaid, srcTotal));
  const srcBalance = round2(Math.max(0, srcTotal - srcPaid));
  const srcCode = shortCodeOf(src.id);

  const source: MovePaymentSourceInfo = {
    orderId: src.id,
    shortCode: srcCode,
    status: src.status,
    paymentType: src.payment_method || 'COD',
    totalAmount: srcTotal,
    amountPaid: srcPaid,
    balanceDue: srcBalance,
    movablePaid,
    backedPaid,
    hasPendingPayment,
    shippingVerified: Boolean(src.shipping_verified),
    shippingPaymentType: src.shipping_payment_type,
  };

  let blockedReason: string | null = null;
  if (!src.customer_id) {
    blockedReason = 'This order is not linked to a customer.';
  } else if (!isMovePaymentSourceStatus(src.status)) {
    blockedReason = `Order #${srcCode} is "${src.status}". Payments can only be moved out of pre-shipping orders.`;
  } else if (hasTrackingOnOrder(src)) {
    blockedReason = `Order #${srcCode} already has a tracking number.`;
  } else if ((busRes.data || []).length > 0) {
    blockedReason = `Order #${srcCode} is already on a bus shipment.`;
  } else if (((retRes.data || []) as ReturnCaseMergeCheck[]).some(isBlockingOpenReturn)) {
    blockedReason = `Order #${srcCode} has an open return case.`;
  } else if (srcPaid <= 0.009) {
    blockedReason = `Order #${srcCode} has ₱0 paid to move.`;
  } else if (srcPaid > backedPaid + 1) {
    blockedReason = `Order #${srcCode} shows ₱${srcPaid.toFixed(2)} paid, but its payments add up to ₱${backedPaid.toFixed(2)}. Fix the payments first (Payment & Remittance Audit → Unlogged Paid).`;
  } else if (effectiveSrcPaid <= 0.009) {
    blockedReason = `Order #${srcCode} has ₱0 movable paid balance (overpayment above total is already in store credit).`;
  } else if (movablePaid <= 0.009) {
    blockedReason = `No movable item payments on #${srcCode} (fee-only or remittance payments cannot move).`;
  }

  if (blockedReason || !src.customer_id) {
    return { source, targets: [], customerName: cust?.full_name ?? null, blockedReason };
  }

  const { data: candRows, error: candErr } = await supabase
    .from('orders')
    .select('id, order_date, status, payment_method, total_amount, amount_paid, balance_due, tracking_number, boxes_config')
    .eq('customer_id', src.customer_id)
    .neq('id', src.id)
    .not('status', 'in', '("Cancelled","Returned","Completed","Payment Received (COD)")')
    .order('order_date', { ascending: false })
    .limit(100);
  if (candErr) throw candErr;

  const unpaidCandidates = ((candRows || []) as OrderRow[]).filter((o) => {
    if (!isMovePaymentTargetStatus(o.status)) return false;
    const paid = round2(Math.max(0, Number(o.amount_paid || 0)));
    const total = round2(Math.max(0, Number(o.total_amount || 0)));
    return round2(total - paid) > 0.009;
  });

  const itemsByOrder = new Map<string, string[]>();
  const blockedTargetIds = new Set<string>();
  if (unpaidCandidates.length > 0) {
    const candidateIds = unpaidCandidates.map((o) => o.id);
    const [itemRes, tgtRetRes] = await Promise.all([
      supabase.from('order_items').select('order_id, product_name').in('order_id', candidateIds),
      supabase
        .from('customer_returns')
        .select('order_id, status, source, partial, outcome, outcome_done_at, replacement_order_id')
        .in('order_id', candidateIds),
    ]);
    if (itemRes.error) throw itemRes.error;
    if (tgtRetRes.error) throw tgtRetRes.error;

    for (const row of (itemRes.data || []) as ItemNameRow[]) {
      const list = itemsByOrder.get(row.order_id) || [];
      if (row.product_name) list.push(row.product_name);
      itemsByOrder.set(row.order_id, list);
    }
    for (const r of (tgtRetRes.data || []) as TargetReturnRow[]) {
      if (isBlockingOpenReturn(r)) blockedTargetIds.add(r.order_id);
    }
  }

  const eligibleRows = unpaidCandidates.filter((o) => !blockedTargetIds.has(o.id));

  const preShippingSet = new Set<string>(MOVE_PAYMENT_SOURCE_STATUSES);
  const targets: MovePaymentTargetOrder[] = eligibleRows
    .map((o) => {
      const paid = round2(Math.max(0, Number(o.amount_paid || 0)));
      const total = round2(Math.max(0, Number(o.total_amount || 0)));
      return {
        id: o.id,
        shortCode: shortCodeOf(o.id),
        orderDate: o.order_date,
        status: o.status,
        paymentType: o.payment_method || 'COD',
        totalAmount: total,
        amountPaid: paid,
        balanceDue: round2(Math.max(0, total - paid)),
        hasTracking: hasTrackingOnOrder(o),
        itemSummary: summarizeItems(itemsByOrder.get(o.id) || []),
      };
    })
    .sort((a, b) => {
      const aPre = preShippingSet.has(a.status) ? 0 : 1;
      const bPre = preShippingSet.has(b.status) ? 0 : 1;
      if (aPre !== bPre) return aPre - bPre;
      return (new Date(b.orderDate).getTime() || 0) - (new Date(a.orderDate).getTime() || 0);
    });

  return { source, targets, customerName: cust?.full_name ?? null, blockedReason: null };
}

export async function moveOrderPayment(
  supabase: SupabaseClient,
  input: MovePaymentInput,
  caller: TaskCaller,
): Promise<MovePaymentResult> {
  if (!caller.isManagement && !caller.isSales) {
    throw new PaymentMoveError('Only Sales and Owners can move payments.', 403);
  }

  const sourceOrderId = String(input?.sourceOrderId || '').trim();
  const targetOrderId = String(input?.targetOrderId || '').trim();
  const amount = round2(Number(input?.amount ?? 0));
  if (!sourceOrderId || !targetOrderId) {
    throw new PaymentMoveError('Source and target orders are required.');
  }
  if (sourceOrderId === targetOrderId) {
    throw new PaymentMoveError('Pick a different target order.');
  }
  if (!Number.isFinite(amount) || amount <= 0.009) {
    throw new PaymentMoveError('Amount to move must be greater than ₱0.');
  }

  const { data: ordRows, error: ordErr } = await supabase
    .from('orders')
    .select('id, customer_id, payment_method, total_amount, amount_paid, customers(assigned_agent_id, assigned_agent_name)')
    .in('id', [sourceOrderId, targetOrderId]);
  if (ordErr) throw ordErr;

  const byId = new Map(((ordRows || []) as unknown as OrderRow[]).map((o) => [o.id, o]));
  const src = byId.get(sourceOrderId);
  const tgt = byId.get(targetOrderId);
  if (!src) throw new PaymentMoveError('Source order not found.', 404);
  if (!tgt) throw new PaymentMoveError('Target order not found.', 404);
  if (!src.customer_id || src.customer_id !== tgt.customer_id) {
    throw new PaymentMoveError('Payments can only be moved between orders of the same customer.');
  }

  const cust = one(src.customers);
  if (!caller.isManagement && cust?.assigned_agent_id && cust.assigned_agent_id !== caller.id) {
    throw new PaymentMoveError(
      `This customer belongs to ${cust.assigned_agent_name || 'another sales agent'}.`,
      403,
    );
  }

  // Only allow switching COD -> Full Payment when the move actually settles the target to ₱0.
  const tgtPaid = round2(Math.max(0, Number(tgt.amount_paid || 0)));
  const tgtBalance = round2(Math.max(0, Number(tgt.total_amount || 0) - tgtPaid));
  const targetPaymentMethod =
    input.switchCodToFullPayment && tgt.payment_method === 'COD' && round2(tgtBalance - amount) <= 0.009
      ? 'Full Payment'
      : null;

  const { data, error } = await supabase.rpc('move_order_payment', {
    p_source_order_id: sourceOrderId,
    p_target_order_id: targetOrderId,
    p_amount: amount,
    p_actor_name: caller.name,
    p_target_payment_method: targetPaymentMethod,
    p_note: input.note ? input.note.trim() : null,
  });
  if (error) throw new PaymentMoveError(error.message || 'Failed to move payment.');

  const result = data as MovePaymentResult;
  if (result.targetBalanceDue <= 0.009) {
    await checkNewlyPaid(supabase, result.targetOrderId).catch((err) => {
      console.error('Move payment paid-check failed:', err);
    });
  }

  return result;
}
