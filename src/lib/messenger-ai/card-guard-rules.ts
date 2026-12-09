/**
 * card-guard-rules.ts — pure rules for the Copilot Card Guard (no DB, no LLM).
 *
 * Why (queue check 2026-12-05): 83 of 194 pending cards should not have been waiting
 * (31 already done by sales, 21 duplicates, 31 no longer needed), and 68 of the valid ones had a
 * wrong variant, missing items, wrong payment type or the wrong order. These helpers decide
 * duplicates, "too late" and the cheap mismatch checks; the DB side is copilot-card-guard.ts.
 */
import type { CopilotActionPayload, CopilotOpenOrderOption, MessengerAiActionType, PaymentProofPayload } from '@/types';
import { isOwnPhoneNumberRef } from '@/lib/services/payments/payment-ref-utils';
import { shortOrderId } from '@/lib/shipping/ship-hold-rules';

/** Order already left with the courier: a hold or delivery change can't reach it any more. */
export const TOO_LATE_STATUSES = ['Shipped', 'Delivered', 'Completed', 'Payment Received (COD)'];

/** Card types a parcel already with the courier makes pointless. Edits/cancels stay (a new order or a refusal may follow). */
export const TOO_LATE_TYPES: ReadonlySet<MessengerAiActionType> = new Set<MessengerAiActionType>([
  'order_hold_or_reschedule',
  'delivery_or_order_note',
]);

/** Last 10 digits of every PH mobile number in the text (09xx / +639xx / 9xx, spaces allowed). */
export function extractPhones(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text || '').matchAll(/(?:\+?63|0)?\s?(9\d{2})[\s-]?(\d{3})[\s-]?(\d{4})(?!\d)/g)) {
    out.add(`${m[1]}${m[2]}${m[3]}`);
  }
  return [...out];
}

/** Order numbers staff post in chat ("#7B7011F"), lower-case 7-hex prefixes. */
export function extractOrderNumbers(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text || '').matchAll(/#([0-9a-f]{7})(?![0-9a-z])/gi)) out.add(m[1].toLowerCase());
  return [...out];
}

export function digitsOnly(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '');
}

function itemKeys(payload: CopilotActionPayload): Set<string> {
  if (payload.kind !== 'order_edit_items' && payload.kind !== 'damage_or_complaint') return new Set();
  const items = (payload.items || []) as Array<{ productId?: string | null; productName?: string | null }>;
  return new Set(items.map((i) => String(i.productId || i.productName || '').trim().toLowerCase()).filter(Boolean));
}

function sameOrder(a: CopilotActionPayload, b: CopilotActionPayload): boolean {
  const ao = 'orderId' in a ? a.orderId || null : null;
  const bo = 'orderId' in b ? b.orderId || null : null;
  return ao === bo;
}

/**
 * Is `older` the same request as `newer` (same chat, same type)? The newer card wins: it read the
 * latest messages. Different payments, different orders or different items are not duplicates
 * (found 2026-12-05: Nonita's VL8 lay-away and her cash pan were two real orders in one chat).
 */
export function isDuplicateCard(
  newer: { actionType: MessengerAiActionType; proposedPayload: CopilotActionPayload | null },
  older: { actionType: MessengerAiActionType; proposedPayload: CopilotActionPayload | null }
): boolean {
  const a = newer.proposedPayload;
  const b = older.proposedPayload;
  if (!a || !b || newer.actionType !== older.actionType || a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'payment_proof': {
      const pb = b as typeof a;
      const ra = digitsOnly(a.referenceNumber);
      const rb = digitsOnly(pb.referenceNumber);
      if (ra.length >= 6 && rb.length >= 6) return ra.slice(-9) === rb.slice(-9);
      if (ra.length >= 6 || rb.length >= 6) return false;
      return Math.abs(Number(a.totalAmount || 0) - Number(pb.totalAmount || 0)) < 1;
    }
    case 'order_edit_items': {
      const ka = itemKeys(a);
      const kb = itemKeys(b);
      if (ka.size === 0 || kb.size === 0) return sameOrder(a, b);
      return [...kb].some((k) => ka.has(k));
    }
    case 'damage_or_complaint':
      return sameOrder(a, b) && (Boolean(a.orderId) || a.reason === (b as typeof a).reason);
    default:
      return sameOrder(a, b);
  }
}

