/**
 * Priority list rules: which group an order is in, who owns its next step,
 * when that step is due, and its rank score. Pure functions — the data comes
 * from priority-list-service.ts.
 *
 * Each order is judged by what is blocking it right now, not by one fixed
 * "days since payment" rule: a China item in transit isn't late, but an OS
 * item nobody decided on for days is.
 */

import type { ShipHold, SiblingOrder } from '@/lib/services/order-ship-context-service';
import { isPickDeferred } from '@/lib/shipping/ship-hold-rules';

const DAY = 24 * 60 * 60 * 1000;

export const PRIORITY_RULES = {
  /** Paid and everything picked or on the shelf: booked within this many days of full payment. */
  packDays: 2,
  /** Packed: booked (SPX Excel sync → For Pick-up) within this many days. */
  bookDays: 1,
  /** OS with no buy request: sales decides (wait / remove) within this many days. */
  decideDays: 1,
  /** Buy request made: bought within this many days. */
  buyDays: 2,
  /** Bought with no tracked arrival date (local supplier): expected in this many days. */
  untrackedTransitDays: 3,
  /** Bought item arrived: re-picked and booked within this many days. */
  arrivedDays: 1,
  /** Lay-aways at least this share paid show up early as "Prep now". */
  prepPaidRatio: 0.8,
  /** No order activity (edits, picks, payments, follow-ups) for this many days: sales confirms with the customer or cancels. */
  staleDays: 30,
  points: {
    perDayLate: 15,
    perFollowUp: 30,
    maxFollowUps: 3,
    perDayPaid: 5,
    /** Fully paid (not COD): the customer has done their part, so it outranks unpaid work. */
    fullyPaid: 40,
    value5k: 15,
    value10k: 30,
    value20k: 50,
    /** Orders with this many lines or more count as big. */
    bigOrderLines: 10,
    bigOrder: 30,
    /** Customer is in a hurry ("urgent"). */
    urgent: 60,
    perExtraOsRound: 10,
    /** An item was taken from this order for another one: it shouldn't lose its place. */
    borrowedFrom: 30,
  },
};

/**
 * "Send today": sales and the jas accounts mark orders that must go out today.
 * Courier pickup is at 2 PM, and "sent" means booked (the SPX Excel sync moves
 * the order to For Pick-up), so the warehouse gets reminders through the late
 * morning. Marks made after the cutoff go on tomorrow's list unless an admin or
 * jas overrides.
 */
export const SEND_TODAY = {
  cutoffHour: 11,
  pickupHour: 14,
  /** Reminder times (PHT, 24h) for the warehouse pop-up. */
  reminders: ['11:30', '12:30', '13:15', '13:45'],
  /** From this reminder on, the pop-up is the final warning. */
  finalReminder: '13:45',
};

/** The jas accounts (same people who approve prices): can mark and override the cutoff. */
export const JAS_EMAILS = ['jas@gmail.com', 'jas@usares.com'];

export const BLOCK_REASONS = {
  item_os: 'Item is OS',
  customer_hold: 'Customer asked to hold',
  payment_check: 'Payment needs checking',
  other: 'Other',
} as const;
export type BlockReason = keyof typeof BLOCK_REASONS;

export type PriorityGroup = 'send_today' | 'ready_to_pick' | 'ready' | 'waiting' | 'prep' | 'stale' | 'hold';
export type PriorityOwner = 'warehouse' | 'sales' | 'buyer' | 'none';
/**
 * not_on_shelf: not picked yet and the shelf can't cover it, nothing bought yet (no OS report needed).
 * on_shelf: an OS item the shelf covers now (after paid and older orders): the warehouse re-picks it.
 */
export type MissingState = 'decide' | 'remove_item' | 'on_shelf' | 'buy' | 'not_on_shelf' | 'supplier_return' | 'in_transit' | 'transit_late' | 'arrived';

