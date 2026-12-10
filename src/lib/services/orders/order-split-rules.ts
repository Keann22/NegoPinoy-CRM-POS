import { round2 } from '@/lib/services/payments/order-payment-rules';
import type {
  SplitItemSelection,
  SplitSaleType,
  SplitShippingDetails,
  SplitSourceItem,
  SplitSourceMoney,
} from '@/types/order-split.types';

// Pure rules for Split Items. The database function public.split_order
// (scripts/migrations/2026-12-10_split_order.sql) is the source of truth; this preview
// mirrors its math so the dialog shows what will be saved.

export const SPLIT_UNPICKED_STATUSES = ['Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold'] as const;
export const SPLIT_PICKED_STATUSES = ['Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping'] as const;
export const SPLIT_SALE_TYPES: readonly SplitSaleType[] = ['COD', 'Lay-away', 'Full Payment', 'Installment'];

export function isOrderSplittableStatus(status: string): boolean {
  return (
    (SPLIT_UNPICKED_STATUSES as readonly string[]).includes(status) ||
    (SPLIT_PICKED_STATUSES as readonly string[]).includes(status)
  );
}

export function isSplitSaleType(v: unknown): v is SplitSaleType {
  return typeof v === 'string' && (SPLIT_SALE_TYPES as readonly string[]).includes(v);
}

/** Store credit used when the order was made: its total is lower than its items + fees. */
export function creditAppliedOf(m: SplitSourceMoney): number {
  const gap = round2(m.subtotal - m.totalDiscount + m.insuranceFee + m.shippingFee - m.totalAmount);
  return gap >= 0.01 ? gap : 0;
}

/** Address in the shape orders.shipping_address uses (street_address, postal_code, address_line...). */
export function toShippingAddressJson(s: SplitShippingDetails): Record<string, string> {
  const street = s.street.trim();
  const parts = [street, s.barangay, s.city, s.province, s.region].map((x) => (x || '').trim()).filter(Boolean);
  const postal = (s.postalCode || '').trim();
  return {
    street_address: street,
    barangay: s.barangay.trim(),
    city: s.city.trim(),
    province: s.province.trim(),
    region: (s.region || '').trim(),
    postal_code: postal,
    address_line: `${parts.join(', ')}${postal ? ` ${postal}` : ''}`,
  };
}

/** Error text when a different address was ticked but is incomplete, else null. */
export function shippingDetailsError(s: SplitShippingDetails | undefined): string | null {
  if (!s) return null;
  const missing = [
    ['recipient name', s.name],
    ['phone', s.phone],
    ['street', s.street],
    ['barangay', s.barangay],
    ['city', s.city],
    ['province', s.province],
  ]
    .filter(([, v]) => !String(v || '').trim())
    .map(([k]) => k);
  return missing.length ? `Fill in the new address: ${missing.join(', ')}.` : null;
}

export interface SplitPreviewInput {
  sourceItems: SplitSourceItem[];
  selections: SplitItemSelection[];
  includeInsurance: boolean;
  source: SplitSourceMoney;
  /** Amount to move; undefined = the suggested amount (the paid share follows the items). */
  requestedMoveAmount?: number;
}

export interface SplitPreviewResult {
  valid: boolean;
  error?: string;
  movedPieceCount: number;
  remainingPieceCount: number;
  newSubtotal: number;
  newDiscount: number;
  newInsuranceFee: number;
  newTotal: number;
  remainingTotal: number;
  creditApplied: number;
  /** Payment that may move: at most what was paid and what the new order costs. */
  maxMove: number;
  /** Payment that must move: what stays paid can't be more than what stays owed. */
  minMove: number;
  /** What the dialog fills in (default): as much of the new order as is paid, at least the minimum. */
  suggestedMove: number;
  movedPaymentAmount: number;
  newBalanceDue: number;
  remainingAmountPaid: number;
  remainingBalanceDue: number;
  /** Paid beyond both orders' totals: goes to the customer's store credit. */
  storeCreditAdded: number;
}

