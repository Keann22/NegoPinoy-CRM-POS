import type { SupabaseClient } from '@supabase/supabase-js';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { inspectPaymentReceiver, type ReceiverCheckStatus } from './official-accounts';
import { RECEIVER_ACCEPTED_MARK } from './payment-receiver-accept';

/**
 * Runs after OCR reads a screenshot's GCash reference (owner, 2026-11-04):
 * 1. A transfer paid several orders: copy the reference to every payment in it.
 * 2. More was recorded than the largest amount on the screenshot (e.g. the balance
 *    was typed instead of the ₱1,590 sent, #9BD7150 on 2026-11-05): mark it, tell owners.
 *    Only this direction: OCR takes the largest number, so a higher screenshot amount
 *    is often noise, but a lower one means the recorded money isn't on the screenshot.
 * 3. The reference is already on a payment outside this transfer (old screenshot
 *    reused, or a duplicate): mark the payment and tell the owners. It still saves.
 */

const MARK = '[GCash reference already used';
const AMOUNT_MARK = '[Screenshot says';

interface PaymentRow {
  id: string;
  order_id: string | null;
  transfer_id: string | null;
  transfer_amount?: number | string | null;
  amount: number | string;
  notes: string | null;
  payment_date: string | null;
  created_at?: string | null;
}

const shortId = (id: string | null) => (id || '').slice(0, 7).toUpperCase();
const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Philippine date (DB times are UTC). */
const phDate = (iso: string | null) =>
  iso ? new Date(new Date(iso).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10) : '?';

export async function afterReferenceRead(
  supabase: SupabaseClient,
  paymentId: string,
  referenceNumber: string | null,
  ocrAmount: number | null,
): Promise<void> {
  const { data: payment } = await supabase
    .from('payments')
    .select('id, order_id, transfer_id, transfer_amount, amount, notes, payment_date, created_at')
    .eq('id', paymentId)
    .single();
  if (!payment) return;
  const p = payment as PaymentRow;

  // 1. Same reference on every payment of this transfer.
  let groupIds = [p.id];
  if (p.transfer_id) {
    const updates: Record<string, unknown> = {};
    if (referenceNumber) updates.reference_number = referenceNumber;
    if (ocrAmount !== null) updates.ocr_amount = ocrAmount;
    if (Object.keys(updates).length) {
      await supabase.from('payments').update(updates).eq('transfer_id', p.transfer_id).neq('id', p.id);
    }
    const { data: group } = await supabase.from('payments').select('id').eq('transfer_id', p.transfer_id);
    groupIds = (group || []).map((g: { id: string }) => g.id);
  }

  // 2. Recorded more than the screenshot shows?
  const recorded = Number(p.transfer_id ? p.transfer_amount ?? p.amount : p.amount);
  if (ocrAmount !== null && ocrAmount > 0 && ocrAmount < recorded - 1) {
    const flagged = await markPayments(
      supabase, groupIds, AMOUNT_MARK, `${AMOUNT_MARK} ${peso(ocrAmount)}, recorded ${peso(recorded)}]`,
    );
    if (flagged) {
      await notifyOwners(
        supabase,
        'Payment higher than its screenshot',
        `#${shortId(p.order_id)}: recorded ${peso(recorded)}, but the screenshot shows ${peso(ocrAmount)}. ` +
          'Check the proof and fix the payment if it was typed wrong.',
      );
    }
  }

  // 3. Already used outside this transfer?
  const digits = referenceNumber?.match(/\d{8,}/)?.[0];
  if (!digits) return;
  const { data: matches } = await supabase
    .from('payments')
    .select('id, order_id, transfer_id, transfer_amount, amount, notes, payment_date, created_at, ocr_amount')
    .ilike('reference_number', `%${digits}%`)
    .limit(20);
  const earlier = ((matches || []) as PaymentRow[]).filter(
    (m) => !groupIds.includes(m.id) && !(p.transfer_id && m.transfer_id === p.transfer_id),
  );
  if (earlier.length === 0) return;
  if (await isSplitOfOneTransfer(supabase, p, recorded, earlier, ocrAmount)) return;

  const where = earlier
    .slice(0, 3)
    .map((m) => `#${shortId(m.order_id)} (${peso(Number(m.amount))}, ${phDate(m.payment_date)})`)
    .join(', ');
  const mark = `${MARK} on ${where}]`;

  await markPayments(supabase, groupIds, MARK, mark);
  await notifyOwners(
    supabase,
    'GCash reference used twice',
    `Payment on #${shortId(p.order_id)} (${peso(Number(p.amount))}) has GCash ref ${digits}, already used on ${where}. ` +
      'Check if it is an old screenshot or a duplicate.',
  );
}