/** Sales' answer for an OS item. */
export const OS_DECISIONS = {
  wait: 'Customer will wait',
  carry_over: 'Send the rest now — item to follow',
  remove: 'Remove the item (customer cancelled it)',
} as const;
export type OsDecision = keyof typeof OS_DECISIONS;
export type PriorityStep = 'send_today' | 'send_upload' | 'pick' | 'move_to_processing' | 'pack' | 'book' | 'prep' | 'stale' | 'hold' | 'ship_hold' | 'ship_hold_pack' | 'ship_later' | 'recheck' | MissingState;

export interface MissingItem {
  productId: string;
  name: string;
  qty: number;
  state: MissingState;
  /** When this item's current state started (OS scan, request, or receipt). */
  since: string;
  /** Expected arrival for bought items (tracked ETA or the untracked default). */
  eta: string | null;
  /** Online order stage label, when tracked. */
  stageLabel: string | null;
  /** This item was taken from this order to fill another order. */
  borrowedFor?: { toOrderId: string; byName: string | null; at: string } | null;
  /** Not picked yet: pieces the shelf has for it (taken by orders ahead, or not enough). */
  onShelf?: number;
  /** Sales' latest decision for this item on this order. */
  decision: { kind: OsDecision; note: string | null; byName: string | null; at: string } | null;
}

export interface PriorityHold {
  until: string;
  note: string | null;
  byName: string | null;
}

export interface SendTodayMark {
  /** The day it must be booked (YYYY-MM-DD, PHT). */
  date: string;
  note: string | null;
  byName: string | null;
  at: string;
}

export interface SendTodayBlock {
  reason: BlockReason;
  note: string | null;
  byName: string | null;
  at: string;
}

export interface PriorityOrderInput {
  id: string;
  status: string;
  /** Whether the order form has been marked printed (`orders.is_printed`). */
  isPrinted?: boolean;
  paymentMethod: string | null;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  /** Lay-away whose items are paid; only insurance or shipping fee is left. Counts as fully paid. */
  itemsPaid?: boolean;
  orderDate: string;
  packedAt: string | null;
  /** Latest edit, pick, payment, OS scan or follow-up on the order. */
  lastActivityAt: string | null;
  salesPersonName: string | null;
  customerName: string | null;
  /** When the order became fully paid (COD, or an installment still owing: when ordered). Null if still owing. */
  paidAt: string | null;
  missing: MissingItem[];
  osRounds: number;
  followUps: number;
  lastFollowUp: { note: string | null; byName: string | null; at: string } | null;
  hold: PriorityHold | null;
  /**
   * Sales marked it not for shipping yet (Packed Orders → Delay, or marked for
   * bus). Found 2026-11-24: #020106B showed as ready while it waited for the
   * customer's other orders, so the owner assigned "Pwede na ipadala".
   */
  shipHold: ShipHold | null;
  /** The same customer's other open orders (shipped together, still owing...). */
  otherOpenOrders: SiblingOrder[];
  /** Latest staff notes from the order's Activity & Notes, newest first (stamp = as written, PHT). */
  recentNotes: { text: string; actor: string; stamp: string }[];
  noteCount: number;
  /** Order lines, and how many of them aren't short (for "18 of 22 items ready"). */
  itemCount: number;
  /**
   * Not picked yet, and these items have negative stock (more promised than on
   * the shelf), so this order may be the one that comes up short. A warning,
   * not a report: the picker should check these first.
   */
  mayBeOs: { name: string; stock: number }[];
  readyCount: number;
  /** Customer is in a hurry (latest urgent/urgent_cleared event is urgent). */
  urgent: { note: string | null; byName: string | null; at: string } | null;
  /** Sales reserved incoming stock for this order (a replacement): pickers can't give its items to other orders. */
  reserved: { note: string | null; byName: string | null; at: string } | null;
  /** Sales answered OK to ship on a task about this order (owner, 2026-11-26): latest answer. */
  okToShip?: { byName: string | null; at: string } | null;
  /** Active send-today mark (latest send_today* event is a mark). */
  sendToday: SendTodayMark | null;
  /** The warehouse said it can't send this today (latest send_today* event, today only). */
  sendTodayBlock: SendTodayBlock | null;
}

