import type { ShipHoldKind, ShipHoldOrder, ShipVia } from '@/types/ship-holds.types';

/*
 * When is a held order (or a ship-together group) ready to go? Pure rules,
 * shared by the pop-up, the Priority List and the hold dialog.
 */

/** Orders not shipped, delivered or cancelled yet. */
export const OPEN_ORDER_STATUSES = [
  'Pending Payment', 'Processing', 'Picked', 'Picked (with issue)', 'Photo',
  'Packed', 'For Shipping', 'On-Hold', 'Waiting for Stock',
];
export const shortOrderId = (id: string) => `#${id.slice(0, 7).toUpperCase()}`;

export const PACKED_STATUSES = ['Packed', 'For Shipping'];
/** Courier collects these on delivery (installments ship before they're paid off). */
const COLLECTED_ON_DELIVERY = ['COD', 'Installment'];
/** Days of no answer before the owners see the "Ready to ship?" card too. */
export const OWNER_AFTER_DAYS = 3;
export const DEFAULT_CHECK_DAYS = 7;
export const ASK_AGAIN_HOURS = 4;

const peso = (n: number) => {
  const cents = Math.round(n * 100) % 100 !== 0;
  return `₱${n.toLocaleString('en-PH', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 })}`;
};

/**
 * Paid enough to send: no balance, or the courier collects it (COD by courier).
 * A bus doesn't collect COD, so by bus everything must be paid first.
 */
export function paidEnough(o: { balanceDue: number; paymentMethod: string | null }, via: ShipVia): boolean {
  if (o.balanceDue < 1) return true;
  return via === 'courier' && COLLECTED_ON_DELIVERY.includes(o.paymentMethod || '');
}

export function orderReadiness(
  o: { status: string; balanceDue: number; paymentMethod: string | null },
  via: ShipVia,
): Pick<ShipHoldOrder, 'ready' | 'waitingFor'> {
  const waiting: string[] = [];
  if (!PACKED_STATUSES.includes(o.status)) waiting.push(`not packed yet (${o.status})`);
  if (!paidEnough(o, via)) waiting.push(`${peso(o.balanceDue)} balance${o.paymentMethod === 'COD' ? ' (COD)' : ''}`);
  return { ready: waiting.length === 0, waitingFor: waiting.length ? waiting.join(', ') : null };
}

/**
 * Ship together: every order packed and paid enough. Waiting for payment: every
 * order paid. Other reasons (will add more, a date) have no automatic "done":
 * sales is asked on the check-again date.
 */
export function holdComplete(kind: ShipHoldKind, orders: ShipHoldOrder[], via: ShipVia): boolean {
  if (orders.length === 0) return false;
  if (kind === 'with_orders') return orders.every((o) => o.ready);
  if (kind === 'payment') return orders.every((o) => paidEnough(o, via) && o.balanceDue < 1);
  return false;
}

/** Today's date in the Philippines, YYYY-MM-DD. */
export function phtToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(now);
}

export function addDaysPht(days: number, now = new Date()): string {
  return phtToday(new Date(now.getTime() + days * 86400000));
}

/**
 * Ship later (owner, 2026-11-25): we run lean, so an order the customer wants
 * shipped on a later date isn't picked yet. Until a few days before that date
 * the shelf pieces stay free for other orders and it isn't bought for.
 */
export const PICK_LEAD_DAYS = 3;
/** Orders with pieces still to take off the shelf. */
export const NOT_PICKED_STATUSES = ['Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold', 'Picked (with issue)'];

/** The day picking starts for an order that ships on `shipOn` (YYYY-MM-DD). */
export function pickStartsOn(shipOn: string): string {
  return phtToday(new Date(new Date(`${shipOn}T12:00:00+08:00`).getTime() - PICK_LEAD_DAYS * 86400000));
}

/** A "ship on a date" hold on an order not picked yet, and it's too early to pick. */
export function isPickDeferred(
  hold: { kind: string; checkOn: string } | null | undefined, status: string, today = phtToday(),
): boolean {
  return !!hold && hold.kind === 'date' && NOT_PICKED_STATUSES.includes(status) && today < pickStartsOn(hold.checkOn);
}

/** Short label like "Nov 30". */
export function shortPhtDate(ymd: string): string {
  return new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' })
    .format(new Date(`${ymd}T12:00:00+08:00`));
}

export interface DelegatedTaskCheckRow {
  order_id: string | null;
  assignee_ids: string[] | null;
  assigned_by_id: string | null;
  created_at: string;
  progress?: string | null;
}

/** Task wording that triggers AssignTaskDialog's "not ready to ship" warning. */
export const TASK_SHIP_WORDS = /ipadala|padala|i-?book|ship/i;

/**
 * True when any order in `orderIds` already has an open regular task delegated to
 * a Sales Agent (not a self-reminder, not assigned to `callerId`, and not marked
 * `progress === 'problem'`) within the last `OWNER_AFTER_DAYS` days. Used to clear
 * owner-escalated hold pop-up cards while the SA works on the task, while
 * re-escalating if still open after 3 days.
 */
