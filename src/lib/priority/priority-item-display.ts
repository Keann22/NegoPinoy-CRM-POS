import { phtDate, type MissingState, type PriorityOwner } from '@/lib/priority/priority-rules';
import type { OrderMissingItemStatus } from '@/types';

/** Plain-English status labels for missing/OS items, matching the Priority List. */
export const MISSING_STATE_LABELS: Record<MissingState, string> = {
  decide: 'OS — waiting for sales to decide',
  remove_item: 'Remove it from the order',
  on_shelf: 'Back on shelf — re-pick',
  buy: 'To buy',
  not_on_shelf: 'Not on the shelf',
  supplier_return: 'Supplier owes a replacement',
  in_transit: 'Bought',
  transit_late: 'Bought — late',
  arrived: 'Arrived',
};

/** Badge classes for each MissingState pill. */
export const MISSING_STATE_BADGE_STYLE: Record<MissingState, string> = {
  decide: 'bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-950 dark:text-orange-200 dark:border-orange-800',
  remove_item: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950 dark:text-purple-200 dark:border-purple-800',
  on_shelf: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-800',
  buy: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-800',
  not_on_shelf: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-800',
  supplier_return: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-800',
  in_transit: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950 dark:text-blue-200 dark:border-blue-800',
  transit_late: 'bg-red-100 text-red-800 border-red-300 dark:bg-red-950 dark:text-red-200 dark:border-red-800',
  arrived: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-800',
};

/** Pill classes for PriorityOwner (Warehouse / Sales / Buyer / Waiting). */
export const PRIORITY_OWNER_STYLE: Record<PriorityOwner, string> = {
  warehouse: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
  sales: 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-200',
  buyer: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  none: 'bg-muted text-muted-foreground',
};

/** Formats an ISO timestamp as a short Manila date, e.g. "Dec 4". */
export function shortPhtMonthDay(iso: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
  }).format(new Date(iso));
}

/** Formats the order-level due/late indicator for the Priority banner. */
export function formatPriorityDueBadge(
  dueAt: string | null,
  daysLate: number,
  now = new Date()
): { text: string; tone: 'late' | 'today' | 'ok' } | null {
  if (!dueAt) return null;
  if (daysLate > 0) return { text: `Late ${daysLate}d`, tone: 'late' };
  const today = phtDate(now);
  if (phtDate(dueAt) <= today) return { text: 'Due today', tone: 'today' };
  const days = Math.ceil((new Date(dueAt).getTime() - now.getTime()) / 86400000);
  return { text: `Due in ${days}d`, tone: 'ok' };
}

/** Formats a MissingItem's state + date/ETA/stage into a concise label. */
export function formatMissingStateDetail(m: Pick<OrderMissingItemStatus, 'state' | 'since' | 'eta' | 'stageLabel'>): string {
  const base = MISSING_STATE_LABELS[m.state];
  if (m.state === 'decide') return `${base} · since ${shortPhtMonthDay(m.since)}`;
  if ((m.state === 'in_transit' || m.state === 'transit_late') && m.eta) {
    return `${base} · ETA ${shortPhtMonthDay(m.eta)}${m.stageLabel ? ` (${m.stageLabel})` : ''}`;
  }
  if (m.state === 'supplier_return') {
    const due = m.eta ? ` · due ${shortPhtMonthDay(m.eta)}` : '';
    return `${base}${due}${m.stageLabel ? ` (${m.stageLabel})` : ''}`;
  }
  if (m.state === 'arrived') return `${base} ${shortPhtMonthDay(m.since)}`;
  return base;
}

type ShelfBadgeItem = Pick<OrderMissingItemStatus, 'qty' | 'shelfStock' | 'hasEnoughShelfStock' | 'hasPartialShelfStock' | 'shelfForOthers'>;

/** The "N on shelf" pill: pieces on the shelf, or that paid/older orders get them first. */
export function shelfBadgeText(m: ShelfBadgeItem): string {
  if (m.shelfForOthers) return `${m.shelfStock} on shelf, for paid/older orders first`;
  if (m.hasEnoughShelfStock) return `Has stock (${m.shelfStock} on shelf)`;
  if (m.hasPartialShelfStock) return `${m.shelfStock} of ${m.qty} on shelf`;
  return '0 on shelf';
}

export function shelfBadgeClass(m: ShelfBadgeItem): string {
  if (m.shelfForOthers) return 'text-muted-foreground';
  if (m.hasEnoughShelfStock) return 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200';
  if (m.hasPartialShelfStock) return 'border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-800 dark:bg-teal-950 dark:text-teal-200';
  return 'text-muted-foreground';
}

/**
 * Matches Priority missing entries to an enriched order item by direct productId
 * OR by any open component issue on a set/bundle, deduplicated by productId.
 */
export function matchMissingForOrderItem(
  item: { productId?: string | null; issues?: Array<{ product_id: string | null }> },
  missing: OrderMissingItemStatus[]
): OrderMissingItemStatus[] {
  if (!missing.length) return [];
  const issueProductIds = new Set(
    (item.issues || []).map((iss) => iss.product_id).filter((id): id is string => Boolean(id))
  );
  const seen = new Set<string>();
  const matched: OrderMissingItemStatus[] = [];
  for (const m of missing) {
    if (seen.has(m.productId)) continue;
    if (m.productId === item.productId || issueProductIds.has(m.productId)) {
      seen.add(m.productId);
      matched.push(m);
    }
  }
  return matched;
}