/** Status of the order a hold / note is about, if that order already left with the courier. */
export function tooLateStatus(
  actionType: MessengerAiActionType,
  orderStatus: string | null | undefined
): string | null {
  if (!TOO_LATE_TYPES.has(actionType) || !orderStatus) return null;
  return TOO_LATE_STATUSES.includes(orderStatus) ? orderStatus : null;
}

// ---------- cheap mismatch checks (run before the Gemini checker) ----------

const SIZE_RE = /(\d{1,3}(?:\.\d)?)\s?(cm|l|liters?|litro|kg|kilos?|cups?|layers?)\b/gi;
const COLORS = ['red', 'blue', 'green', 'pink', 'gray', 'grey', 'black', 'white', 'gold', 'beige', 'violet', 'purple', 'yellow', 'brown', 'silver', 'orange', 'cream'];

function unitOf(u: string): string {
  const x = u.toLowerCase();
  if (x.startsWith('l')) return 'l';
  if (x.startsWith('kg') || x.startsWith('kilo')) return 'kg';
  if (x.startsWith('cup')) return 'cups';
  if (x.startsWith('layer')) return 'layer';
  return x;
}

export function sizeTokens(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text || '').matchAll(SIZE_RE)) out.add(`${Number(m[1])}${unitOf(m[2])}`);
  return [...out];
}

export function colorTokens(text: string): string[] {
  const t = ` ${String(text || '').toLowerCase()} `;
  return COLORS.filter((c) => new RegExp(`[^a-z]${c}[^a-z]`).test(t)).map((c) => (c === 'grey' ? 'gray' : c));
}

/**
 * Problems a person can see at a glance: a size or color the customer named that none of the
 * card's items has ("Chat says 23cm, card has 25cm"), or a payment far bigger than what the linked
 * order still owes (₱580 on an order owing ₱15). Empty = nothing obvious.
 */
export function quickMismatchProblems(
  customerText: string,
  payload: CopilotActionPayload | null,
  linkedOrder: Pick<CopilotOpenOrderOption, 'shortId' | 'balanceDue'> | null
): string[] {
  if (!payload) return [];
  const problems: string[] = [];
  if (payload.kind === 'order_edit_items') {
    const names = (payload.items || []).map((i) => String(i.productName || '')).filter(Boolean);
    if (names.length > 0) {
      const chatSizes = sizeTokens(customerText);
      const cardSizes = new Set(names.flatMap(sizeTokens));
      // Only when the card's items name a size of the same unit (a "Set" with no size can't be compared).
      const comparable = chatSizes.filter((s) => [...cardSizes].some((c) => c.replace(/[\d.]/g, '') === s.replace(/[\d.]/g, '')));
      if (comparable.length > 0 && !comparable.some((s) => cardSizes.has(s))) {
        problems.push(`Chat says ${comparable.join(', ')}, card has ${[...cardSizes].join(', ')}`);
      }
      const chatColors = colorTokens(customerText);
      const cardColors = new Set(names.flatMap(colorTokens));
      if (chatColors.length > 0 && cardColors.size > 0 && !chatColors.some((c) => cardColors.has(c))) {
        problems.push(`Chat says ${chatColors.join('/')}, card has ${[...cardColors].join('/')}`);
      }
    }
  }
  if (payload.kind === 'payment_proof' && linkedOrder && payload.orderId) {
    const amount = Number(payload.totalAmount || 0);
    const bal = Number(linkedOrder.balanceDue || 0);
    if (amount > 0 && amount > Math.max(2 * bal, bal + 100)) {
      problems.push(
        `₱${amount.toLocaleString('en-PH')} is much more than ${linkedOrder.shortId} still owes (₱${bal.toLocaleString('en-PH')}): wrong order?`
      );
    }
  }
  return problems;
}

