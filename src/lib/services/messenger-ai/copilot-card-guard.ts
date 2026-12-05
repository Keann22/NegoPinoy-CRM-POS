/**
 * Copilot Card Guard, layer 1: plain database checks, no LLM (owner, 2026-12-05).
 *
 * The queue check on 2026-12-05 found 83 of 194 pending cards waiting for nothing: sales had
 * already done the work (a new order under another customer record, a payment logged without the
 * GCash reference, an edit on a different order), the same chat had made 3-5 cards, or the parcel
 * had already left. `isActionSuperseded` only looked at the card's own order, so these never cleared.
 *
 * - At creation: an older pending card for the same request in the same chat is replaced, and a
 *   hold / delivery note for a parcel already with the courier is saved as already closed.
 * - On queue load / scan: cards are re-checked at most every 5 minutes (guard_checked_at).
 * Closed cards are `auto_superseded` with a "Card Guard:" note: no verdict, no lesson, no accuracy hit.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { OPEN_ORDER_STATUSES, shortOrderId } from '@/lib/shipping/ship-hold-rules';
import {
  digitsOnly,
  extractOrderNumbers,
  extractPhones,
  isDuplicateCard,
  tooLateStatus,
} from '@/lib/messenger-ai/card-guard-rules';
import type { CopilotActionPayload, MessengerAiAction, MessengerAiActionType } from '@/types';

const GUARD_NAME = 'Card Guard';
const RECHECK_MS = 5 * 60_000;
const NEW_ORDER_WINDOW_MS = 3 * 86_400_000;
const MAX_LOOKBACK_MS = 14 * 86_400_000;
const COURIER_METHODS = new Set(['SPX COD Remittance', 'COD Payed', 'Store Credit']);

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? '' : String(v));
const ms = (iso: string) => new Date(iso).getTime();

/** The few filter calls the guard uses (keeps the Supabase builder types shallow). */
interface FilterQuery {
  eq(column: string, value: unknown): FilterQuery;
  neq(column: string, value: unknown): FilterQuery;
  gte(column: string, value: string): FilterQuery;
  ilike(column: string, pattern: string): FilterQuery;
  limit(n: number): PromiseLike<{ data: unknown[] | null; error: unknown }>;
}

