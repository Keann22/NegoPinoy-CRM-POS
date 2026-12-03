import type { SupabaseClient } from '@supabase/supabase-js';
import { shortOrderId } from '@/lib/shipping/ship-hold-rules';
import type {
  CopilotActionPayload,
  MessengerAiAction,
  MessengerAiErrorCategory,
  OrderEditItemsPayload,
  PaymentProofPayload,
  ShipHoldPayload,
} from '@/types';
import { toAction } from './messenger-copilot-queries';
import { fetchAllPendingActionRows } from './messenger-card-helpers';
import { computePayloadDiff, recordReviewLearning } from './messenger-learning-service';

export interface SalesGradeResult {
  checked: number;
  matchedCorrect: number;
  matchedEdited: number;
  skipped: number;
}

interface GradeOutcome {
  verdict: 'correct' | 'edited';
  finalPayload: CopilotActionPayload;
  errorCategory: MessengerAiErrorCategory | null;
  appliedSummary: string;
  staffNote: string | null;
}

const IGNORED_PAYMENT_METHODS = new Set(['SPX COD Remittance', 'COD Payed', 'Store Credit']);
type PayRow = { id: string; order_id: string; amount: number; transfer_id: string | null; reference_number: string | null; payment_method?: string | null; notes?: string | null };

function isCourierOrAutoSyncedPayment(r: { payment_method?: string | null; notes?: string | null }): boolean {
  return IGNORED_PAYMENT_METHODS.has(String(r.payment_method || '')) || /auto-synced|spx remittance/i.test(String(r.notes || ''));
}

function refMatches(rowRef: string | null | undefined, targetDigits: string): boolean {
  const d = String(rowRef || '').replace(/\D/g, '');
  if (d.length < 8 || targetDigits.length < 8) return false;
  if (d.endsWith(targetDigits.slice(-9)) || targetDigits.endsWith(d.slice(-9))) return true;
  return targetDigits.length >= 13 && d.startsWith(targetDigits.slice(0, 11));
}

async function gradePaymentProof(
  supabase: SupabaseClient,
  action: MessengerAiAction,
  payload: PaymentProofPayload,
  sinceIso: string
): Promise<GradeOutcome | null> {
  const refDigits = String(payload.referenceNumber || '').replace(/\D/g, '');
  let payRows: PayRow[] = [];

  if (refDigits.length >= 8) {
    const tail = refDigits.slice(-9);
    const orFilter = refDigits.length >= 13
      ? `reference_number.ilike.%${tail}%,reference_number.ilike.${refDigits.slice(0, 11)}%`
      : `reference_number.ilike.%${tail}%`;
    const { data } = await supabase.from('payments').select('id, order_id, amount, transfer_id, reference_number').or(orFilter).limit(10);
    payRows = (data ?? []) as PayRow[];
  }

  if (payRows.length === 0 && action.orderId) {
    const { data } = await supabase
      .from('payments')
      .select('id, order_id, amount, transfer_id, reference_number, payment_method, notes')
      .eq('order_id', action.orderId)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(10);
    payRows = ((data ?? []) as PayRow[]).filter((r) => {
      if (isCourierOrAutoSyncedPayment(r)) return false;
      const rowDigits = String(r.reference_number || '').replace(/\D/g, '');
      return !(refDigits.length >= 8 && rowDigits.length >= 8 && !refMatches(rowDigits, refDigits));
    });
  }

  if (payRows.length === 0) return null;

  const first = payRows[0];
  let groupRows = [first];
  if (first.transfer_id) {
    const { data: xfer } = await supabase
      .from('payments')
      .select('id, order_id, amount, transfer_id, reference_number')
      .eq('transfer_id', first.transfer_id);
    if (xfer && xfer.length > 0) groupRows = xfer as typeof payRows;
  }

  const actualTotal = groupRows.reduce((s, r) => s + Number(r.amount || 0), 0);
  const actualOrderId = String(first.order_id);
  const orderMatches = Boolean(payload.orderId && groupRows.some((r) => String(r.order_id) === payload.orderId));
  const amountMatches = Math.abs(actualTotal - Number(payload.totalAmount || 0)) <= 1;

  if (orderMatches && amountMatches) {
    return {
      verdict: 'correct',
      finalPayload: payload,
      errorCategory: null,
      appliedSummary: `Auto-graded: matched Sales payment ₱${actualTotal.toLocaleString('en-PH')} on ${shortOrderId(actualOrderId)}`,
      staffNote: null,
    };
  }

  const finalPayload: PaymentProofPayload = {
    ...payload,
    orderId: actualOrderId,
    totalAmount: actualTotal,
    shares: groupRows.map((r) => ({ orderId: String(r.order_id), amount: Number(r.amount || 0) })),
  };
  return {
    verdict: 'edited',
    finalPayload,
    errorCategory: !orderMatches ? 'wrong_order' : 'wrong_amount',
    appliedSummary: `Auto-graded: Sales logged ₱${actualTotal.toLocaleString('en-PH')} on ${shortOrderId(actualOrderId)}`,
    staffNote: `Sales logged ₱${actualTotal.toLocaleString('en-PH')} on ${shortOrderId(actualOrderId)} (AI proposed ₱${payload.totalAmount.toLocaleString('en-PH')}${payload.orderId ? ` on ${shortOrderId(payload.orderId)}` : ''}).`,
  };
}

