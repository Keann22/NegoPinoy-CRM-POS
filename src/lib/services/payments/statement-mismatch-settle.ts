import type { SupabaseClient } from '@supabase/supabase-js';
import {
  cleanNumericRef,
  extractAllPaymentRefs,
  isHardFlaggedForStatement,
  isOwnPhoneNumberRef,
} from './payment-ref-utils';
import type { ReceiverCheckStatus } from './official-accounts';
import { paymentEffect, round2 } from './order-payment-rules';
import { adjustCustomerStoreCredit } from './store-credit-service';
import { planMismatchSettlement } from './statement-match-guard';
import type {
  SettleStatementMismatchInput,
  SettleStatementMismatchResult,
} from '@/types/payment-log.types';

/**
 * Settles a "Ref found on statement, amount differs" card (rules: planMismatchSettlement).
 * The logged total is worked out here from the database, the same way the statement upload
 * groups payments (same reference, not rejected, order not cancelled), so a payment logged
 * since the upload counts.
 */

export class MismatchSettleError extends Error {}

interface PayRow {
  id: string;
  order_id: string | null;
  amount: number | string | null;
  status: string;
  notes: string | null;
  reference_number: string | null;
  payment_method: string | null;
  transfer_id: string | null;
  transfer_amount: number | string | null;
  receiver_check_status: ReceiverCheckStatus | null;
}

const PAY_COLS =
  'id, order_id, amount, status, notes, reference_number, payment_method, transfer_id, transfer_amount, receiver_check_status';