export interface ScorePart {
  label: string;
  points: number;
}

export interface PriorityRow extends PriorityOrderInput {
  group: PriorityGroup;
  owner: PriorityOwner;
  step: PriorityStep;
  stepSince: string | null;
  dueAt: string | null;
  daysLate: number;
  daysSincePaid: number | null;
  score: number;
  scoreParts: ScorePart[];
}

export const STEP_LABELS: Record<PriorityStep, string> = {
  send_today: 'Send today — pick, pack & book before 2 PM',
  send_upload: 'Send today — packed, waiting for SPX upload',
  pick: 'Pick from shelf (Ready to pick)',
  move_to_processing: 'Paid & in stock — sales to set status to Processing',
  pack: 'Pack & book',
  book: 'Packed — book with SPX',
  decide: 'OS — sales to decide (wait, send the rest, or remove)',
  remove_item: 'Decided — sales to remove the item from the order (Edit order)',
  on_shelf: 'OS item is back on the shelf — re-pick it',
  buy: 'OS — to buy',
  not_on_shelf: 'Not enough on the shelf — buy it (on Need to Buy) or count the shelf',
  supplier_return: 'Waiting for supplier replacement — chase the supplier',
  in_transit: 'Bought — waiting for delivery',
  transit_late: 'Bought — delivery is late',
  arrived: 'Item arrived — re-pick & book',
  prep: 'Prep now — check stock before final payment',
  recheck: 'Status says OS but nothing is reported — re-pick to check',
  stale: 'No activity 30+ days — confirm with customer or cancel',
  hold: 'On hold',
  ship_hold: 'Not for shipping yet: sales is holding it',
  ship_hold_pack: 'Not for shipping yet: pack it while waiting',
  ship_later: 'Ships on a later date: not picked until 3 days before',
};

export const OWNER_LABELS: Record<PriorityOwner, string> = {
  warehouse: 'Warehouse',
  sales: 'Sales',
  buyer: 'Buyer',
  none: 'Waiting',
};

/** Which blocked item decides the order's next step, most urgent first. */
export const STATE_PRECEDENCE: MissingState[] = ['decide', 'remove_item', 'on_shelf', 'buy', 'not_on_shelf', 'supplier_return', 'transit_late', 'in_transit', 'arrived'];

export const STATE_OWNER: Record<MissingState, PriorityOwner> = {
  decide: 'sales',
  remove_item: 'sales',
  on_shelf: 'warehouse',
  buy: 'buyer',
  not_on_shelf: 'buyer',
  supplier_return: 'buyer',
  transit_late: 'buyer',
  in_transit: 'none',
  arrived: 'warehouse',
};

export const STATE_DAYS: Record<MissingState, number | null> = {
  decide: PRIORITY_RULES.decideDays,
  remove_item: PRIORITY_RULES.decideDays,
  on_shelf: PRIORITY_RULES.arrivedDays,
  buy: PRIORITY_RULES.buyDays,
  not_on_shelf: PRIORITY_RULES.buyDays,
  supplier_return: null, // due = supplier's replacement limit
  transit_late: null, // due = eta
  in_transit: null, // due = eta
  arrived: PRIORITY_RULES.arrivedDays,
};

/** Calendar date (YYYY-MM-DD) in Philippine time. */
export function phtDate(d: Date | string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(d));
}

/** Hour of the day (0-23) in Philippine time. */
export function phtHour(d: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', hour12: false }).format(d)) % 24;
}

/** "HH:MM" in Philippine time. */
export function phtClock(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}

/** Which day a new send-today mark lands on: today before the cutoff, else tomorrow (unless overridden). */
export function sendDateFor(now: Date, override: boolean): string {
  if (override || phtHour(now) < SEND_TODAY.cutoffHour) return phtDate(now);
  return phtDate(new Date(now.getTime() + DAY));
}

