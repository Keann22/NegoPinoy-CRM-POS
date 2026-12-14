import type { SupabaseClient } from '@supabase/supabase-js';
import { round2 } from './order-payment-rules';
import { paymentRejectionOrderDelta } from '@/lib/payments/payment-fee-rules';
import { adjustCustomerStoreCredit } from './store-credit-service';
import { notifyOwners } from '@/lib/services/customer-returns/customer-return-service';
import { createOwnerActionTask } from '@/lib/services/staff-tasks/owner-action-task-service';

/**
 * Rejecting a payment takes it off what the order shows as paid (owner, 2026-12-04).
 * Before, a rejected screenshot (fake, not ours, duplicate) left the order looking paid.
 * Un-rejecting (back to Pending / Verified) puts it back.
 *
 * - Cancelled orders are left alone: their money was settled by the cancel flow
 *   (store credit / refund), which owners decide separately. All 23 rejects up to
 *   2026-12-04 were on cancelled orders.
 * - If the payment had pushed the order over its total, the extra went to store
 *   credit when it was logged; rejecting takes that credit back (never below 0;
 *   owners are told if it was already used). Un-rejecting gives it back.
 *   A "[Tip / Keep the change" payment never made credit, so none is taken.
 * - The order's status isn't changed; the activity log and a bell say what happened.
 */

export interface PaymentBefore {
  id: string;
  order_id: string | null;
  amount: number | string;
  status: string | null;
  notes: string | null;
  payment_method?: string | null;
  fee_type?: string | null;
  fee_amount?: number | string | null;
}

interface OrderRow {
  id: string;
  status: string | null;
  total_amount: number | string | null;
  amount_paid: number | string | null;
  shipping_fee?: number | string | null;
  customer_id: string | null;
  sales_person_name: string | null;
}

export interface PaidChange {
  newPaid: number;
  newBalance: number;
  /** Store credit to add (+) or take back (−). */
  creditChange: number;
}

/** What moving `delta` pesos on or off an order does. Pure, for tests. */
export function paidChange(
  order: Pick<OrderRow, 'total_amount' | 'amount_paid'>,
  delta: number,
  madeCredit = true,
): PaidChange {
  const total = Number(order.total_amount || 0);
  const oldPaid = Number(order.amount_paid || 0);
  const newPaid = round2(Math.max(0, oldPaid + delta));
  const newBalance = round2(Math.max(0, total - newPaid));
  const creditChange = madeCredit
    ? round2(Math.max(0, newPaid - total) - Math.max(0, oldPaid - total))
    : 0;
  return { newPaid, newBalance, creditChange };
}

/** Store credit delta for a rejected/restored payment based on its payment method. */
export function storeCreditMethodDelta(paymentMethod: string | null | undefined, delta: number): number {
  if (paymentMethod !== 'Store Credit' || !delta) return 0;
  // Rejecting (delta < 0) restores +|delta| credit; restoring (delta > 0) takes back -delta credit.
  return round2(-delta);
}

