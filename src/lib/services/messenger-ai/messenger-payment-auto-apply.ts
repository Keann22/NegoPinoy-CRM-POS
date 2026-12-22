import type { SupabaseClient } from '@supabase/supabase-js';
import { paymentEffect, round2 } from '@/lib/services/payments/order-payment-rules';
import { assertNotDuplicatePayment } from '@/lib/services/payments/payment-precheck-service';
import { afterReferenceRead, checkReceiver } from '@/lib/services/payments/payment-reference-check';
import { shortOrderId } from '@/lib/shipping/ship-hold-rules';
import type { MessengerAiAction, PaymentProofPayload } from '@/types';
import { CopilotError } from './messenger-context-builder';
import { persistMessengerProofImage } from './messenger-proof-and-autoscan';

export interface PaymentAutoApplyGuardResult {
  allowed: boolean;
  reason: string | null;
  targetOrderId?: string;
  amount?: number;
}

export interface AutoApplyOpenOrder {
  id: string;
  status: string;
  balanceDue: number;
}

/**
 * Pure 5-guard evaluator for Phase 2 single-order payment auto-log.
 * Returns `allowed: true` ONLY when all 5 safety checks pass:
 * 1) Customer has exactly 1 unpaid active open order matching payload.orderId & single share (!ambiguousOrder).
 * 2) Real receipt screenshot attached (not text-only / placeholder).
 * 3) Official receiver account verified (Keneth / Danna GCash, Maya, BDO, BPI).
 * 4) Valid reference number (>= 6 alphanumeric chars).
 * 5) Amount > 0 and <= balanceDue (never creates phantom Store Credit).
 */
export function evaluatePaymentProofAutoApplyGuard(params: {
  action: Pick<MessengerAiAction, 'attachmentUrl' | 'ambiguousOrder'>;
  payload: PaymentProofPayload;
  openOrders: AutoApplyOpenOrder[];
}): PaymentAutoApplyGuardResult {
  const { action, payload, openOrders } = params;

  if (action.ambiguousOrder) {
    return { allowed: false, reason: 'ambiguous_order' };
  }

  const shares = (payload.shares || []).filter((s) => s.amount > 0 && Boolean(s.orderId));
  if (shares.length !== 1) {
    return { allowed: false, reason: shares.length > 1 ? 'multi_order_split' : 'missing_order_share' };
  }

  const unpaidOrders = openOrders.filter(
    (o) => !['Cancelled', 'Returned'].includes(o.status) && Number(o.balanceDue || 0) > 0.01
  );
  if (unpaidOrders.length !== 1) {
    return { allowed: false, reason: unpaidOrders.length === 0 ? 'no_unpaid_order' : 'multiple_unpaid_orders' };
  }

  const onlyOrder = unpaidOrders[0];
  const share = shares[0];
  if (share.orderId !== onlyOrder.id || (payload.orderId && payload.orderId !== onlyOrder.id)) {
    return { allowed: false, reason: 'order_mismatch' };
  }

  const att = (action.attachmentUrl || '').trim();
  if (!att || att === 'messenger-chat-no-photo') {
    return { allowed: false, reason: 'missing_receipt_photo' };
  }

  if (payload.receiverVerified !== true) {
    return { allowed: false, reason: 'receiver_not_verified' };
  }

  const refClean = (payload.referenceNumber || '').replace(/[^a-zA-Z0-9]/g, '');
  if (refClean.length < 6) {
    return { allowed: false, reason: 'invalid_reference_number' };
  }

  const amount = round2(share.amount);
  if (amount <= 0 || amount > Number(onlyOrder.balanceDue) + 0.01) {
    return { allowed: false, reason: amount <= 0 ? 'non_positive_amount' : 'exceeds_balance_due' };
  }

  return { allowed: true, reason: null, targetOrderId: onlyOrder.id, amount };
}

/**
 * Inserts a Pending AI-auto-logged payment ONLY if all 5 guards + live DB checks pass.
 * Returns `null` when any guard fails so the caller silently falls back to `stage_confirm`.
 */