const COMPLETED_PAYMENT_RE =
  /\b(nagsend|ngsend|nag[\s-]?send|nagbayad|nag[\s-]?bayad|nagpadala|napadala|npdla|na[\s-]?transfer|na-?send|nai-?send|naipadala|nag[\s-]?transfer|na-?gcash|nag[\s-]?g?cash|nakapag\w*|nag[\s-]?add|nag[\s-]?hulog|naghulog|sinend|binayaran|sent\s+na|sent\s+n\b|paid\s+na|bayad\s+na|done\s+na|payment\s+done|you\s+have\s+sent|express\s+send|ref\.?\s*no\.?|reference\s*(?:no|#|number))\b/i;

const FUTURE_PAYMENT_INTENT_RE =
  /\b(mag[\s-]?send|magsend|mg[\s-]?send|magbabayad|mag[\s-]?bayad|magpapadala|magpadala|magpda|mag[\s-]?hulog|will\s+(?:pay|send|transfer)|gonna\s+(?:pay|send)|going\s+to\s+(?:pay|send)|pay\s+later|send\s+later|bayaran\s+ko\s+(?:sa|bukas|mamaya|na\s+lang)|isend\s+ko|i-send\s+ko|padala\s+ko\s+(?:bukas|mamaya|sa)|bukas\s+na\s+(?:po\s+)?(?:padala|bayad|send|mag)|tom(?:orrow)?\s+(?:na\s+lang|nlng|na\s+po|ko)|isabay\s+ko\s+na\s+lang(?:\s+po)?\s+ang\s+payment|sa\s+(?:sahod|sweldo|pension|katapusan|kinsenas|friday|monday|tuesday|wednesday|thursday|saturday|sunday|\d{1,2})\b.*\b(?:pay|bayad|send|padala|hulog|down\s*payment|dp)\b|\b(?:pay|bayad|send|padala|hulog|down\s*payment|dp)\b.*\bsa\s+(?:sahod|sweldo|pension|katapusan|kinsenas|bukas|mamaya|friday|monday|tuesday|wednesday|thursday|saturday|sunday)\b)/i;

/**
 * True when a text-only message only expresses future intent to pay (not an already-sent payment).
 * Completed/past-tense statements ("nagsend na", "nagbayad na", "payment done", "sent na") return false.
 */
export function isFuturePaymentPromiseText(text: string): boolean {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  if (COMPLETED_PAYMENT_RE.test(trimmed)) return false;
  return FUTURE_PAYMENT_INTENT_RE.test(trimmed);
}

export interface GuardPaymentRow {
  orderId: string;
  amount: number;
  paymentMethod?: string | null;
  referenceNumber?: string | null;
  transferId?: string | null;
  transferAmount?: number | null;
  createdAt: string;
  isStaff: boolean;
}

/**
 * Pure payment_proof Card Guard matcher:
 * 1) Matching reference number (>= 8 digits) alone closes the card (even if split across orders).
 * 2) Payments sharing one transfer_id are summed against the card's totalAmount (±₱1).
 * 3) Single non-transfer payment of matching amount (±₱1) on customer's order closes the card.
 */
export function matchPaymentCardHandled(
  payload: PaymentProofPayload,
  sinceMs: number,
  payments: GuardPaymentRow[],
  custOrderIds: Set<string>
): string | null {
  const ref = digitsOnly(payload.referenceNumber);
  const validRef = ref.length >= 8 && !isOwnPhoneNumberRef(ref);

  const totalAmt = Number(payload.totalAmount || 0);

  if (validRef) {
    const refMatches = payments.filter((pay) => {
      if (!pay.isStaff) return false;
      const payRef = digitsOnly(pay.referenceNumber);
      if (payRef.length < 8) return false;
      if (ref.slice(-9) === payRef.slice(-9)) return true;
      return ref.length >= 13 && payRef.startsWith(ref.slice(0, 11));
    });
    if (refMatches.length > 0) {
      const refSum = refMatches.reduce((sum, p) => sum + Number(p.amount || 0), 0);
      if (totalAmt <= 0 || refSum >= totalAmt - 1) {
        return `ref ${ref.slice(-6)} already logged on ${shortOrderId(refMatches[0].orderId)}`;
      }
      // Partial amount logged for this reference: leave open so "Add the rest" can finish it.
      return null;
    }
  }

  const customerStaffRecent = payments.filter((pay) => {
    if (!pay.isStaff || new Date(pay.createdAt).getTime() < sinceMs) return false;
    if (!custOrderIds.has(pay.orderId) && pay.orderId !== payload.orderId) return false;
    if (validRef) {
      const payRef = digitsOnly(pay.referenceNumber);
      if (payRef.length >= 8 && ref.slice(-9) !== payRef.slice(-9)) return false;
    }
    return true;
  });

  if (totalAmt > 0) {
    const byTransfer = new Map<string, { sum: number; count: number; transferAmount: number }>();
    for (const pay of customerStaffRecent) {
      if (!pay.transferId) continue;
      const prev = byTransfer.get(pay.transferId) ?? { sum: 0, count: 0, transferAmount: Number(pay.transferAmount || 0) };
      prev.sum += Number(pay.amount || 0);
      prev.count += 1;
      if (pay.transferAmount) prev.transferAmount = Number(pay.transferAmount);
      byTransfer.set(pay.transferId, prev);
    }
    for (const grp of byTransfer.values()) {
      if (Math.abs(grp.sum - totalAmt) <= 1 || (grp.transferAmount > 0 && Math.abs(grp.transferAmount - totalAmt) <= 1)) {
        return `₱${totalAmt.toLocaleString('en-PH')} transfer already logged across ${grp.count} order(s)`;
      }
    }
  }

  const amounts = [totalAmt, ...(payload.shares || []).map((s) => Number(s.amount || 0))].filter((x) => x > 0);
  const hit = customerStaffRecent.find((pay) => amounts.some((x) => Math.abs(x - Number(pay.amount || 0)) <= 1));
  return hit ? `₱${Number(hit.amount).toLocaleString('en-PH')} already logged on ${shortOrderId(hit.orderId)}` : null;
}

/**
 * Surfaces a warning when a pending GCash card targets an order that already has a
 * recent `COD Payed` entry without a reference number (possible mislogged COD remittance).
 */
export function findCodPayedConflictNote(
  payload: PaymentProofPayload,
  payments: GuardPaymentRow[]
): string | null {
  const targetExpected = new Map<string, number>();
  for (const s of payload.shares || []) {
    if (s.orderId) {
      targetExpected.set(s.orderId, (targetExpected.get(s.orderId) ?? 0) + Number(s.amount || 0));
    }
  }
  if (targetExpected.size === 0 && payload.orderId) {
    targetExpected.set(payload.orderId, Number(payload.totalAmount || 0));
  }
  if (targetExpected.size === 0) return null;

  const hit = payments.find((pay) => {
    if (pay.paymentMethod !== 'COD Payed') return false;
    if (digitsOnly(pay.referenceNumber).length >= 8) return false;
    if (!targetExpected.has(pay.orderId)) return false;
    const amt = Number(pay.amount || 0);
    const expected = targetExpected.get(pay.orderId) ?? 0;
    return amt > 0 && (expected <= 0 || amt >= expected - 1);
  });
  if (!hit) return null;

  const msVal = new Date(hit.createdAt).getTime();
  const phDate = Number.isFinite(msVal) ? new Date(msVal + 8 * 3600_000).toISOString().slice(0, 10) : '';
  return `${shortOrderId(hit.orderId)} already has a ₱${Number(hit.amount).toLocaleString('en-PH')} COD Payed entry${phDate ? ` (${phDate})` : ''} — check if it was mislogged as COD instead of GCash before logging again.`;
}