const peso = (n: number) =>
  `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const appendTag = (notes: string | null, tag: string) => `${(notes || '').trim()} ${tag}`.trim();

async function cancelledOrderIds(supabase: SupabaseClient, orderIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const unique = Array.from(new Set(orderIds));
  for (let i = 0; i < unique.length; i += 200) {
    const { data, error } = await supabase
      .from('orders')
      .select('id, status')
      .in('id', unique.slice(i, i + 200));
    if (error) throw error;
    for (const o of (data || []) as { id: string; status: string }[]) if (o.status === 'Cancelled') out.add(o.id);
  }
  return out;
}

/** The payments on the card plus every other live payment carrying the same reference or transfer_id. */
export async function loadMismatchGroup(
  supabase: SupabaseClient,
  ids: string[],
  statementRef?: string | null,
) {
  const { data, error } = await supabase.from('payments').select(PAY_COLS).in('id', ids);
  if (error) throw error;
  const own = (data || []) as PayRow[];
  const ownIdSet = new Set(own.map((p) => p.id));
  const refsSet = new Set<string>();
  for (const p of own) {
    for (const r of extractAllPaymentRefs(p)) {
      if (/^\d+$/.test(r)) refsSet.add(r);
    }
  }
  const cleanStmtRef = cleanNumericRef(statementRef);
  if (cleanStmtRef && /^\d+$/.test(cleanStmtRef)) refsSet.add(cleanStmtRef);
  const refs = Array.from(refsSet);

  const byId = new Map(own.map((p) => [p.id, p]));
  if (refs.length > 0) {
    const filter = refs.flatMap((r) => [`reference_number.ilike.*${r}*`, `notes.ilike.*${r}*`]).join(',');
    const { data: more, error: moreErr } = await supabase
      .from('payments')
      .select(PAY_COLS)
      .neq('status', 'Rejected')
      .or(filter);
    if (moreErr) throw moreErr;
    for (const p of (more || []) as PayRow[]) {
      if (!ownIdSet.has(p.id) && isHardFlaggedForStatement(p)) continue;
      const pRefs = extractAllPaymentRefs(p);
      if (pRefs.some((r) => refs.includes(r))) byId.set(p.id, p);
    }
  }

  const transferIds = Array.from(
    new Set(own.map((p) => p.transfer_id).filter((t): t is string => Boolean(t))),
  );
  if (transferIds.length > 0) {
    const { data: legs, error: legErr } = await supabase
      .from('payments')
      .select(PAY_COLS)
      .in('transfer_id', transferIds)
      .neq('status', 'Rejected');
    if (legErr) throw legErr;
    for (const p of (legs || []) as PayRow[]) {
      if (!ownIdSet.has(p.id) && isHardFlaggedForStatement(p)) continue;
      byId.set(p.id, p);
    }
  }

  const all = Array.from(byId.values()).filter((p) => p.status !== 'Rejected');
  const cancelled = await cancelledOrderIds(
    supabase,
    all.map((p) => p.order_id).filter((o): o is string => Boolean(o)),
  );
  const live = all.filter((p) => !p.order_id || !cancelled.has(p.order_id));
  const pending = own.filter((p) => p.status === 'Pending' && (!p.order_id || !cancelled.has(p.order_id)));
  const recordedSum = round2(live.reduce((s, p) => s + Number(p.amount || 0), 0));
  return { pending, recordedSum };
}

/** Adds the missing money to one payment and runs it through the order like Log Payment. */
async function addDifference(
  supabase: SupabaseClient,
  pay: PayRow,
  diff: number,
  tag: string,
  actorName: string,
): Promise<{ storeCredit: number }> {
  if (!pay.order_id) throw new MismatchSettleError('That payment has no order.');
  const { data: order, error: oErr } = await supabase
    .from('orders')
    .select('id, customer_id, amount_paid, total_amount, shipping_fee, status, payment_method')
    .eq('id', pay.order_id)
    .single();
  if (oErr || !order) throw oErr || new MismatchSettleError('Order not found.');
  if (order.status === 'Cancelled') throw new MismatchSettleError('That order is cancelled.');

  const oldAmount = round2(Number(pay.amount || 0));
  const newAmount = round2(oldAmount + diff);
  // Only if the amount is still what we read: two owners can't add it twice.
  const { data: updated, error: pErr } = await supabase
    .from('payments')
    .update({ amount: newAmount, notes: appendTag(pay.notes, tag) })
    .eq('id', pay.id)
    .eq('amount', oldAmount)
    .eq('status', 'Pending')
    .select('id');
  if (pErr) throw pErr;
  if (!updated || updated.length === 0) {
    throw new MismatchSettleError('That payment changed since the statement was read. Upload the statement again.');
  }

  if (pay.transfer_id) {
    const { data: legs, error: lErr } = await supabase
      .from('payments')
      .select('id, transfer_amount')
      .eq('transfer_id', pay.transfer_id);
    if (lErr) throw lErr;
    for (const leg of (legs || []) as { id: string; transfer_amount: number | string | null }[]) {
      if (leg.transfer_amount == null) continue;
      await supabase
        .from('payments')
        .update({ transfer_amount: round2(Number(leg.transfer_amount) + diff) })
        .eq('id', leg.id);
    }
  }

  const effect = paymentEffect(order, diff, String(pay.payment_method || 'GCash'));
  const { error: uErr } = await supabase
    .from('orders')
    .update({ amount_paid: effect.newAmountPaid, balance_due: effect.newBalanceDue, status: effect.newStatus })
    .eq('id', order.id);
  if (uErr) throw uErr;

  if (effect.overpayment > 0.009 && order.customer_id) {
    await adjustCustomerStoreCredit(supabase, {
      customerId: order.customer_id,
      delta: effect.overpayment,
      reason: 'overpayment',
      orderId: order.id,
      paymentId: pay.id,
      createdByName: actorName,
    });
  }

  await supabase.from('order_logs').insert({
    order_id: order.id,
    status: 'Payment Corrected',
    user_name: actorName,
    snapshot_data: {
      paymentId: pay.id,
      oldAmount,
      newAmount,
      storeCreditAdded: round2(effect.overpayment),
      via: 'statement_mismatch',
    },
  });
  return { storeCredit: round2(effect.overpayment) };
}

export async function settleStatementMismatch(
  supabase: SupabaseClient,
  input: SettleStatementMismatchInput,
  actorName: string,
): Promise<SettleStatementMismatchResult> {
  const ids = Array.from(new Set(input.paymentIds || [])).filter(Boolean);
  if (ids.length === 0) throw new MismatchSettleError('No payments selected.');

  const { pending, recordedSum } = await loadMismatchGroup(supabase, ids, input.statementRef);
  const plan = planMismatchSettlement({
    statementAmount: Number(input.statementAmount),
    recordedSum,
    resolution: input.resolution,
    reason: input.reason,
    addToPaymentId: input.addToPaymentId,
    pendingPaymentIds: pending.map((p) => p.id),
  });
  if (!plan.ok) throw new MismatchSettleError(plan.error);

  const stmtAmount = round2(Number(input.statementAmount));
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const descSnippet = input.statementDesc ? `: ${input.statementDesc.slice(0, 60).trim()}` : '';
  const verifiedTag = `[Verified via GCash statement (${input.statementDate || today}, Ref ${input.statementRef}${descSnippet})]`;

  let addedTo: SettleStatementMismatchResult['addedTo'] = null;
  const extraTag = new Map<string, string>();

  if (plan.action === 'add_difference') {
    const pay = pending.find((p) => p.id === input.addToPaymentId)!;
    const tag = `[Statement ${peso(stmtAmount)} vs logged ${peso(recordedSum)}: ${peso(plan.diff)} added by ${actorName}, ${today}]`;
    const { storeCredit } = await addDifference(supabase, pay, plan.diff, tag, actorName);
    pay.notes = appendTag(pay.notes, tag);
    addedTo = { paymentId: pay.id, orderId: pay.order_id, amount: plan.diff, storeCredit };
  } else if (plan.action === 'verify_with_reason') {
    const sign = plan.diff > 0 ? 'more came in' : 'less came in';
    const tag = `[Verified with statement difference: statement ${peso(stmtAmount)} vs logged ${peso(recordedSum)} (${peso(Math.abs(plan.diff))} ${sign}). Reason: ${(input.reason || '').trim()} (${actorName}, ${today})]`;
    for (const p of pending) extraTag.set(p.id, tag);
  }

  const verifiedIds: string[] = [];
  const loggedOrders = new Set<string>();
  for (const p of pending) {
    let notes = p.notes || '';
    const extra = extraTag.get(p.id);
    if (extra) notes = appendTag(notes, extra);
    if (!notes.includes('[Verified via GCash statement')) notes = appendTag(notes, verifiedTag);
    const updatePayload: Record<string, unknown> = { status: 'Verified', notes };
    if (
      (!p.reference_number || !p.reference_number.trim()) &&
      input.statementRef &&
      !isOwnPhoneNumberRef(input.statementRef)
    ) {
      updatePayload.reference_number = input.statementRef;
    }
    const { data, error } = await supabase
      .from('payments')
      .update(updatePayload)
      .eq('id', p.id)
      .eq('status', 'Pending')
      .select('id');
    if (error) throw error;
    if (data && data.length > 0) verifiedIds.push(p.id);

    if (extra && p.order_id && !loggedOrders.has(p.order_id)) {
      loggedOrders.add(p.order_id);
      await supabase.from('order_logs').insert({
        order_id: p.order_id,
        status: 'Payment Verified (amount differs)',
        user_name: actorName,
        snapshot_data: { statementAmount: stmtAmount, recordedSum, diff: plan.diff, reason: (input.reason || '').trim() },
      });
    }
  }

  return { verifiedIds, diff: plan.diff, addedTo };
}