async function selectIn(
  supabase: SupabaseClient,
  table: string,
  columns: string,
  column: string,
  values: string[],
  extra?: (q: FilterQuery) => FilterQuery
): Promise<Row[]> {
  const out: Row[] = [];
  const uniq = [...new Set(values.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 150) {
    let q = supabase.from(table).select(columns).in(column, uniq.slice(i, i + 150)) as unknown as FilterQuery;
    if (extra) q = extra(q);
    const { data, error } = await q.limit(2000);
    if (error) throw error;
    out.push(...((data ?? []) as unknown as Row[]));
  }
  return out;
}

function orderIdsOf(payload: CopilotActionPayload | null): string[] {
  if (!payload) return [];
  const ids = new Set<string>();
  if ('orderId' in payload && payload.orderId) ids.add(payload.orderId);
  if (payload.kind === 'order_hold_or_reschedule') for (const id of payload.withOrderIds || []) ids.add(id);
  return [...ids];
}

function isNewOrderCard(a: MessengerAiAction): boolean {
  const p = a.proposedPayload;
  return p?.kind === 'order_edit_items' && (Boolean(p.createNewOrder) || !p.orderId);
}

function nameTokens(name: string | null): { first: string; last: string } | null {
  const words = str(name).split('/')[0].toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
  if (words.length < 2) return null;
  return { first: words[0], last: words[words.length - 1] };
}

// ---------------------------------------------------------------- creation ----------

/**
 * Called right before a new card is inserted. Closes older pending cards that ask for the same
 * thing in the same chat, and says whether the new card is already too late.
 */
export async function prepareNewCard(
  supabase: SupabaseClient,
  card: { psid: string; actionType: MessengerAiActionType; proposedPayload: CopilotActionPayload | null }
): Promise<{ status: 'pending_confirm' | 'auto_superseded'; staffNote: string | null }> {
  try {
    const { data: older } = await supabase
      .from('messenger_ai_actions')
      .select('id, action_type, proposed_payload')
      .eq('psid', card.psid)
      .eq('action_type', card.actionType)
      .eq('status', 'pending_confirm')
      .gte('created_at', new Date(Date.now() - 3 * 86_400_000).toISOString())
      .limit(20);
    const dupIds = (older ?? [])
      .filter((r) =>
        isDuplicateCard(card, {
          actionType: String(r.action_type) as MessengerAiActionType,
          proposedPayload: r.proposed_payload as CopilotActionPayload,
        })
      )
      .map((r) => String(r.id));
    if (dupIds.length > 0) await closeCards(supabase, new Map(dupIds.map((id) => [id, 'Replaced by a newer card from the same chat'])));

    const orderId = card.proposedPayload && 'orderId' in card.proposedPayload ? card.proposedPayload.orderId : null;
    if (orderId) {
      const { data: o } = await supabase.from('orders').select('status').eq('id', orderId).maybeSingle();
      const late = tooLateStatus(card.actionType, o ? str(o.status) : null);
      if (late) {
        return {
          status: 'auto_superseded',
          staffNote: `${GUARD_NAME}: ${shortOrderId(orderId)} is already ${late}, too late to change`,
        };
      }
    }
  } catch (e) {
    console.warn('Card Guard prepareNewCard skipped:', e);
  }
  return { status: 'pending_confirm', staffNote: null };
}

// ---------------------------------------------------------------- re-check ----------

export async function closeCards(supabase: SupabaseClient, notes: Map<string, string>): Promise<number> {
  let closed = 0;
  const now = new Date().toISOString();
  for (const [id, note] of notes) {
    const { data } = await supabase
      .from('messenger_ai_actions')
      .update({
        status: 'auto_superseded',
        staff_note: `${GUARD_NAME}: ${note}`.slice(0, 500),
        reviewed_by_name: GUARD_NAME,
        reviewed_at: now,
      })
      .eq('id', id)
      .eq('status', 'pending_confirm')
      .is('reviewed_by_id', null)
      .select('id');
    closed += data?.length ?? 0;
  }
  return closed;
}

interface GuardData {
  orderStatus: Map<string, string>;
  recentOrders: Row[];
  staffOrderNos: Map<string, Set<string>>;
  customerOrders: Row[];
  editLogs: Row[];
  payments: Row[];
  holds: Row[];
  returns: Row[];
  /** Phones from every card of the chat (the address often comes a message after the order). */
  phonesByPsid: Map<string, Set<string>>;
  /** Products on the customers' orders made in the window: order id → product ids. */
  orderProducts: Map<string, Set<string>>;
}

async function loadGuardData(supabase: SupabaseClient, cards: MessengerAiAction[], sinceOf: (a: MessengerAiAction) => number): Promise<GuardData> {
  const minSince = Math.min(...cards.map(sinceOf));
  const minIso = new Date(Math.max(minSince, Date.now() - MAX_LOOKBACK_MS) - 3_600_000).toISOString();
  const customerIds = cards.map((a) => a.customerId || '').filter(Boolean);
  const cardOrderIds = cards.flatMap((a) => orderIdsOf(a.proposedPayload));
  const newOrderCards = cards.filter(isNewOrderCard);

  const [orderRows, customerOrders, recentOrders, staffLogs] = await Promise.all([
    selectIn(supabase, 'orders', 'id, status', 'id', cardOrderIds),
    selectIn(supabase, 'orders', 'id, customer_id, status, created_at', 'customer_id', customerIds, (q) =>
      q.gte('created_at', new Date(Date.now() - 365 * 86_400_000).toISOString())
    ),
    newOrderCards.length === 0
      ? Promise.resolve([] as Row[])
      : supabase
          .from('orders')
          .select('id, customer_id, created_at, shipping_phone, shipping_name, customers(full_name, mobile_number)')
          .gte('created_at', minIso)
          .neq('status', 'Cancelled')
          .order('created_at', { ascending: false })
          .limit(2000)
          .then(({ data }) => (data ?? []) as unknown as Row[]),
    newOrderCards.length === 0
      ? Promise.resolve([] as Row[])
      : selectIn(supabase, 'conversation_logs', 'customer_psid, message_text', 'customer_psid', newOrderCards.map((a) => a.psid), (q) =>
          q.neq('sender_type', 'customer').gte('created_at', minIso).ilike('message_text', '%#%')
        ),
  ]);

  const staffOrderNos = new Map<string, Set<string>>();
  for (const l of staffLogs) {
    const set = staffOrderNos.get(str(l.customer_psid)) ?? new Set<string>();
    for (const n of extractOrderNumbers(str(l.message_text))) set.add(n);
    staffOrderNos.set(str(l.customer_psid), set);
  }
  const allOrderIds = [...new Set([...cardOrderIds, ...customerOrders.map((o) => str(o.id))])];
  const holdOrderIds = cards.filter((a) => a.actionType === 'order_hold_or_reschedule').flatMap((a) => orderIdsOf(a.proposedPayload));
  const damageOrderIds = cards.filter((a) => a.actionType === 'damage_or_complaint').flatMap((a) => orderIdsOf(a.proposedPayload));

  const newCustOrderIds = customerOrders.filter((o) => str(o.created_at) >= minIso).map((o) => str(o.id));
  const [editLogs, payments, holds, returns, itemRows] = await Promise.all([
    selectIn(supabase, 'order_logs', 'order_id, created_at, snapshot_data', 'order_id', allOrderIds, (q) => q.eq('status', 'Order Edited').gte('created_at', minIso)),
    selectIn(supabase, 'payments', 'order_id, amount, payment_method, notes, reference_number, created_at', 'order_id', allOrderIds, (q) =>
      q.gte('created_at', minIso).neq('status', 'Rejected')
    ),
    selectIn(supabase, 'order_ship_holds', 'order_id, created_at, updated_at', 'order_id', holdOrderIds),
    selectIn(supabase, 'customer_returns', 'order_id, case_no, created_at', 'order_id', damageOrderIds),
    selectIn(supabase, 'order_items', 'order_id, product_id', 'order_id', newCustOrderIds),
  ]);
  const phonesByPsid = new Map<string, Set<string>>();
  for (const a of cards) {
    const set = phonesByPsid.get(a.psid) ?? new Set<string>();
    for (const ph of extractPhones(`${a.chatExcerpt} ${JSON.stringify(a.proposedPayload ?? {})}`)) set.add(ph);
    phonesByPsid.set(a.psid, set);
  }
  const orderProducts = new Map<string, Set<string>>();
  for (const r of itemRows) {
    const set = orderProducts.get(str(r.order_id)) ?? new Set<string>();
    set.add(str(r.product_id));
    orderProducts.set(str(r.order_id), set);
  }

  return {
    orderStatus: new Map(orderRows.map((o) => [str(o.id), str(o.status)])),
    recentOrders,
    staffOrderNos,
    customerOrders,
    editLogs,
    payments,
    holds,
    returns,
    phonesByPsid,
    orderProducts,
  };
}

function findNewOrder(a: MessengerAiAction, since: number, d: GuardData): Row | null {
  const phones = d.phonesByPsid.get(a.psid) ?? new Set<string>();
  const nos = d.staffOrderNos.get(a.psid) ?? new Set<string>();
  const tokens = nameTokens(a.customerName);
  for (const o of d.recentOrders) {
    const created = ms(str(o.created_at));
    if (created < since - 30 * 60_000 || created > since + NEW_ORDER_WINDOW_MS) continue;
    const cust = (Array.isArray(o.customers) ? o.customers[0] : o.customers) as Row | null;
    if (a.customerId && str(o.customer_id) === a.customerId) return o;
    if (nos.has(str(o.id).slice(0, 7))) return o;
    const orderPhones = [digitsOnly(o.shipping_phone), digitsOnly(cust?.mobile_number)].map((p) => p.slice(-10)).filter((p) => p.length === 10);
    if (orderPhones.some((p) => phones.has(p))) return o;
    if (tokens) {
      const hay = `${str(o.shipping_name)} ${str(cust?.full_name)}`.toLowerCase();
      if (hay.includes(tokens.first) && hay.includes(tokens.last)) return o;
    }
  }
  return null;
}

/** Does an "Order Edited" log (snapshot_data.changes, saved since 2026-11-23) touch a product on the card? */
function editTouchesCard(log: Row, p: Extract<CopilotActionPayload, { kind: 'order_edit_items' }>): boolean {
  const snap = log.snapshot_data as { changes?: Array<{ product_id?: string; name?: string }> } | null;
  const changes = Array.isArray(snap?.changes) ? snap.changes : [];
  if (changes.length === 0) return false;
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const i of p.items || []) {
    for (const id of [i.productId, i.replaceProductId]) if (id) ids.add(id);
    for (const n of [i.productName, i.replaceProductName]) if (n) names.add(n.trim().toLowerCase());
  }
  return changes.some((c) => (c.product_id && ids.has(c.product_id)) || names.has(str(c.name).trim().toLowerCase()));
}