async function gradeOrderEditItems(
  supabase: SupabaseClient,
  action: MessengerAiAction,
  payload: OrderEditItemsPayload,
  sinceIso: string
): Promise<GradeOutcome | null> {
  if (payload.items.length === 0) return null;

  // Case A: new order created by Sales for this customer after the chat
  if (payload.createNewOrder || !action.orderId) {
    if (!action.customerId) return null;
    const { data: newOrders } = await supabase
      .from('orders')
      .select('id, created_at, order_items(product_id, product_name, quantity)')
      .eq('customer_id', action.customerId)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(1);
    const ord = newOrders?.[0] as {
      id: string;
      order_items?: Array<{ product_id: string; product_name: string; quantity: number }>;
    } | undefined;
    if (!ord) return null;

    const actualItems = ord.order_items ?? [];
    const actualById = new Map(actualItems.map((i) => [String(i.product_id), Number(i.quantity || 0)]));
    const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const actualByName = new Map(actualItems.map((i) => [normName(String(i.product_name)), Number(i.quantity || 0)]));
    const wanted = payload.items.filter((i) => i.op !== 'remove' && (i.productId || i.productName));
    if (wanted.length === 0) return null;

    const allMatch =
      actualItems.length === wanted.length &&
      wanted.every((i) => {
        const qty = Number(i.quantity || 0);
        if (i.productId && actualById.get(String(i.productId)) === qty) return true;
        return Boolean(i.productName && actualByName.get(normName(i.productName)) === qty);
      });
    if (allMatch) {
      return {
        verdict: 'correct',
        finalPayload: payload,
        errorCategory: null,
        appliedSummary: `Auto-graded: matched new order ${shortOrderId(ord.id)} created by Sales`,
        staffNote: null,
      };
    }

    const anyProductMatches = wanted.some(
      (i) =>
        (i.productId && actualById.has(String(i.productId))) ||
        (i.productName && actualByName.has(normName(i.productName)))
    );
    const finalPayload: OrderEditItemsPayload = {
      ...payload,
      orderId: ord.id,
      items: actualItems.map((i) => ({
        op: 'add',
        productId: String(i.product_id),
        productName: String(i.product_name),
        quantity: Number(i.quantity || 1),
      })),
    };
    return {
      verdict: 'edited',
      finalPayload,
      errorCategory: anyProductMatches ? 'other' : 'wrong_variant',
      appliedSummary: `Auto-graded: Sales created ${shortOrderId(ord.id)} with ${actualItems.map((i) => `${i.quantity}x ${i.product_name}`).join(', ') || 'different items'}`,
      staffNote: `Sales created ${shortOrderId(ord.id)} with: ${actualItems.map((i) => `${i.quantity}x ${i.product_name}`).join(', ')}.`,
    };
  }

  // Case B: edit to an existing order
  const { data: logs } = await supabase
    .from('order_logs')
    .select('id')
    .eq('order_id', action.orderId)
    .eq('status', 'Order Edited')
    .gte('created_at', sinceIso)
    .limit(1);
  if (!logs || logs.length === 0) return null;

  const { data: curRows } = await supabase
    .from('order_items')
    .select('product_id, product_name, quantity')
    .eq('order_id', action.orderId);
  const actualItems = (curRows ?? []) as Array<{ product_id: string; product_name: string; quantity: number }>;
  const actualById = new Map(actualItems.map((i) => [String(i.product_id), Number(i.quantity || 0)]));

  const allSatisfied = payload.items.every((item) => {
    const pid = item.productId ? String(item.productId) : '';
    if (item.op === 'remove') return pid ? !actualById.has(pid) : false;
    if (!pid) return false;
    const actualQty = actualById.get(pid) ?? 0;
    if (item.op === 'swap') {
      const repId = item.replaceProductId ? String(item.replaceProductId) : '';
      return actualQty >= Number(item.quantity || 1) && (!repId || !actualById.has(repId));
    }
    if (item.op === 'set_qty') return actualQty === Number(item.quantity || 0);
    return actualQty >= Number(item.quantity || 1);
  });

  if (allSatisfied) {
    return {
      verdict: 'correct',
      finalPayload: payload,
      errorCategory: null,
      appliedSummary: `Auto-graded: matched Sales edit on ${shortOrderId(action.orderId)}`,
      staffNote: null,
    };
  }

  const finalPayload: OrderEditItemsPayload = {
    ...payload,
    items: actualItems.map((i) => ({
      op: 'set_qty',
      productId: String(i.product_id),
      productName: String(i.product_name),
      quantity: Number(i.quantity || 1),
    })),
  };
  return {
    verdict: 'edited',
    finalPayload,
    errorCategory: 'wrong_variant',
    appliedSummary: `Auto-graded: Sales edited ${shortOrderId(action.orderId)} differently`,
    staffNote: `Sales edited ${shortOrderId(action.orderId)}; final items: ${actualItems.map((i) => `${i.quantity}x ${i.product_name}`).join(', ')}.`,
  };
}

