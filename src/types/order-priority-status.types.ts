import type { MissingItem, PriorityOwner, PriorityStep } from '@/lib/priority/priority-rules';

export interface OrderMissingItemStatus extends MissingItem {
  /** Live physical shelf stock from products.shelf_stock via shelfNumberOf(). */
  shelfStock: number;
  /** True when live shelf stock is enough to cover the missing qty (shelfStock >= qty). */
  hasEnoughShelfStock: boolean;
  /** True when live shelf stock > 0 but less than the missing qty. */
  hasPartialShelfStock: boolean;
  /** The shelf has pieces, but paid/older orders get them first (not this item). */
  shelfForOthers?: boolean;
}

export interface OrderPriorityIssueContext {
  orderId: string;
  orderStatus: string;
  step: PriorityStep | null;
  owner: PriorityOwner | null;
  dueAt: string | null;
  daysLate: number;
  missing: OrderMissingItemStatus[];
  eventsReady: boolean;
  canDecide: boolean;
}
