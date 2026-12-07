import { extractCourierWaybills } from './tracking-validation';

/** Order statuses that mean the customer already has the parcel. */
export const DELIVERED_STATUSES = new Set(['Delivered', 'Completed', 'Payment Received (COD)']);

/**
 * Courier sync rows that must not change the order (found 2026-12-07, return #52,
 * #B3B3663): a rebooked order keeps its old waybill in tracking_number, and the
 * courier file can still list that old waybill as "Returned" after the new one
 * was delivered. Sync matches rows by order #, so the old row turned a delivered
 * order back into Returned and opened a courier-return case.
 *
 * Returns why the row is skipped, or null when it may be applied.
 */
export function staleCourierRowReason(
  order: { id: string; status: string | null; tracking_number: string | null },
  systemStatus: string,
  rawTracking: string,
  deliveredInFile: Set<string>
): string | null {
  if (systemStatus === 'Completed') return null;

  // Never move a delivered order back (to Returned, Shipped, For Pick-up...).
  // A parcel that comes back after delivery is a customer return: log it on Returns.
  if (order.status && DELIVERED_STATUSES.has(order.status)) {
    return `Already ${order.status}: courier says "${systemStatus}", not applied (likely an old waybill of a rebooked order). If the customer sent it back, log it on Returns under "Customer".`;
  }

  if (systemStatus !== 'Returned') return null;

  // The same file says another waybill of this order was delivered.
  if (deliveredInFile.has(order.id)) {
    return 'Another waybill of this order was delivered in this file: the "Returned" row (old waybill) was not applied.';
  }

  // The returned waybill was replaced: a newer waybill comes after it on the order.
  const incoming = extractCourierWaybills(rawTracking);
  const onOrder = extractCourierWaybills(order.tracking_number);
  const idx = Math.max(...incoming.map((w) => onOrder.indexOf(w)), -1);
  if (idx !== -1 && idx < onOrder.length - 1) {
    return `Waybill ${onOrder[idx]} was rebooked as ${onOrder[onOrder.length - 1]}: the old waybill's "Returned" was not applied.`;
  }
  return null;
}