function isStaffPayment(p: Row): boolean {
  return !COURIER_METHODS.has(str(p.payment_method)) && !/auto-synced|spx remittance/i.test(str(p.notes));
}

/** Why a pending card no longer needs anyone, or null. Pure over the loaded data. */
function handledReason(a: MessengerAiAction, since: number, d: GuardData): string | null {
  const p = a.proposedPayload;
  if (!p) return null;
  const after = (iso: unknown) => ms(str(iso)) >= since;
  // This card's customer only (the loaded rows hold every card's customers).
  const mine = a.customerId ? d.customerOrders.filter((o) => str(o.customer_id) === a.customerId) : [];
  const custOrderIds = new Set(mine.map((o) => str(o.id)));
  const openCustOrderIds = new Set(mine.filter((o) => OPEN_ORDER_STATUSES.includes(str(o.status))).map((o) => str(o.id)));

  for (const id of orderIdsOf(p)) {
    const late = tooLateStatus(a.actionType, d.orderStatus.get(id));
    if (late) return `${shortOrderId(id)} is already ${late}, too late to change`;
  }

  switch (p.kind) {
    case 'order_edit_items': {
      const created = isNewOrderCard(a) || !p.orderId ? findNewOrder(a, since, d) : null;
      if (created) return `new order ${shortOrderId(str(created.id))} was made after the message`;
      // Sales put the added item on a new order instead of editing the old one.
      const cardIds = new Set((p.items || []).filter((i) => i.op !== 'remove').map((i) => i.productId).filter(Boolean) as string[]);
      const onNew = mine.find((o) => {
        const t = ms(str(o.created_at));
        if (t < since - 30 * 60_000 || t > since + NEW_ORDER_WINDOW_MS || str(o.id) === p.orderId) return false;
        return [...(d.orderProducts.get(str(o.id)) ?? [])].some((id) => cardIds.has(id));
      });
      if (onNew) return `the item is on new order ${shortOrderId(str(onNew.id))}`;
      // Only an edit that touched one of the card's products (an unrelated edit of the order doesn't count).
      const edited = d.editLogs.find(
        (l) => (openCustOrderIds.has(str(l.order_id)) || str(l.order_id) === p.orderId) && after(l.created_at) && editTouchesCard(l, p)
      );
      if (edited) return `${shortOrderId(str(edited.order_id))} was edited after the message`;
      return null;
    }
    case 'payment_proof': {
      const ref = digitsOnly(p.referenceNumber);
      const amounts = [Number(p.totalAmount || 0), ...(p.shares || []).map((s) => Number(s.amount || 0))].filter((x) => x > 0);
      const hit = d.payments.find((pay) => {
        if (!after(pay.created_at) || !isStaffPayment(pay)) return false;
        if (!custOrderIds.has(str(pay.order_id)) && str(pay.order_id) !== p.orderId) return false;
        const payRef = digitsOnly(pay.reference_number);
        if (ref.length >= 8 && payRef.length >= 8 && ref.slice(-9) !== payRef.slice(-9)) return false;
        return amounts.some((x) => Math.abs(x - Number(pay.amount || 0)) <= 1);
      });
      return hit ? `₱${Number(hit.amount).toLocaleString('en-PH')} already logged on ${shortOrderId(str(hit.order_id))}` : null;
    }
    case 'payment_promise': {
      const targets = p.orderId ? new Set([p.orderId]) : custOrderIds;
      const hit = d.payments.find((pay) => targets.has(str(pay.order_id)) && after(pay.created_at) && isStaffPayment(pay));
      return hit ? `payment of ₱${Number(hit.amount).toLocaleString('en-PH')} came in on ${shortOrderId(str(hit.order_id))}` : null;
    }
    case 'order_hold_or_reschedule': {
      const ids = new Set(orderIdsOf(p));
      const hit = d.holds.find((h) => ids.has(str(h.order_id)) && (after(h.created_at) || after(h.updated_at)));
      return hit ? `hold set on ${shortOrderId(str(hit.order_id))} after the message` : null;
    }
    case 'damage_or_complaint': {
      if (!p.orderId) return null;
      const hit = d.returns.find((r) => str(r.order_id) === p.orderId && ms(str(r.created_at)) >= since - 86_400_000);
      return hit ? `return case #${str(hit.case_no)} is open for ${shortOrderId(p.orderId)}` : null;
    }
    default:
      return null;
  }
}