/** Pickup time on a send day, as an ISO timestamp. */
export function pickupAt(date: string): string {
  return new Date(`${date}T${String(SEND_TODAY.pickupHour).padStart(2, '0')}:00:00+08:00`).toISOString();
}

/** The reminder period we're in ('start' before the first reminder). Each period pops the reminder once. */
export function reminderSlot(now: Date): string {
  const clock = phtClock(now);
  return [...SEND_TODAY.reminders].reverse().find((r) => clock >= r) || 'start';
}

/** Bought-item state from its purchase line. */
export function transitState(eta: string | null, now: Date): MissingState {
  if (!eta) return 'in_transit';
  return phtDate(now) > phtDate(eta) ? 'transit_late' : 'in_transit';
}

function addDays(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * DAY).toISOString();
}

function earliest(dates: string[]): string | null {
  return dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
}

/** Whole days late, counting any part of a day past the deadline as one. */
function daysLateFor(dueAt: string | null, now: Date): number {
  if (!dueAt) return 0;
  const over = now.getTime() - new Date(dueAt).getTime();
  return over > 0 ? Math.ceil(over / DAY) : 0;
}

export function isHoldActive(hold: PriorityHold | null, now: Date): boolean {
  return !!hold && hold.until >= phtDate(now);
}

/** Statuses where a not-for-shipping note puts the order On hold. */
export const SHIP_HOLD_STATUSES = ['Packed', 'For Shipping'];
/** Picked, not packed: On hold too, but the warehouse still packs it. Not "Picked (with issue)": its OS lines still need work. */
export const SHIP_HOLD_PACK_STATUSES = ['Picked', 'Photo'];

