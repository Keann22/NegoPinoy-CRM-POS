import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Owner says a flagged payment really was sent to us (owner, 2026-12-04).
 * Some proofs can't be read: a remittance that shows only "917*****54", a
 * cash-pickup slip with just a PIN (RIA), a cropped screenshot. The receiver check
 * then flags "No Receiver" / "Wrong Account" though the money is ours.
 *
 * This clears the receiver flag on the payment (and the rest of its transfer),
 * notes who checked it, and optionally verifies it right away. A later OCR re-run
 * keeps it accepted (checkReceiver looks for the note).
 * Only for Pending payments: a Rejected one goes back through Pending first, so
 * the money on the order is put back by the normal status change.
 */

export const RECEIVER_ACCEPTED_MARK = '[Receiver OK: checked by';

const RECEIVER_FLAG_NOTE_RE = /\s*\[Not sent to our (?:GCash|account)[^\]]*\]/g;

const phDate = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

export type AcceptReceiverResult =
  | { ok: true; ids: string[]; notes: Record<string, string | null>; verified: boolean }
  | { ok: false; error: string };

export async function acceptPaymentReceiver(
  supabase: SupabaseClient,
  paymentId: string,
  ownerName: string,
  verify: boolean,
): Promise<AcceptReceiverResult> {
  const { data: payment, error } = await supabase
    .from('payments')
    .select('id, transfer_id, status')
    .eq('id', paymentId)
    .single();
  if (error || !payment) return { ok: false, error: 'Payment not found.' };
  if (payment.status !== 'Pending') {
    return { ok: false, error: 'Only Pending payments can be accepted here. Set it back to Pending first.' };
  }

  let ids = [payment.id as string];
  if (payment.transfer_id) {
    const { data: group } = await supabase
      .from('payments')
      .select('id')
      .eq('transfer_id', payment.transfer_id)
      .eq('status', 'Pending');
    if (group && group.length > 0) ids = group.map((g: { id: string }) => g.id);
  }

  const { data: rows, error: readErr } = await supabase.from('payments').select('id, notes').in('id', ids);
  if (readErr) return { ok: false, error: readErr.message };

  const who = (ownerName || 'owner').split(' ')[0];
  const tag = `${RECEIVER_ACCEPTED_MARK} ${who}, ${phDate()}]`;
  const notes: Record<string, string | null> = {};
  for (const row of (rows || []) as { id: string; notes: string | null }[]) {
    const cleaned = (row.notes || '').replace(RECEIVER_FLAG_NOTE_RE, '').trim();
    const next = cleaned.includes(RECEIVER_ACCEPTED_MARK) ? cleaned : `${cleaned} ${tag}`.trim();
    const update: Record<string, unknown> = {
      notes: next,
      receiver_check_status: 'matched',
      receiver_matched_account: `Checked by ${who}`,
      receiver_detected_value: null,
    };
    if (verify) update.status = 'Verified';
    const { error: updErr } = await supabase.from('payments').update(update).eq('id', row.id);
    if (updErr) return { ok: false, error: updErr.message };
    notes[row.id] = next;
  }

  return { ok: true, ids, notes, verified: verify };
}