const RECEIVER_MARK = '[Not sent to our account';
const LEGACY_RECEIVER_MARK = '[Not sent to our GCash';
/** "[Logged as Cash, but proof …]" or "[Logged as COD Payed, but proof …]". */
const cashMismatchMark = (method: string) => `[Logged as ${method}, but proof`;
const IN_PERSON_METHODS = new Set(['Cash', 'COD Payed']);
const SKIP_RECEIVER_METHODS = new Set(['SPX COD Remittance', 'Store Credit', 'Shopee Platform Payouts']);

const STALE_RECEIVER_NOTE_RE =
  /\s*\[(?:Not sent to our (?:GCash|account)[^\]]*|Logged as (?:Cash|COD Payed), but proof[^\]]*)\]/g;

/**
 * Inspects OCR/chat text against all accepted official accounts:
 * GCash (0917 186 9554 / 0923 290 2128), Maya (0923 290 2128), BPI (3905842246), BDO (012900000463).
 */
export function readReceiver(
  text: string,
  paymentMethod?: string | null,
): { ours: boolean; others: string[]; matchedAccount?: string | null; status?: ReceiverCheckStatus } {
  const res = inspectPaymentReceiver(text, paymentMethod);
  return {
    ours: res.status === 'matched',
    others: res.others,
    matchedAccount: res.matchedAccount,
    status: res.status,
  };
}

