import { round2 } from '@/lib/services/payments/order-payment-rules';
import type { OrderStatus } from '@/types/order.types';
import type {
  MergeCandidateOrder,
  MergePaymentMethod,
  MergeStageGroup,
  MergeValidationResult,
} from '@/types/order-merge.types';

export const UNPICKED_MERGE_STATUSES: readonly OrderStatus[] = [
  'Pending Payment',
  'Processing',
  'Waiting for Stock',
  'On-Hold',
];

export const PICKED_MERGE_STATUSES: readonly OrderStatus[] = [
  'Picked',
  'Picked (with issue)',
  'Photo',
  'Packed',
  'For Shipping',
];

export const MERGEABLE_ORDER_STATUSES: readonly OrderStatus[] = [
  ...UNPICKED_MERGE_STATUSES,
  ...PICKED_MERGE_STATUSES,
];

export const MERGE_PAYMENT_METHODS: readonly MergePaymentMethod[] = [
  'COD',
  'Lay-away',
  'Full Payment',
  'Installment',
];

export function stageGroupOfStatus(status: OrderStatus): MergeStageGroup | null {
  if (UNPICKED_MERGE_STATUSES.includes(status)) return 'unpicked';
  if (PICKED_MERGE_STATUSES.includes(status)) return 'picked';
  return null;
}

/**
 * Resolves the effective merge stage group for a candidate order.
 * An unpicked-status order (e.g. On-Hold) whose items are already packed/picked
 * belongs to the `picked` group so merging never inflates `shelf_stock`.
 */
export function stageGroupOfOrder(order: MergeCandidateOrder): MergeStageGroup | null {
  const base = stageGroupOfStatus(order.orderStatus);
  if (base === 'unpicked' && order.hasPackedItems) return 'picked';
  return base;
}

export function isOrderMergeableStatus(status: OrderStatus): boolean {
  return stageGroupOfStatus(status) !== null;
}

export function shortCodeOf(id: string): string {
  return id.substring(0, 7).toUpperCase();
}