/**
 * Re-checks pending cards and returns why each handled one no longer needs anyone (id → reason).
 * Duplicates are checked every time (in memory); the database checks run at most every 5 minutes
 * per card (guard_checked_at). Never throws: the queue must load even if a check fails.
 * The caller grades the card from what sales did first, then closes the rest with `closeCards`.
 */
export async function findHandledCards(
  supabase: SupabaseClient,
  cards: MessengerAiAction[],
  lastMessageAt: (a: MessengerAiAction) => string | null,
  opts: { dryRun?: boolean } = {}
): Promise<Map<string, string>> {
  const notes = new Map<string, string>();
  try {
    const now = Date.now();
    const pending = cards.filter((a) => a.status === 'pending_confirm');
    const sinceOf = (a: MessengerAiAction) => {
      const msg = lastMessageAt(a);
      return msg ? Math.min(ms(msg), ms(a.createdAt)) : ms(a.createdAt);
    };

    // Duplicates: within one chat and type, the newest card wins.
    const groups = new Map<string, MessengerAiAction[]>();
    for (const a of pending) {
      const key = `${a.psid}|${a.actionType}`;
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    for (const list of groups.values()) {
      const sorted = [...list].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
      sorted.forEach((older, i) => {
        if (sorted.slice(0, i).some((newer) => !notes.has(newer.id) && isDuplicateCard(newer, older))) {
          notes.set(older.id, 'duplicate of a newer card from the same chat');
        }
      });
    }

    const due = pending.filter(
      (a) => !notes.has(a.id) && (!a.guardCheckedAt || now - ms(a.guardCheckedAt) >= RECHECK_MS)
    );
    if (due.length === 0) return notes;
    const data = await loadGuardData(supabase, due, sinceOf);
    for (const a of due) {
      const reason = handledReason(a, sinceOf(a), data);
      if (reason) notes.set(a.id, reason);
    }
    if (opts.dryRun) return notes;
    const stillOpen = due.filter((a) => !notes.has(a.id)).map((a) => a.id);
    const stamp = new Date().toISOString();
    for (let i = 0; i < stillOpen.length; i += 150) {
      await supabase.from('messenger_ai_actions').update({ guard_checked_at: stamp }).in('id', stillOpen.slice(i, i + 150));
    }
  } catch (e) {
    console.warn('Card Guard re-check skipped:', e);
  }
  return notes;
}