function classify(o: PriorityOrderInput, now: Date) {
  if (o.status === 'On-Hold' || isHoldActive(o.hold, now)) {
    return { group: 'hold' as const, owner: 'none' as const, step: 'hold' as const, stepSince: null, dueAt: null };
  }

  if (o.sendToday && o.sendToday.date <= phtDate(now)) {
    const step = ['Packed', 'For Shipping'].includes(o.status) ? 'send_upload' as const : 'send_today' as const;
    return { group: 'send_today' as const, owner: 'warehouse' as const, step, stepSince: o.sendToday.at, dueAt: pickupAt(o.sendToday.date) };
  }

  // Ships on a later date and not picked yet (owner, 2026-11-25): we run lean,
  // so it waits until 3 days before and the shelf pieces go to other orders.
  if (isPickDeferred(o.shipHold?.detail, o.status, phtDate(now))) {
    return { group: 'hold' as const, owner: 'none' as const, step: 'ship_later' as const, stepSince: o.shipHold?.at || null, dueAt: null };
  }

  // Sales held it (waiting for the customer's other orders, payment, a date...):
  // not ready to send even if it's paid and packed. Only once picked: marking
  // for bus also sets the note on orders not picked yet, and those still need
  // picking.
  if (o.shipHold && SHIP_HOLD_STATUSES.includes(o.status)) {
    return { group: 'hold' as const, owner: 'none' as const, step: 'ship_hold' as const, stepSince: o.shipHold.at, dueAt: null };
  }
  // Picked but not packed yet (owner, 2026-11-25): found #ECB5662, paid and
  // waiting for the customer's other orders, 138 days "late" on Ready to pack.
  // It goes On hold too; the warehouse still packs it (no deadline), because
  // "Complete: OK to ship" waits for every order in the group to be packed.
  if (o.shipHold && SHIP_HOLD_PACK_STATUSES.includes(o.status)) {
    return { group: 'hold' as const, owner: 'warehouse' as const, step: 'ship_hold_pack' as const, stepSince: o.shipHold.at, dueAt: null };
  }

  // Missing items need someone to act (sales decides, buyer buys) even while the
  // customer is still paying, so they go to Waiting before "Prep now".
  // The status still says OS, but every report was closed (an edit, a re-pick).
  // Nobody knows if the item is there, so the warehouse re-picks to check.
  if (o.status === 'Picked (with issue)' && o.missing.length === 0) {
    const stepSince = o.lastActivityAt || o.paidAt || o.orderDate;
    return { group: 'waiting' as const, owner: 'warehouse' as const, step: 'recheck' as const, stepSince, dueAt: addDays(stepSince, PRIORITY_RULES.arrivedDays) };
  }

  if (!o.paidAt && o.missing.length === 0) {
    return { group: 'prep' as const, owner: 'warehouse' as const, step: 'prep' as const, stepSince: null, dueAt: null };
  }

  if (o.missing.length > 0) {
    const state = STATE_PRECEDENCE.find((s) => o.missing.some((m) => m.state === s))!;
    const items = o.missing.filter((m) => m.state === state);
    const stepSince = earliest(items.map((m) => m.since));
    const days = STATE_DAYS[state];
    const dueAt = days == null ? earliest(items.map((m) => m.eta).filter(Boolean) as string[]) : stepSince && addDays(stepSince, days);
    return { group: 'waiting' as const, owner: STATE_OWNER[state], step: state, stepSince, dueAt };
  }

  // Not reachable (unpaid orders without missing items returned as prep above); keeps the types honest.
  if (!o.paidAt) {
    return { group: 'prep' as const, owner: 'warehouse' as const, step: 'prep' as const, stepSince: null, dueAt: null };
  }

  if (['Packed', 'For Shipping'].includes(o.status)) {
    const stepSince = o.packedAt || o.paidAt;
    return { group: 'ready' as const, owner: 'warehouse' as const, step: 'book' as const, stepSince, dueAt: addDays(stepSince, PRIORITY_RULES.bookDays) };
  }

  if (o.status === 'Processing') {
    if (o.itemCount > 0) {
      return { group: 'ready_to_pick' as const, owner: 'warehouse' as const, step: 'pick' as const, stepSince: o.paidAt, dueAt: addDays(o.paidAt, PRIORITY_RULES.packDays) };
    }
    return { group: 'waiting' as const, owner: 'warehouse' as const, step: 'recheck' as const, stepSince: o.paidAt, dueAt: addDays(o.paidAt, PRIORITY_RULES.arrivedDays) };
  }

  if (['Pending Payment', 'Waiting for Stock'].includes(o.status)) {
    return { group: 'waiting' as const, owner: 'sales' as const, step: 'move_to_processing' as const, stepSince: o.paidAt, dueAt: addDays(o.paidAt, PRIORITY_RULES.decideDays) };
  }

  return { group: 'ready' as const, owner: 'warehouse' as const, step: 'pack' as const, stepSince: o.paidAt, dueAt: addDays(o.paidAt, PRIORITY_RULES.packDays) };
}

function scoreFor(o: PriorityOrderInput, daysLate: number, daysSincePaid: number | null): ScorePart[] {
  const p = PRIORITY_RULES.points;
  const parts: ScorePart[] = [];
  if (daysLate > 0) parts.push({ label: `${daysLate} day${daysLate === 1 ? '' : 's'} late on this step`, points: daysLate * p.perDayLate });
  const followUps = Math.min(o.followUps, p.maxFollowUps);
  if (followUps > 0) parts.push({ label: `Customer followed up ${o.followUps}×`, points: followUps * p.perFollowUp });
  if (daysSincePaid && daysSincePaid > 0) {
    const label = isFullyPaid(o) ? 'fully paid' : 'ordered';
    parts.push({ label: `${daysSincePaid} day${daysSincePaid === 1 ? '' : 's'} since ${label}`, points: daysSincePaid * p.perDayPaid });
  }
  if (o.urgent) parts.push({ label: 'Customer is in a hurry', points: p.urgent });
  if (isFullyPaid(o)) parts.push({ label: 'Fully paid', points: p.fullyPaid });
  if (o.totalAmount >= 20000) parts.push({ label: 'Order ₱20k+', points: p.value20k });
  else if (o.totalAmount >= 10000) parts.push({ label: 'Order ₱10k+', points: p.value10k });
  else if (o.totalAmount >= 5000) parts.push({ label: 'Order ₱5k+', points: p.value5k });
  if (o.itemCount >= p.bigOrderLines) parts.push({ label: `Big order (${o.itemCount} items)`, points: p.bigOrder });
  if (o.osRounds > 1) parts.push({ label: `Picked ${o.osRounds}× with OS`, points: (o.osRounds - 1) * p.perExtraOsRound });
  const borrowed = o.missing.filter((m) => m.borrowedFor).length;
  if (borrowed > 0) parts.push({ label: `Item borrowed for another order${borrowed > 1 ? ` (${borrowed})` : ''}`, points: borrowed * p.borrowedFrom });
  return parts;
}