export async function checkReceiver(
  supabase: SupabaseClient,
  paymentId: string,
  text: string,
): Promise<{ status: ReceiverCheckStatus; matchedAccount: string | null }> {
  const { data: payment } = await supabase
    .from('payments')
    .select('id, order_id, transfer_id, amount, payment_method, notes')
    .eq('id', paymentId)
    .single();
  if (!payment) return { status: 'not_applicable', matchedAccount: null };

  const method = String(payment.payment_method || '');
  if (SKIP_RECEIVER_METHODS.has(method)) {
    return { status: 'not_applicable', matchedAccount: null };
  }

  let groupIds = [payment.id as string];
  if (payment.transfer_id) {
    const { data: group } = await supabase
      .from('payments')
      .select('id')
      .eq('transfer_id', payment.transfer_id);
    if (group && group.length > 0) {
      groupIds = group.map((g: { id: string }) => g.id);
    }
  }

  const res = inspectPaymentReceiver(text, method);

  // Cash or COD Payed: money handed over, so no receiver to check. A digital receipt
  // means the method is wrong (it should be GCash / Bank Transfer and go through the statement).
  if (IN_PERSON_METHODS.has(method)) {
    if (!res.looksLikeDigitalReceipt) {
      await supabase
        .from('payments')
        .update({ receiver_check_status: 'not_applicable', receiver_matched_account: null, receiver_detected_value: null })
        .in('id', groupIds);
      return { status: 'not_applicable', matchedAccount: null };
    }
    const extra =
      res.status === 'matched' && res.matchedAccount
        ? ` (${res.matchedAccount})`
        : res.others.length > 0
          ? ` (shows ${res.others.slice(0, 2).join(', ')})`
          : '';
    const mark = cashMismatchMark(method);
    const note = `${mark} looks like a digital transfer${extra}]`;
    await supabase
      .from('payments')
      .update({
        receiver_check_status: 'cash_mismatch',
        receiver_matched_account: res.matchedAccount,
        receiver_detected_value: res.others.length > 0 ? res.others.slice(0, 2).join(', ') : null,
      })
      .in('id', groupIds);
    const flagged = await markPayments(supabase, groupIds, mark, note);
    if (flagged) {
      const order = `#${shortId(payment.order_id)} (${peso(Number(payment.amount))})`;
      await notifyOwners(
        supabase,
        `${method} payment has digital receipt`,
        `Payment on ${order} was logged as ${method}, but the uploaded proof looks like a digital transfer${extra}. Check the payment method.`,
      );
    }
    return { status: 'cash_mismatch', matchedAccount: res.matchedAccount };
  }

  // An owner already looked at the proof and said it was sent to us: don't flag it again.
  if ((payment.notes || '').includes(RECEIVER_ACCEPTED_MARK)) {
    return { status: 'matched', matchedAccount: null };
  }

  if (res.status === 'matched') {
    const { data: rows } = await supabase.from('payments').select('id, notes').in('id', groupIds);
    for (const row of (rows || []) as { id: string; notes: string | null }[]) {
      const cleanedNotes = (row.notes || '').replace(STALE_RECEIVER_NOTE_RE, '').trim();
      await supabase
        .from('payments')
        .update({
          receiver_check_status: 'matched',
          receiver_matched_account: res.matchedAccount,
          receiver_detected_value: null,
          notes: cleanedNotes || null,
        })
        .eq('id', row.id);
    }
    return { status: 'matched', matchedAccount: res.matchedAccount };
  }

  const order = `#${shortId(payment.order_id)} (${peso(Number(payment.amount))})`;

  if (res.status === 'receiver_not_shown' || res.others.length === 0) {
    await supabase
      .from('payments')
      .update({
        receiver_check_status: 'receiver_not_shown',
        receiver_matched_account: null,
        receiver_detected_value: null,
      })
      .in('id', groupIds);
    const alreadyTagged = (payment.notes || '').includes(LEGACY_RECEIVER_MARK) || (payment.notes || '').includes(RECEIVER_MARK);
    const flagged = alreadyTagged
      ? false
      : await markPayments(supabase, groupIds, RECEIVER_MARK, `${RECEIVER_MARK}? No receiver number on the screenshot]`);
    if (flagged) {
      await notifyOwners(
        supabase,
        'Payment receiver not shown',
        `Payment on ${order}: screenshot doesn't show our GCash (0917 186 9554 / 0923 290 2128), Maya (0923 290 2128), BPI (3905842246), or BDO (012900000463). Check the proof.`,
      );
    }
    return { status: 'receiver_not_shown', matchedAccount: null };
  }

  const shown = res.others.slice(0, 2).join(', ');
  await supabase
    .from('payments')
    .update({
      receiver_check_status: 'wrong_account',
      receiver_matched_account: null,
      receiver_detected_value: shown,
    })
    .in('id', groupIds);
  const flagged = await markPayments(supabase, groupIds, RECEIVER_MARK, `${RECEIVER_MARK}: screenshot shows ${shown}]`);
  if (flagged) {
    await notifyOwners(
      supabase,
      'Payment not sent to our account',
      `Payment on ${order}: screenshot shows ${shown}, not our GCash, Maya, BPI, or BDO account. Check the proof before counting this payment.`,
    );
  }
  return { status: 'wrong_account', matchedAccount: null };
}

const SPLIT_WINDOW_MS = 3 * 24 * 3600 * 1000;
const DOUBLE_SAVE_WINDOW_MS = 5 * 60 * 1000;