const shortId = (id: string) => id.slice(0, 7).toUpperCase();
const peso = (n: number) =>
  `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface RejectMoneySummary {
  ordersAdjusted: number;
  skippedCancelled: number;
}

export async function applyPaymentRejectionMoney(
  supabase: SupabaseClient,
  before: PaymentBefore[],
  newStatus: string,
  actorName: string,
): Promise<RejectMoneySummary> {
  // Per order: pesos to move (− rejected, + restored), whether non-credit payments made overpayment credit,
  // and direct store credit restored/re-taken when rejecting/restoring a 'Store Credit' payment.
  const perOrder = new Map<
    string,
    { delta: number; sfDelta: number; madeCredit: boolean; directCreditDelta: number; paymentIds: string[] }
  >();
  for (const p of before) {
    if (!p.order_id) continue;
    const wasRejected = p.status === 'Rejected';
    const nowRejected = newStatus === 'Rejected';
    if (wasRejected === nowRejected) continue;
    const amount = Number(p.amount) || 0;
    if (amount <= 0) continue;
    const sign = nowRejected ? -1 : 1;
    const { paidDelta, shippingFeeDelta, madeCredit } = paymentRejectionOrderDelta(p);
    const delta = round2(sign * paidDelta);
    const sfDelta = round2(sign * shippingFeeDelta);
    const entry = perOrder.get(p.order_id) || {
      delta: 0,
      sfDelta: 0,
      madeCredit: true,
      directCreditDelta: 0,
      paymentIds: [],
    };
    entry.delta = round2(entry.delta + delta);
    entry.sfDelta = round2(entry.sfDelta + sfDelta);
    if (p.payment_method === 'Store Credit') {
      entry.madeCredit = false;
      entry.directCreditDelta = round2(entry.directCreditDelta + storeCreditMethodDelta(p.payment_method, delta));
    } else if (!madeCredit) {
      entry.madeCredit = false;
    }
    entry.paymentIds.push(p.id);
    perOrder.set(p.order_id, entry);
  }
  const summary: RejectMoneySummary = { ordersAdjusted: 0, skippedCancelled: 0 };
  if (perOrder.size === 0) return summary;

  const { data, error } = await supabase
    .from('orders')
    .select('id, status, total_amount, amount_paid, shipping_fee, customer_id, sales_person_name')
    .in('id', Array.from(perOrder.keys()));
  if (error) throw error;

  for (const order of (data || []) as OrderRow[]) {
    const move = perOrder.get(order.id)!;
    if (order.status === 'Cancelled') {
      summary.skippedCancelled += 1;
      continue;
    }
    const nextTotal = round2(Math.max(0, Number(order.total_amount || 0) + move.sfDelta));
    const nextSf = round2(Math.max(0, Number(order.shipping_fee || 0) + move.sfDelta));
    const change = paidChange({ total_amount: nextTotal, amount_paid: order.amount_paid }, move.delta, move.madeCredit);
    const orderPatch: Record<string, unknown> = {
      amount_paid: change.newPaid,
      balance_due: change.newBalance,
    };
    if (move.sfDelta !== 0) {
      orderPatch.total_amount = nextTotal;
      orderPatch.shipping_fee = nextSf;
    }
    const { error: updErr } = await supabase
      .from('orders')
      .update(orderPatch)
      .eq('id', order.id);
    if (updErr) throw updErr;
    summary.ordersAdjusted += 1;

    const totalCreditChange = round2(change.creditChange + move.directCreditDelta);
    const reasonOverride =
      move.directCreditDelta !== 0
        ? totalCreditChange > 0
          ? 'store_credit_payment_rejected'
          : 'store_credit_payment_restored'
        : undefined;
    const creditNote = await moveStoreCredit(
      supabase,
      order,
      totalCreditChange,
      move.paymentIds[0],
      actorName,
      reasonOverride,
    );
    const rejected = move.delta < 0;
    await supabase.from('order_logs').insert({
      order_id: order.id,
      status: rejected ? 'Payment rejected' : 'Payment restored',
      user_name: actorName,
      snapshot_data: {
        paymentIds: move.paymentIds,
        amount: Math.abs(move.delta),
        amountPaid: change.newPaid,
        balanceDue: change.newBalance,
        storeCredit: totalCreditChange || null,
      },
    });

    if (rejected && order.sales_person_name) {
      await supabase.from('notifications').insert({
        sales_person_name: order.sales_person_name,
        title: 'Payment rejected',
        message:
          `#${shortId(order.id)}: a ${peso(Math.abs(move.delta))} payment was rejected by the owners. ` +
          `The customer now owes ${peso(change.newBalance)}.${creditNote}`,
        link: `/dashboard/orders/${order.id}`,
        is_read: false,
      });
    }
  }
  return summary;
}

/** Adds or takes back store credit; returns a short note for the bell. */
async function moveStoreCredit(
  supabase: SupabaseClient,
  order: OrderRow,
  creditChange: number,
  paymentId: string,
  actorName: string,
  reasonOverride?: string,
): Promise<string> {
  if (!creditChange || !order.customer_id) return '';
  const { data: cust } = await supabase
    .from('customers')
    .select('store_credit')
    .eq('id', order.customer_id)
    .maybeSingle();
  const current = round2(Number((cust as { store_credit?: number | string } | null)?.store_credit || 0));
  const applied = creditChange > 0 ? round2(creditChange) : round2(-Math.min(current, -creditChange));
  const shortfall = round2(-creditChange - Math.min(current, -creditChange));
  const reason = reasonOverride || (creditChange > 0 ? 'payment_restored' : 'payment_rejected');
  if (Math.abs(applied) >= 0.005) {
    await adjustCustomerStoreCredit(supabase, {
      customerId: order.customer_id,
      delta: applied,
      reason,
      orderId: order.id,
      paymentId,
      createdByName: actorName,
    });
  }
  if (creditChange < 0 && shortfall > 0) {
    const msg =
      `#${shortId(order.id)}: the rejected payment had given ${peso(-creditChange)} store credit, ` +
      `but only ${peso(current)} was left to take back (${peso(shortfall)} already used).`;
    await notifyOwners(
      supabase,
      'Store credit already used',
      msg,
      undefined,
      '/dashboard/accounting/payments',
    );
    await createOwnerActionTask(supabase, {
      kind: 'owner_action',
      orderId: order.id,
      assignedByName: actorName,
      dedupeByOrderAndKind: true,
      message: `Store credit shortfall: ${msg}`,
    }).catch((err) => console.error('Failed to create store credit shortfall owner task:', err));
  }
  if (applied < 0) return ` ${peso(-applied)} store credit from it was taken back.`;
  if (applied > 0) return ` ${peso(applied)} store credit given back.`;
  return '';
}