/** Payment types we send before the customer has paid in full (COD on delivery, installments over time). */
export const SHIPS_BEFORE_PAID = ['COD', 'Installment'];
export function shipsBeforePaid(paymentMethod: string | null | undefined): boolean {
  return SHIPS_BEFORE_PAID.includes(paymentMethod || '');
}

/** Paid in full by the customer (COD pays on delivery, so it doesn't count). Insurance / shipping fee left on a lay-away doesn't count. */
export function isFullyPaid(o: Pick<PriorityOrderInput, 'paidAt' | 'paymentMethod' | 'balanceDue' | 'itemsPaid'>): boolean {
  return !!o.paidAt && o.paymentMethod !== 'COD' && (Number(o.balanceDue || 0) < 1 || !!o.itemsPaid);
}

/** Forgotten orders go to their own tab so they don't bury today's work. */
function isStale(o: PriorityOrderInput, c: ReturnType<typeof classify>, now: Date): boolean {
  if (c.group === 'send_today' || c.group === 'hold' || c.group === 'prep' || c.owner === 'none') return false;
  const last = o.lastActivityAt || o.orderDate;
  return now.getTime() - new Date(last).getTime() > PRIORITY_RULES.staleDays * DAY;
}

export function rankOrder(o: PriorityOrderInput, now: Date): PriorityRow {
  const classified = classify(o, now);
  const c = isStale(o, classified, now)
    ? { ...classified, group: 'stale' as const, owner: 'sales' as const, step: 'stale' as const }
    : classified;
  const daysLate = c.group === 'hold' ? 0 : daysLateFor(c.dueAt, now);
  const daysSincePaid = o.paidAt ? Math.floor((now.getTime() - new Date(o.paidAt).getTime()) / DAY) : null;
  const scoreParts = scoreFor(o, daysLate, daysSincePaid);
  const score = scoreParts.reduce((s, part) => s + part.points, 0);
  return { ...o, ...c, daysLate, daysSincePaid, score, scoreParts };
}

/**
 * Layers within every tab: urgent first, then fully paid, then the rest.
 * A paid customer has done their part, so they never wait behind an unpaid
 * order however late it is; points only order orders within a layer.
 */
export type PriorityLayer = 0 | 1 | 2;
export const LAYER_LABELS: Record<PriorityLayer, string> = {
  0: 'Urgent',
  1: 'Fully paid',
  2: 'Others (COD, installment and not yet fully paid)',
};

export function layerOf(row: Pick<PriorityRow, 'urgent' | 'paidAt' | 'paymentMethod' | 'balanceDue' | 'itemsPaid'>): PriorityLayer {
  if (row.urgent) return 0;
  return isFullyPaid(row) ? 1 : 2;
}

/** Layer first, then highest score; ties go to whoever has waited longest since payment. */
export function compareRows(a: PriorityRow, b: PriorityRow): number {
  const layer = layerOf(a) - layerOf(b);
  if (layer !== 0) return layer;
  if (b.score !== a.score) return b.score - a.score;
  return (a.paidAt || a.orderDate).localeCompare(b.paidAt || b.orderDate);
}
