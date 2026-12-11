import { layawayItemsPaid } from '@/lib/services/procurement-demand-service';
import type { PickByProductKind, PickFinishExpected } from '@/types/picker-by-product.types';

/*
 * Who can be picked, shared by Ready to Pick and Picker → Find by product
 * (no database here: unit-tested in scripts/tests/picker-by-product-rules.test.ts).
 *
 * - Lay-aways still being paid aren't picked until 90% paid, or until the items are
 *   paid (insurance and SF don't count: owner, 2026-11-04).
 * - A "ship on a date" hold and an unanswered "Don't pick yet" question park the order.
 * - Other holds (ship with other orders, waiting for payment...) don't stop picking:
 *   the warehouse packs it while it waits (owner, 2026-11-25), as on Ready to Pick.
 * - Find by product only offers one tap when it finishes the order: a Processing order
 *   whose only line is this product, or a Picked (with issue) order whose only missing
 *   item is this product (owner, 2026-12-12). Partly picked Processing orders break with
 *   Edit Order, Merge and Split, so anything else opens in the Picker.
 */

export const MIN_LAYAWAY_PAID_RATIO = 0.9;
export const PICKED_WITH_ISSUE = 'Picked (with issue)';
export const PICKABLE_STATUSES = ['Processing', PICKED_WITH_ISSUE];
/** Open orders that are not picked yet but can't be picked now. */
export const NOT_READY_STATUSES = ['Pending Payment', 'Waiting for Stock', 'On-Hold'];

export interface PayFields {
  payment_method?: string | null;
  total_amount?: number | null;
  subtotal?: number | null;
  total_discount?: number | null;
  amount_paid?: number | null;
  balance_due?: number | null;
}

export function paidRatioOf(o: PayFields): number {
  const total = Number(o.total_amount || 0);
  if (total <= 0) return 0;
  return Number(o.amount_paid || 0) / total;
}

export function isOrderPaid(o: PayFields): boolean {
  if (o.balance_due != null && Number(o.balance_due) < 1) return true;
  return o.payment_method === 'Lay-away' && layawayItemsPaid(o);
}

/** Lay-aways under 90% paid (items not paid yet) aren't picked; everything else is. */
export function isEligibleOrder(o: PayFields): boolean {
  if (o.payment_method !== 'Lay-away') return true;
  if (isOrderPaid(o)) return true;
  return paidRatioOf(o) >= MIN_LAYAWAY_PAID_RATIO;
}

export type RecipeComp = { componentId: string; qtyPerBundle: number };

export function parseRecipe(recipe: unknown): RecipeComp[] {
  if (!Array.isArray(recipe)) return [];
  return recipe
    .map((c: { productId?: unknown; component_id?: unknown; quantity?: unknown }) => ({
      componentId: String(c?.productId || c?.component_id || ''),
      qtyPerBundle: Math.max(1, Number(c?.quantity) || 1),
    }))
    .filter((c) => c.componentId.length > 0);
}

export interface ClassifyLine {
  id: string;
  productId: string | null;
  quantity: number;
  isPacked: boolean;
  /** Set (bundle) parts; empty for a plain product. */
  components: RecipeComp[];
}

/** Open order_issues of issue_type 'order' (direct messages never have an order). */
export interface ClassifyIssue {
  id: string;
  productId: string | null;
  outOfStockQty: number | null;
}

export interface ClassifyOrder extends PayFields {
  id: string;
  status: string;
}

export interface ClassifyInput {
  order: ClassifyOrder;
  lines: ClassifyLine[];
  issues: ClassifyIssue[];
  productId: string;
  /** "Ship on a date" hold still too early to pick. */
  shipLater?: { shipOn: string; pickFrom: string } | null;
  /** Unanswered "Don't pick yet" question to sales. */
  askedSales?: { label: string } | null;
  /** Formats a YYYY-MM-DD date for the reason text. */
  formatDate?: (ymd: string) => string;
}

export interface ClassifyResult {
  kind: PickByProductKind;
  need: number;
  reason: string | null;
  expected: PickFinishExpected | null;
}