async function gradeOrderCancel(
  supabase: SupabaseClient,
  action: MessengerAiAction,
  sinceIso: string
): Promise<GradeOutcome | null> {
  if (!action.orderId) return null;
  const [{ data: ord }, { data: logs }] = await Promise.all([
    supabase.from('orders').select('status').eq('id', action.orderId).maybeSingle(),
    supabase.from('order_logs').select('id').eq('order_id', action.orderId).eq('status', 'Cancelled').gte('created_at', sinceIso).limit(1),
  ]);
  if (ord?.status !== 'Cancelled' && (!logs || logs.length === 0)) return null;
  return {
    verdict: 'correct',
    finalPayload: action.proposedPayload,
    errorCategory: null,
    appliedSummary: `Auto-graded: matched Sales cancellation of ${shortOrderId(action.orderId)}`,
    staffNote: null,
  };
}

async function gradeShipHold(
  supabase: SupabaseClient,
  action: MessengerAiAction,
  payload: ShipHoldPayload,
  sinceIso: string
): Promise<GradeOutcome | null> {
  if (!action.orderId) return null;
  const { data: logs } = await supabase
    .from('order_logs')
    .select('id')
    .eq('order_id', action.orderId)
    .eq('status', 'Marked Not Ready to Ship')
    .gte('created_at', sinceIso)
    .limit(1);
  if (!logs || logs.length === 0) return null;

  const { data: hold } = await supabase
    .from('order_ship_holds')
    .select('check_on, kind, ship_via')
    .eq('order_id', action.orderId)
    .is('released_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!hold || String(hold.check_on) === payload.checkOn) {
    return {
      verdict: 'correct',
      finalPayload: payload,
      errorCategory: null,
      appliedSummary: `Auto-graded: matched Sales hold on ${shortOrderId(action.orderId)}`,
      staffNote: null,
    };
  }

  const finalPayload: ShipHoldPayload = {
    ...payload,
    checkOn: String(hold.check_on),
    holdKind: (hold.kind as ShipHoldPayload['holdKind']) || payload.holdKind,
    shipVia: hold.ship_via === 'bus' ? 'bus' : 'courier',
  };
  return {
    verdict: 'edited',
    finalPayload,
    errorCategory: 'other',
    appliedSummary: `Auto-graded: Sales held ${shortOrderId(action.orderId)} until ${hold.check_on}`,
    staffNote: `Sales set ship hold check-on date to ${hold.check_on} (AI proposed ${payload.checkOn}).`,
  };
}

async function gradeBusShipping(
  supabase: SupabaseClient,
  action: MessengerAiAction,
  sinceIso: string
): Promise<GradeOutcome | null> {
  if (!action.orderId) return null;
  const { data: logs } = await supabase
    .from('order_logs')
    .select('id')
    .eq('order_id', action.orderId)
    .eq('status', 'Marked for bus shipping')
    .gte('created_at', sinceIso)
    .limit(1);
  if (!logs || logs.length === 0) return null;
  return {
    verdict: 'correct',
    finalPayload: action.proposedPayload,
    errorCategory: null,
    appliedSummary: `Auto-graded: matched Sales bus shipping on ${shortOrderId(action.orderId)}`,
    staffNote: null,
  };
}