export function hasRecentDelegatedTask(
  orderIds: string[],
  openTasks: DelegatedTaskCheckRow[],
  callerId: string | undefined,
  nowMs = Date.now(),
  salesUserIds?: ReadonlySet<string>,
): boolean {
  if (orderIds.length === 0 || openTasks.length === 0) return false;
  const orderSet = new Set(orderIds);
  const cutoffMs = nowMs - OWNER_AFTER_DAYS * 86400000;
  return openTasks.some((t) => {
    if (!t.order_id || !orderSet.has(t.order_id)) return false;
    if (t.progress === 'problem') return false;
    const createdMs = new Date(t.created_at).getTime();
    if (Number.isNaN(createdMs) || createdMs <= cutoffMs) return false;
    const assignees = t.assignee_ids || [];
    if (assignees.length === 0) return false;
    if (t.assigned_by_id && assignees.includes(t.assigned_by_id)) return false;
    if (callerId && assignees.includes(callerId)) return false;
    if (salesUserIds && !assignees.some((id) => salesUserIds.has(id))) return false;
    return true;
  });
}

/** Unique sales agent names from a possibly comma-separated display string. */
export function parseSalesAgentNames(salesPersonName: string | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of (salesPersonName || '').split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(trimmed);
  }
  return out;
}

/** First sales agent name from a possibly comma-separated display string, or null. */
export function firstSalesAgentName(salesPersonName: string | null | undefined): string | null {
  return parseSalesAgentNames(salesPersonName)[0] ?? null;
}

/**
 * Match pre-filled assignee display names against `people` (from `useTaskPeople`).
 * Excludes `excludeKey` (e.g. `myKey` when delegating) and requires `>= 3` chars
 * on both sides before falling back to prefix matching.
 */
export function matchDefaultAssigneeKeys(
  names: string[],
  people: { key: string; name: string }[],
  excludeKey?: string | null,
): string[] {
  if (names.length === 0 || people.length === 0) return [];
  const candidates = excludeKey ? people.filter((p) => p.key !== excludeKey) : people;
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const target = raw.trim().toLowerCase();
    if (!target) continue;
    const exact = candidates.find((p) => p.name.trim().toLowerCase() === target);
    const hit = exact ?? (target.length >= 3
      ? candidates.find((p) => {
          const pname = p.name.trim().toLowerCase();
          return pname.length >= 3 && (target.startsWith(pname) || pname.startsWith(target));
        })
      : undefined);
    if (hit && !seen.has(hit.key)) {
      seen.add(hit.key);
      matched.push(hit.key);
    }
  }
  return matched;
}

export type SendBackTaskDraftInput =
  | { kind: 'pick_question'; orderId: string; shortId: string; customerName: string; salesPersonName: string | null }
  | {
    kind: 'ship_hold';
    reason: 'complete' | 'check';
    checkOn: string;
    customerName: string;
    salesPersonName: string | null;
    orders: { id: string; shortId: string }[];
  }
  | {
    kind: 'rts_return';
    orderId: string;
    shortId: string;
    customerName: string;
    salesPersonName: string | null;
    partial?: boolean;
    boxNames?: string | null;
  };

export interface SendBackTaskDraft {
  order: { id: string; label: string };
  assigneeName: string | null;
  assigneeNames: string[];
  defaultMessage: string;
}

/**
 * Builds the pre-filled task draft when an owner sends an "Orders on hold" or
 * escalated RTS card back to the SA. Messages intentionally avoid words like
 * "ship" / "ipadala" / "i-book" so AssignTaskDialog does not show a
 * false-positive ready-to-ship warning.
 */
export function buildSendBackTaskDraft(input: SendBackTaskDraftInput): SendBackTaskDraft | null {
  const assigneeNames = parseSalesAgentNames(input.salesPersonName);
  if (input.kind === 'pick_question') {
    return {
      order: { id: input.orderId, label: `${input.shortId} · ${input.customerName}` },
      assigneeName: assigneeNames[0] ?? null,
      assigneeNames,
      defaultMessage: 'Not picked yet — please set a new date or tell us what to do with this order.',
    };
  }
  if (input.kind === 'rts_return') {
    const defaultMessage = input.partial
      ? `Returned box (${input.boxNames || 'partial return'}) — please follow up with the customer and answer Resend or Cancel on Returns.`
      : 'Returned parcel (RTS) — please follow up with the customer and answer Resend or Cancel on Returns.';
    return {
      order: { id: input.orderId, label: `${input.shortId} · ${input.customerName}` },
      assigneeName: assigneeNames[0] ?? null,
      assigneeNames,
      defaultMessage,
    };
  }
  const primary = input.orders[0];
  if (!primary) return null;
  const groupPart = input.orders.length > 1
    ? ` (with ${input.orders.slice(1).map((o) => o.shortId).join(', ')})`
    : '';
  const defaultMessage = input.reason === 'complete'
    ? `Held order is ready${groupPart} — please confirm OK to go or set a new date.`
    : `Held order (ask date was ${shortPhtDate(input.checkOn)})${groupPart} — please set a new date or tell us what to do.`;
  return {
    order: { id: primary.id, label: `${primary.shortId} · ${input.customerName}` },
    assigneeName: assigneeNames[0] ?? null,
    assigneeNames,
    defaultMessage,
  };
}
