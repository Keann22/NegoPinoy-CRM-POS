import type { SupabaseClient } from '@supabase/supabase-js';
import { CASH_MISMATCH_NOTE_RE } from './payment-ref-utils';

/**
 * Owner fix on Payments Log (2026-12-04): a GCash / InstaPay / bank screenshot logged as Cash
 * or COD Payed gets its real method. Only digital methods: that is the mistake we see
 * (10 such payments on 2026-12-04, none the other way).
 */
export const FIXABLE_METHODS = ['GCash', 'Maya', 'Bank Transfer', 'Other'] as const;

const CASH_MISMATCH_NOTE_STRIP_RE = /\s*\[Logged as (?:Cash|COD Payed), but proof[^\]]*\]/g;

interface PaymentRow {
  id: string;
  order_id: string | null;
  payment_method: string;
  notes: string | null;
  cashier_status: string | null;
}

export type ChangeMethodResult =
  | { ok: true; method: string; notes: string | null }
  | { ok: false; error: string };

export async function changePaymentMethod(
  supabase: SupabaseClient,
  paymentId: string,
  method: string,
  actorName: string,
): Promise<ChangeMethodResult> {
  const { data, error } = await supabase
    .from('payments')
    .select('id, order_id, payment_method, notes, cashier_status')
    .eq('id', paymentId)
    .maybeSingle();
  if (error) throw error;
  const p = data as PaymentRow | null;
  if (!p) return { ok: false, error: 'Payment not found.' };
  if (p.payment_method === method) return { ok: true, method, notes: p.notes };

  // The cashier already counted it as cash in the Office Cash Box: the box would be short.
  if (p.cashier_status === 'held_by_cashier' || p.cashier_status === 'remitted') {
    return {
      ok: false,
      error: 'The cashier already confirmed this as cash in the Office Cash Box. Fix it there first.',
    };
  }

  const notes = CASH_MISMATCH_NOTE_RE.test(p.notes || '')
    ? (p.notes || '').replace(CASH_MISMATCH_NOTE_STRIP_RE, '').trim() || null
    : p.notes;

  const { error: updErr } = await supabase
    .from('payments')
    .update({
      payment_method: method,
      notes,
      // Checked again for the new method when OCR re-runs (the Payments Log does that next).
      receiver_check_status: null,
      receiver_matched_account: null,
      receiver_detected_value: null,
      // Off the cashier's "cash to receive" list: no cash is coming.
      ...(p.cashier_status === 'pending_cashier' || p.cashier_status === 'disputed'
        ? { cashier_status: null }
        : {}),
    })
    .eq('id', paymentId);
  if (updErr) throw updErr;

  if (p.order_id) {
    await supabase.from('order_logs').insert({
      order_id: p.order_id,
      status: 'Payment method changed',
      user_name: actorName,
      snapshot_data: { paymentId, from: p.payment_method, to: method },
    });
  }

  return { ok: true, method, notes };
}