export async function executeGuardedPaymentAutoApply(
  supabase: SupabaseClient,
  action: Pick<MessengerAiAction, 'psid' | 'attachmentUrl' | 'ambiguousOrder'>,
  payload: PaymentProofPayload,
  openOrders: AutoApplyOpenOrder[],
  caller: { id: string; name: string }
): Promise<{ appliedSummary: string; beforeSnapshot: Record<string, unknown> } | null> {
  const guard = evaluatePaymentProofAutoApplyGuard({ action, payload, openOrders });
  if (!guard.allowed || !guard.targetOrderId || !guard.amount) {
    return null;
  }

  const targetOrderId = guard.targetOrderId;
  const amount = guard.amount;
  const shares = [{ orderId: targetOrderId, amount }];

  try {
    await assertNotDuplicatePayment(supabase, payload, shares);
  } catch {
    return null;
  }

  const { data: ord, error: ordErr } = await supabase
    .from('orders')
    .select('id, customer_id, status, total_amount, amount_paid, balance_due, payment_method')
    .eq('id', targetOrderId)
    .single();
  if (ordErr || !ord) return null;

  const liveBalance = Number(ord.balance_due ?? Math.max(0, Number(ord.total_amount || 0) - Number(ord.amount_paid || 0)));
  if (['Cancelled', 'Returned'].includes(String(ord.status)) || liveBalance <= 0.01 || amount > liveBalance + 0.01) {
    return null;
  }

  const persistedUrl = action.attachmentUrl
    ? await persistMessengerProofImage(supabase, action.attachmentUrl, action.psid).catch(() => null)
    : null;
  if (!persistedUrl) return null;

  const effect = paymentEffect(ord, amount, payload.paymentMethod);
  const baseNote = (payload.note || '').trim();
  const autoNote = baseNote ? `${baseNote} [AI Auto-Logged]` : 'AI Auto-Logged (pending sales check)';

  const { data: payRow, error: payErr } = await supabase
    .from('payments')
    .insert({
      order_id: targetOrderId,
      amount,
      payment_date: new Date().toISOString(),
      payment_method: payload.paymentMethod,
      notes: autoNote,
      proof_url: persistedUrl,
      status: 'Pending',
      reference_number: payload.referenceNumber || null,
      ocr_amount: payload.totalAmount > 0 ? round2(payload.totalAmount) : amount,
    })
    .select('id')
    .single();
  if (payErr || !payRow?.id) return null;

  const paymentId = String(payRow.id);
  const { error: updErr } = await supabase
    .from('orders')
    .update({
      amount_paid: effect.newAmountPaid,
      balance_due: effect.newBalanceDue,
      status: effect.newStatus,
    })
    .eq('id', targetOrderId);
  if (updErr) throw updErr;

  await supabase.from('order_logs').insert({
    order_id: targetOrderId,
    status: 'Payment Logged',
    user_name: caller.name,
    snapshot_data: { amount, method: payload.paymentMethod, via: 'messenger_ai_auto_apply', paymentId },
  });

  if (payload.referenceNumber) {
    await afterReferenceRead(supabase, paymentId, payload.referenceNumber, payload.totalAmount || amount).catch(() => undefined);
  }
  if (payload.receiptText) {
    await checkReceiver(supabase, paymentId, payload.receiptText).catch(() => undefined);
  }

  return {
    appliedSummary: `AI auto-logged ₱${amount.toLocaleString('en-PH')} (${payload.paymentMethod}) on ${shortOrderId(targetOrderId)}`,
    beforeSnapshot: {
      paymentId,
      orderId: targetOrderId,
      prevAmountPaid: Number(ord.amount_paid || 0),
      prevBalanceDue: liveBalance,
      prevStatus: String(ord.status),
    },
  };
}

/**
 * Safely undoes an AI auto-logged payment without hard-deleting financial history.
 * Refuses if the payment has already been Verified against a bank/GCash statement.
 */
export async function undoAutoAppliedPaymentProof(
  supabase: SupabaseClient,
  action: MessengerAiAction,
  caller: { id: string; name: string }
): Promise<string> {
  const snap = action.beforeSnapshot || {};
  const paymentId = typeof snap.paymentId === 'string' && snap.paymentId ? snap.paymentId : null;
  if (!paymentId) {
    throw new CopilotError('Auto-logged payment ID not found.', 400);
  }

  const { data: pay, error: payErr } = await supabase
    .from('payments')
    .select('id, order_id, status, amount, notes')
    .eq('id', paymentId)
    .maybeSingle();
  if (payErr) throw payErr;
  if (!pay) throw new CopilotError('Payment record not found.', 404);

  if (String(pay.status) === 'Verified') {
    throw new CopilotError(
      'This payment is already Verified against a bank/GCash statement and cannot be auto-undone. Reject or move it from Payment Log instead.',
      409
    );
  }

  const orderId = String(pay.order_id || snap.orderId || '');
  const prevNotes = String(pay.notes || '').trim();
  const nextNotes = prevNotes ? `${prevNotes} | Undone AI auto-log by ${caller.name}` : `Undone AI auto-log by ${caller.name}`;

  const { error: rejErr } = await supabase
    .from('payments')
    .update({ status: 'Rejected', notes: nextNotes })
    .eq('id', paymentId);
  if (rejErr) throw rejErr;

  if (orderId) {
    const [{ data: ord }, { data: remainingPays }] = await Promise.all([
      supabase.from('orders').select('id, total_amount, status').eq('id', orderId).maybeSingle(),
      supabase.from('payments').select('amount, status').eq('order_id', orderId).neq('status', 'Rejected'),
    ]);

    if (ord) {
      const total = Number(ord.total_amount || 0);
      const remainingPaid = round2(
        (remainingPays ?? []).reduce((sum, row) => sum + Number(row.amount || 0), 0)
      );
      const newBalanceDue = round2(Math.max(0, total - remainingPaid));
      const prevAmountPaid = typeof snap.prevAmountPaid === 'number' ? snap.prevAmountPaid : null;
      const prevStatus = typeof snap.prevStatus === 'string' ? snap.prevStatus : null;

      const patch: Record<string, unknown> = {
        amount_paid: remainingPaid,
        balance_due: newBalanceDue,
      };
      if (prevStatus && prevAmountPaid !== null && Math.abs(remainingPaid - prevAmountPaid) <= 0.01) {
        patch.status = prevStatus;
      } else if (remainingPaid <= 0.01 && String(ord.status) === 'Processing') {
        patch.status = 'Pending Payment';
      }

      await supabase.from('orders').update(patch).eq('id', orderId);
    }

    await supabase.from('order_logs').insert({
      order_id: orderId,
      status: 'AI Payment Undone',
      user_name: caller.name,
      snapshot_data: { paymentId, amount: Number(pay.amount || 0) },
    });
  }

  return `Undone AI auto-logged ₱${Number(pay.amount || 0).toLocaleString('en-PH')} on ${shortOrderId(orderId)}`;
}