/** Pieces of the product the unpicked lines still need (sets count by recipe). */
export function unpickedNeedFor(lines: ClassifyLine[], productId: string): number {
  let need = 0;
  for (const l of lines) {
    if (l.isPacked || !l.productId) continue;
    if (l.components.length > 0) {
      const comp = l.components.find((c) => c.componentId === productId);
      if (comp) need += l.quantity * comp.qtyPerBundle;
    } else if (l.productId === productId) {
      need += l.quantity;
    }
  }
  return need;
}

/** Missing pieces of the product on a Picked (with issue) order (largest open report, 0 read as 1). */
export function missingNeedFor(issues: ClassifyIssue[], productId: string): number {
  const qtys = issues.filter((i) => i.productId === productId).map((i) => Math.max(1, Number(i.outOfStockQty) || 0));
  return qtys.length > 0 ? Math.max(...qtys) : 0;
}

const STATUS_REASON: Record<string, string> = {
  'Pending Payment': 'Pending Payment',
  'Waiting for Stock': 'Waiting for Stock (sales sets it to Processing first)',
  'On-Hold': 'On hold',
};

/**
 * Where one order stands for one product. null = the order doesn't need this product
 * from the shelf any more (already picked, or not on the order).
 */
export function classifyOrderForProduct(input: ClassifyInput): ClassifyResult | null {
  const { order, lines, issues, productId } = input;
  const fmt = input.formatDate || ((d: string) => d);
  const picked = order.status === PICKED_WITH_ISSUE;
  const need = picked ? missingNeedFor(issues, productId) : unpickedNeedFor(lines, productId);
  if (need <= 0) return null;

  const notReady = (reason: string): ClassifyResult => ({ kind: 'not_ready', need, reason, expected: null });
  if (!picked && order.status !== 'Processing') return notReady(STATUS_REASON[order.status] || order.status);
  if (!isEligibleOrder(order)) {
    const pct = Math.min(99, Math.floor(paidRatioOf(order) * 100));
    return notReady(`Lay-away · ${pct}% paid (picked from 90%)`);
  }
  if (input.shipLater) return notReady(`Ships ${fmt(input.shipLater.shipOn)} (pick from ${fmt(input.shipLater.pickFrom)})`);
  if (input.askedSales) return notReady(`Don't pick yet: ${input.askedSales.label} (waiting for sales)`);

  const open = (reason: string): ClassifyResult => ({ kind: 'open_in_picker', need, reason, expected: null });
  if (picked) {
    const mine = issues.filter((i) => i.productId === productId);
    if (issues.some((i) => !i.productId)) return open('Has an order-level issue');
    if (mine.length < issues.length) return open('Other items are still missing');
    return {
      kind: 'finish_now', need, reason: null,
      expected: { status: order.status, lineIds: [], qty: need, issueIds: mine.map((i) => i.id).sort() },
    };
  }

  if (lines.length !== 1) return open(`${lines.length} items on the order`);
  const line = lines[0];
  if (line.components.length > 0) return open('Part of a set: check every part');
  if (issues.length > 0) return open('Has an open issue');
  return {
    kind: 'finish_now', need, reason: null,
    expected: { status: order.status, lineIds: [line.id], qty: line.quantity, issueIds: [] },
  };
}

export interface PriorityKey {
  id: string;
  sendToday: boolean;
  okToShip: boolean;
  urgent: boolean;
  paid: boolean;
  orderDate: string;
}

/**
 * Find by product list order (owner, 2026-12-12): Send today first, then OK to ship /
 * Urgent, then paid, then oldest. Ready to Pick / Priority List shelf sharing stays
 * paid first, then oldest.
 */
export function compareFinishPriority(a: PriorityKey, b: PriorityKey): number {
  const tier = (k: PriorityKey) => (k.sendToday ? 0 : k.okToShip || k.urgent ? 1 : 2);
  const t = tier(a) - tier(b);
  if (t !== 0) return t;
  if (a.paid !== b.paid) return a.paid ? -1 : 1;
  const byDate = a.orderDate.localeCompare(b.orderDate);
  return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
}

/** Same sorted ids and the same qty: nothing changed since the list was loaded. */
export function sameExpected(a: PickFinishExpected, b: PickFinishExpected): boolean {
  const ids = (x: string[]) => [...x].sort().join(',');
  return a.status === b.status && a.qty === b.qty && ids(a.lineIds) === ids(b.lineIds) && ids(a.issueIds) === ids(b.issueIds);
}
