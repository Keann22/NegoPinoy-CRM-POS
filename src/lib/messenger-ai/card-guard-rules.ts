/**
 * card-guard-rules.ts — pure rules for the Copilot Card Guard (no DB, no LLM).
 *
 * Why (queue check 2026-12-05): 83 of 194 pending cards should not have been waiting
 * (31 already done by sales, 21 duplicates, 31 no longer needed), and 68 of the valid ones had a
 * wrong variant, missing items, wrong payment type or the wrong order. These helpers decide
 * duplicates, "too late" and the cheap mismatch checks; the DB side is copilot-card-guard.ts.
 */
import type { CopilotActionPayload, CopilotOpenOrderOption, MessengerAiActionType } from '@/types';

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