export function formatPeso(n: number): string {
  return `₱${Number(n || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function extractBoxTrackingNumber(boxesConfig: unknown): string | null {
  if (!Array.isArray(boxesConfig)) return null;
  for (const box of boxesConfig) {
    if (box && typeof box === 'object') {
      const tn = (box as { tracking_number?: unknown }).tracking_number;
      if (typeof tn === 'string' && tn.trim() !== '') return tn.trim();
    }
  }
  return null;
}

export function hasBoxesConfigItems(boxesConfig: unknown): boolean {
  return Array.isArray(boxesConfig) && boxesConfig.length > 0;
}

export interface ReturnCaseMergeCheck {
  status?: string | null;
  source?: string | null;
  partial?: boolean | null;
  outcome?: string | null;
  outcome_done_at?: string | null;
  replacement_order_id?: string | null;
}

/**
 * Returns true if a return case should block merging.
 * Closed/cancelled cases never block; whole-order RTS resends that already ran
 * `outcome_done` (back in `For Shipping`) also do not block even if still open
 * for owner disposal of swapped-out damaged parts.
 */
export function isBlockingOpenReturn(r: ReturnCaseMergeCheck): boolean {
  const status = (r.status || 'open').toLowerCase();
  if (status === 'closed' || status === 'cancelled') return false;
  const completedWholeOrderReship =
    r.source === 'rts' &&
    !r.partial &&
    r.outcome === 'reship' &&
    Boolean(r.outcome_done_at) &&
    !r.replacement_order_id;
  return !completedWholeOrderReship;
}

/**
 * Picks a valid default selection of orders sharing one stage group
 * (`preferredOrderId`'s stage group if provided, otherwise the largest group).
 * Falls back to all candidate IDs if fewer than 2 orders share any group.
 */
export function pickDefaultStageSelection(
  candidates: MergeCandidateOrder[],
  preferredOrderId?: string
): string[] {
  if (candidates.length < 2) return candidates.map((c) => c.id);
  const preferred = preferredOrderId ? candidates.find((c) => c.id === preferredOrderId) : undefined;
  const preferredGroup = preferred ? stageGroupOfOrder(preferred) : null;

  if (preferredGroup) {
    const matching = candidates.filter((c) => stageGroupOfOrder(c) === preferredGroup);
    if (matching.length >= 2) return matching.map((c) => c.id);
    return candidates.map((c) => c.id);
  }

  const unpicked = candidates.filter((c) => stageGroupOfOrder(c) === 'unpicked');
  const picked = candidates.filter((c) => stageGroupOfOrder(c) === 'picked');
  if (picked.length >= 2 && picked.length >= unpicked.length) {
    return picked.map((c) => c.id);
  }
  if (unpicked.length >= 2) {
    return unpicked.map((c) => c.id);
  }
  return candidates.map((c) => c.id);
}

/**
 * Picks the surviving order ID by default: highest amount paid (capped at total),
 * tie-broken by earliest orderDate so the oldest/most-paid order stays intact.
 */
export function chooseDefaultTargetOrder(orders: MergeCandidateOrder[]): string {
  if (orders.length === 0) return '';
  const sorted = [...orders].sort((a, b) => {
    const aPaid = Math.min(Math.max(0, Number(a.amountPaid || 0)), Math.max(0, Number(a.totalAmount || 0)));
    const bPaid = Math.min(Math.max(0, Number(b.amountPaid || 0)), Math.max(0, Number(b.totalAmount || 0)));
    if (Math.abs(bPaid - aPaid) > 0.009) return bPaid - aPaid;
    const aTime = new Date(a.orderDate).getTime() || 0;
    const bTime = new Date(b.orderDate).getTime() || 0;
    if (aTime !== bTime) return aTime - bTime;
    return a.id.localeCompare(b.id);
  });
  return sorted[0].id;
}

/** Computes combined total, capped paid, and remaining balance across orders. */
export function computeMergedFinancials(orders: MergeCandidateOrder[]) {
  const combinedTotal = round2(
    orders.reduce((sum, o) => sum + Math.max(0, Number(o.totalAmount || 0)), 0)
  );
  const rawCappedPaid = round2(
    orders.reduce(
      (sum, o) =>
        sum + Math.min(Math.max(0, Number(o.amountPaid || 0)), Math.max(0, Number(o.totalAmount || 0))),
      0
    )
  );
  const combinedPaid = round2(Math.min(rawCappedPaid, combinedTotal));
  const combinedBalance = round2(Math.max(0, combinedTotal - combinedPaid));
  return { combinedTotal, combinedPaid, combinedBalance };
}

/**
 * Suggests the best payment method for the surviving order:
 * - Full Payment if remaining balance is <= ₱0.01
 * - COD if any order is COD and none is an unpaid Installment
 * - Otherwise target's payment method (falling back to COD if Pending).
 */
export function suggestMergedPaymentMethod(
  orders: MergeCandidateOrder[],
  combinedBalanceDue: number,
  targetOrderId?: string
): MergePaymentMethod {
  if (combinedBalanceDue <= 0.009) return 'Full Payment';
  const hasUnpaidInstallment = orders.some(
    (o) => o.paymentType === 'Installment' && Number(o.balanceDue || 0) > 0.009
  );
  if (hasUnpaidInstallment) return 'Installment';
  if (orders.some((o) => o.paymentType === 'COD')) return 'COD';

  const target = orders.find((o) => o.id === targetOrderId) || orders[0];
  if (
    target &&
    (target.paymentType === 'COD' ||
      target.paymentType === 'Lay-away' ||
      target.paymentType === 'Full Payment' ||
      target.paymentType === 'Installment')
  ) {
    return target.paymentType === 'Full Payment' ? 'COD' : target.paymentType;
  }
  return 'COD';
}

export function computeMergedPreviewStatus(
  orders: MergeCandidateOrder[],
  stageGroup: MergeStageGroup
): OrderStatus {
  if (stageGroup === 'unpicked') {
    if (orders.every((o) => o.orderStatus === 'Pending Payment')) return 'Pending Payment';
    if (orders.every((o) => o.orderStatus === 'Waiting for Stock')) return 'Waiting for Stock';
    return 'Processing';
  }
  if (orders.some((o) => o.orderStatus === 'Picked (with issue)' || o.hasOpenIssues)) {
    return 'Picked (with issue)';
  }
  if (orders.some((o) => o.orderStatus === 'Picked')) {
    return 'Picked';
  }
  return 'Photo';
}

/** Validates whether a list of candidate orders can be merged together. */
export function validateOrdersForMerge(
  orders: MergeCandidateOrder[],
  targetOrderId?: string
): MergeValidationResult {
  const errors: string[] = [];
  const { combinedTotal, combinedPaid, combinedBalance } = computeMergedFinancials(orders);
  const hasInstallmentOrder = orders.some((o) => o.paymentType === 'Installment');
  const combinedShippingFee = round2(
    orders.reduce((sum, o) => sum + Math.max(0, Number(o.shippingFee || 0)), 0)
  );
  const hasDoubleShippingFee = orders.filter((o) => Number(o.shippingFee || 0) > 0.009).length >= 2;

  const targetOrder = orders.find((o) => o.id === targetOrderId);
  const installmentSource = orders.find(
    (o) => o.paymentType === 'Installment' && Number(o.installmentMonths || 0) > 0
  );
  const anyWithMonths = orders.find((o) => Number(o.installmentMonths || 0) > 0);
  const defaultInstallmentMonths =
    (targetOrder && Number(targetOrder.installmentMonths || 0) > 0
      ? Number(targetOrder.installmentMonths)
      : null) ??
    (installmentSource ? Number(installmentSource.installmentMonths) : null) ??
    (anyWithMonths ? Number(anyWithMonths.installmentMonths) : null) ??
    3;

  if (orders.length < 2) {
    errors.push('Select at least 2 orders to merge.');
  }

  const customerIds = new Set(orders.map((o) => o.customerId).filter(Boolean));
  if (customerIds.size > 1) {
    errors.push('All selected orders must belong to the same customer.');
  } else if (orders.some((o) => !o.customerId)) {
    errors.push('One or more selected orders have no customer linked.');
  }

  const tracked = orders.filter((o) => Boolean(o.trackingNumber && o.trackingNumber.trim() !== ''));
  if (tracked.length > 0) {
    errors.push(
      `Orders with a tracking number cannot be merged (${tracked.map((o) => `#${shortCodeOf(o.id)}`).join(', ')}).`
    );
  }

  const partialPacked = orders.filter((o) => o.hasPartiallyPackedItems);
  for (const o of partialPacked) {
    errors.push(
      `Order #${shortCodeOf(o.id)} is ${o.orderStatus} with partially packed items. Move it to Picked/Photo first.`
    );
  }

  const groups = new Set<MergeStageGroup>();
  const nonMergeable: MergeCandidateOrder[] = [];
  for (const o of orders) {
    const g = stageGroupOfOrder(o);
    if (!g) nonMergeable.push(o);
    else groups.add(g);
  }

  if (nonMergeable.length > 0) {
    errors.push(
      `Only pre-shipping orders can be merged (${nonMergeable
        .map((o) => `#${shortCodeOf(o.id)}: ${o.orderStatus}`)
        .join(', ')}).`
    );
  }

  if (groups.size > 1) {
    errors.push(
      'Cannot mix unpicked orders (Pending/Processing) with already-picked or packed orders. Pick the unpicked order first or merge within the same stage.'
    );
  }

  const stageGroup: MergeStageGroup | null = groups.size === 1 ? Array.from(groups)[0] : null;
  const previewStatus = stageGroup && errors.length === 0 ? computeMergedPreviewStatus(orders, stageGroup) : null;
  const revertedFromPacked = orders.some(
    (o) =>
      o.orderStatus === 'Packed' ||
      o.orderStatus === 'For Shipping' ||
      Boolean(o.hasBoxesConfig) ||
      Boolean(o.hasPackedItems) ||
      Boolean(o.hasPackedMetadata)
  );
  const hasOnHoldRelease = stageGroup === 'unpicked' && orders.some((o) => o.orderStatus === 'On-Hold');
  const normalizedShippingTypes = orders.map((o) =>
    (o.shippingPaymentType || '').trim().toLowerCase()
  );
  const hasFreeShippingOrder = normalizedShippingTypes.some((t) => t === 'free shipping');
  const nonEmptyShippingTypes = new Set(normalizedShippingTypes.filter(Boolean));
  const hasMixedShippingPaymentType =
    (hasFreeShippingOrder && normalizedShippingTypes.some((t) => t !== 'free shipping')) ||
    nonEmptyShippingTypes.size > 1;
  const suggestedPaymentMethod = suggestMergedPaymentMethod(orders, combinedBalance, targetOrderId);

  return {
    ok: errors.length === 0,
    errors,
    stageGroup,
    previewStatus,
    revertedFromPacked,
    suggestedPaymentMethod,
    combinedTotal,
    combinedPaid,
    combinedBalance,
    hasInstallmentOrder,
    hasDoubleShippingFee,
    combinedShippingFee,
    hasOnHoldRelease,
    hasFreeShippingOrder,
    hasMixedShippingPaymentType,
    defaultInstallmentMonths,
  };
}