async function evaluateActionAgainstSales(
  supabase: SupabaseClient,
  action: MessengerAiAction,
  sinceIso: string
): Promise<GradeOutcome | null> {
  const payload = action.proposedPayload;
  if (payload.kind === 'payment_proof') return gradePaymentProof(supabase, action, payload, sinceIso);
  if (payload.kind === 'order_edit_items') return gradeOrderEditItems(supabase, action, payload, sinceIso);
  if (payload.kind === 'order_cancel') return gradeOrderCancel(supabase, action, sinceIso);
  if (payload.kind === 'order_hold_or_reschedule') return gradeShipHold(supabase, action, payload, sinceIso);
  if (payload.kind === 'bus_shipping_request') return gradeBusShipping(supabase, action, sinceIso);
  return null;
}

/**
 * Grades a single pending_confirm action against Sales activity.
 * Returns 'correct', 'edited', or null if no matching Sales action was found.
 */
export async function gradeActionFromSales(
  supabase: SupabaseClient,
  action: MessengerAiAction,
  msgIso: string | null,
  actorName: string
): Promise<'correct' | 'edited' | null> {
  const sinceIso = msgIso && msgIso < action.createdAt ? msgIso : action.createdAt;
  const outcome = await evaluateActionAgainstSales(supabase, action, sinceIso).catch(() => null);
  if (!outcome) return null;

  const diffFields = outcome.verdict === 'edited' ? computePayloadDiff(action.proposedPayload, outcome.finalPayload) : [];
  const reviewerLabel = `Auto-graded (${actorName})`;
  const nextStatus = outcome.verdict === 'correct' ? 'confirmed' : 'edited_and_applied';

  const { data: updated, error: updErr } = await supabase
    .from('messenger_ai_actions')
    .update({
      status: nextStatus,
      verdict: outcome.verdict,
      final_payload: outcome.finalPayload as unknown as Record<string, unknown>,
      error_category: outcome.errorCategory,
      diff_fields: diffFields.length > 0 ? diffFields : null,
      staff_note: outcome.staffNote,
      applied_summary: outcome.appliedSummary,
      reviewed_by_name: reviewerLabel,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', action.id)
    .eq('status', 'pending_confirm')
    .select('id');

  if (updErr || !updated || updated.length === 0) return null;

  await recordReviewLearning(supabase, {
    action,
    verdict: outcome.verdict,
    finalPayload: outcome.finalPayload,
    diffFields,
    errorCategory: outcome.errorCategory,
    staffNote: outcome.staffNote,
    staffName: reviewerLabel,
  }).catch(() => undefined);

  return outcome.verdict;
}

/**
 * Compares pending_confirm Messenger AI checks against actual Sales actions in
 * payments/orders/order_logs/order_ship_holds, grading matches and saving lessons/aliases.
 */
export async function gradePendingChecksFromSales(
  supabase: SupabaseClient,
  actorName: string
): Promise<SalesGradeResult> {
  const rows = await fetchAllPendingActionRows(supabase, ['pending_confirm']);

  const actions = rows.map((r) => toAction(r));
  if (actions.length === 0) return { checked: 0, matchedCorrect: 0, matchedEdited: 0, skipped: 0 };

  const logIds = [...new Set(actions.flatMap((a) => a.sourceLogIds))];
  const logTime = new Map<string, string>();
  for (let i = 0; i < logIds.length; i += 200) {
    const { data: logs } = await supabase
      .from('conversation_logs')
      .select('id, created_at')
      .in('id', logIds.slice(i, i + 200));
    for (const l of logs ?? []) logTime.set(String(l.id), String(l.created_at));
  }

  let matchedCorrect = 0;
  let matchedEdited = 0;
  let skipped = 0;

  for (const action of actions) {
    const times = action.sourceLogIds.map((id) => logTime.get(id)).filter((t): t is string => Boolean(t));
    const msgIso = times.length > 0 ? new Date(Math.max(...times.map((t) => new Date(t).getTime()))).toISOString() : null;
    const verdict = await gradeActionFromSales(supabase, action, msgIso, actorName);
    if (verdict === 'correct') matchedCorrect++;
    else if (verdict === 'edited') matchedEdited++;
    else skipped++;
  }

  return { checked: actions.length, matchedCorrect, matchedEdited, skipped };
}