/**
 * One GCash split by hand over the same customer's orders, without the "also paid
 * other orders" tick (e.g. a downpayment typed while creating a new order). Not a
 * reuse when: same customer, no cancelled order, within 3 days, and all payments
 * with this reference add up to no more than the screenshot. Found 2026-11-09:
 * ₱1,262 on #C3C41DD + ₱738 downpayment on new #F89542F = the ₱2,000 sent.
 * Never treats two payments with the exact same amount logged within 5 minutes
 * as a split — that's almost always a double-submit.
 */
async function isSplitOfOneTransfer(
  supabase: SupabaseClient,
  p: PaymentRow,
  recorded: number,
  earlier: (PaymentRow & { ocr_amount?: number | string | null })[],
  ocrAmount: number | null,
): Promise<boolean> {
  const pCreated = new Date(p.created_at || p.payment_date || 0).getTime();
  const looksLikeDoubleSave = earlier.some((m) => {
    if (Math.abs(Number(m.amount) - recorded) > 0.01) return false;
    const mCreated = new Date(m.created_at || m.payment_date || 0).getTime();
    return Math.abs(pCreated - mCreated) <= DOUBLE_SAVE_WINDOW_MS;
  });
  if (looksLikeDoubleSave) return false;

  const screenshot = Math.max(ocrAmount ?? 0, ...earlier.map((m) => Number(m.ocr_amount) || 0));
  if (screenshot <= 0 || !p.order_id || earlier.some((m) => !m.order_id)) return false;

  const when = new Date(p.payment_date || Date.now()).getTime();
  if (earlier.some((m) => Math.abs(new Date(m.payment_date || 0).getTime() - when) > SPLIT_WINDOW_MS)) return false;

  // Count a several-orders transfer once (its transfer_amount), other payments by amount.
  let total = recorded;
  const seenTransfers = new Set(p.transfer_id ? [p.transfer_id] : []);
  for (const m of earlier) {
    if (m.transfer_id) {
      if (seenTransfers.has(m.transfer_id)) continue;
      seenTransfers.add(m.transfer_id);
      total += Number(m.transfer_amount ?? m.amount);
    } else {
      total += Number(m.amount);
    }
  }
  if (total > screenshot + 1) return false;

  const orderIds = Array.from(new Set([p.order_id, ...earlier.map((m) => m.order_id as string)]));
  const { data: orders } = await supabase.from('orders').select('id, customer_id, status').in('id', orderIds);
  const rows = (orders || []) as { id: string; customer_id: string | null; status: string | null }[];
  if (rows.length !== orderIds.length) return false;
  const customer = rows[0].customer_id;
  return rows.every(
    (o) => o.customer_id && o.customer_id === customer && !/cancel|void/i.test(o.status || ''),
  );
}

/** Adds a note to each payment that doesn't have it yet; false if all already had it. */
async function markPayments(supabase: SupabaseClient, ids: string[], marker: string, note: string): Promise<boolean> {
  const { data } = await supabase.from('payments').select('id, notes').in('id', ids);
  let changed = false;
  for (const row of (data || []) as { id: string; notes: string | null }[]) {
    if ((row.notes || '').includes(marker)) continue;
    await supabase.from('payments').update({ notes: `${(row.notes || '').trim()} ${note}`.trim() }).eq('id', row.id);
    changed = true;
  }
  return changed;
}

/** Bell notification for everyone whose role is owner/admin in app_metadata. */
async function notifyOwners(supabase: SupabaseClient, title: string, message: string) {
  const { data, error } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  if (error || !data?.users) return;
  const names = Array.from(new Set(
    data.users
      .filter((u) => {
        const roles = staffRolesOf(u);
        return roles.includes('owner') || roles.includes('admin');
      })
      .map((u) => `${u.user_metadata?.first_name || ''} ${u.user_metadata?.last_name || ''}`.trim())
      .filter(Boolean),
  ));
  if (names.length === 0) return;
  await supabase.from('notifications').insert(names.map((name) => ({
    sales_person_name: name,
    title,
    message: message.length > 240 ? `${message.slice(0, 237)}...` : message,
    link: '/dashboard/accounting/payments',
    is_read: false,
  })));
}