export function computeSplitPreview(input: SplitPreviewInput): SplitPreviewResult {
  const qtyById = new Map<string, number>();
  for (const sel of input.selections) {
    const q = Math.floor(Number(sel.quantity) || 0);
    if (!sel.orderItemId || q <= 0) continue;
    qtyById.set(sel.orderItemId, (qtyById.get(sel.orderItemId) || 0) + q);
  }

  let movedPieceCount = 0;
  let remainingPieceCount = 0;
  let newSubtotal = 0;
  let newDiscount = 0;
  let remSubtotal = 0;
  let remDiscount = 0;
  let error: string | undefined;

  for (const item of input.sourceItems) {
    const moveQty = qtyById.get(item.id) || 0;
    if (moveQty > item.quantity) {
      error = `Only ${item.quantity} of "${item.productName}" are on the order.`;
      break;
    }
    const stayQty = item.quantity - moveQty;
    movedPieceCount += moveQty;
    remainingPieceCount += stayQty;
    newSubtotal += item.unitPrice * moveQty;
    newDiscount += item.discount * moveQty;
    remSubtotal += item.unitPrice * stayQty;
    remDiscount += item.discount * stayQty;
  }

  if (!error && movedPieceCount === 0) error = 'Pick at least 1 item to move to the new order.';
  if (!error && remainingPieceCount === 0) {
    error = 'At least 1 item must stay on the original order. To move everything, edit the order instead.';
  }

  const src = input.source;
  const wholeOrderDiscount = round2(src.totalDiscount - (newDiscount + remDiscount));
  if (!error && Math.abs(wholeOrderDiscount) > 0.5) {
    error = `This order has a ₱${wholeOrderDiscount.toFixed(2)} discount on the whole order (not on its items), so it can't be split without losing it. Ask the owners.`;
  }
  const creditApplied = creditAppliedOf(src);
  const newNet = Math.max(0, round2(round2(newSubtotal) - round2(newDiscount)));
  const newInsuranceFee = input.includeInsurance ? round2(newNet * 0.01) : 0;
  const newTotal = round2(newNet + newInsuranceFee);

  const remNet = Math.max(0, round2(round2(remSubtotal) - round2(remDiscount)));
  const remIns = src.insuranceFee > 0 ? round2(remNet * 0.01) : 0;
  const remainingTotal = round2(remNet + remIns + src.shippingFee - creditApplied);
  if (!error && remainingTotal < 0) {
    error = `Store credit of ₱${creditApplied.toFixed(2)} was used on this order, more than what would stay on it. Move fewer items.`;
  }

  const paid = Math.max(0, round2(src.amountPaid));
  if (!error && src.backedPaid !== undefined && paid > src.backedPaid + 1) {
    error = `This order shows ₱${paid.toFixed(2)} paid but its payments add up to ₱${src.backedPaid.toFixed(2)}. Fix the payments first (Payment & Remittance Audit → Unlogged Paid).`;
  }
  // Only the item part of payments can move (a payment's SF / penalty part stays).
  const movable = src.movablePaid ?? Number.POSITIVE_INFINITY;
  const maxMove = round2(Math.min(paid, newTotal, movable));
  const minMove = round2(Math.min(maxMove, Math.max(0, paid - Math.max(0, remainingTotal))));
  const suggestedMove = round2(Math.max(minMove, Math.min(maxMove, paid > 0 ? newTotal : 0)));
  // Default: the paid share follows the items (a lay-away's "pauna" ships paid, not as a
  // ₱0 lay-away the warehouse won't pick, or COD the rider collects again).
  const requested = input.requestedMoveAmount === undefined ? suggestedMove : input.requestedMoveAmount;
  if (!error && !Number.isFinite(requested)) {
    error = 'Enter how much of the payment to move.';
  }
  const move = round2(Number.isFinite(requested) ? requested : suggestedMove);

  if (!error && (move < 0 || move > maxMove + 0.009)) error = `You can move up to ₱${maxMove.toFixed(2)} of the payment.`;
  if (!error && move < minMove - 0.009) {
    error = `Move at least ₱${minMove.toFixed(2)}: what stays only costs ₱${remainingTotal.toFixed(2)}.`;
  }

  const movedPaymentAmount = round2(Math.min(Math.max(0, move), maxMove));
  const remPaidRaw = round2(paid - movedPaymentAmount);
  const storeCreditAdded = round2(Math.max(0, remPaidRaw - Math.max(0, remainingTotal)));
  const remainingAmountPaid = round2(Math.min(remPaidRaw, Math.max(0, remainingTotal)));

  return {
    valid: !error,
    error,
    movedPieceCount,
    remainingPieceCount,
    newSubtotal: round2(newSubtotal),
    newDiscount: round2(newDiscount),
    newInsuranceFee,
    newTotal,
    remainingTotal,
    creditApplied,
    maxMove,
    minMove,
    suggestedMove,
    movedPaymentAmount,
    newBalanceDue: round2(Math.max(0, newTotal - movedPaymentAmount)),
    remainingAmountPaid,
    remainingBalanceDue: round2(Math.max(0, remainingTotal - remainingAmountPaid)),
    storeCreditAdded,
  };
}
