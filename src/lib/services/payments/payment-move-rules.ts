import { round2 } from '@/lib/services/payments/order-payment-rules';
import type { MovePaymentSourceInfo, MovePaymentTargetOrder } from '@/types/payment-move.types';

export const MOVE_PAYMENT_SOURCE_STATUSES = [
  'Pending Payment',
  'Processing',
  'Waiting for Stock',
  'On-Hold',
  'Picked',
  'Picked (with issue)',
  'Photo',
  'Packed',
  'For Shipping',
] as const;

export const MOVE_PAYMENT_BLOCKED_TARGET_STATUSES = [
  'Cancelled',
  'Returned',
  'Completed',
  'Payment Received (COD)',
] as const;

export function isMovePaymentSourceStatus(status: string): boolean {
  return (MOVE_PAYMENT_SOURCE_STATUSES as readonly string[]).includes(status);
}

export function isMovePaymentTargetStatus(status: string): boolean {
  return !(MOVE_PAYMENT_BLOCKED_TARGET_STATUSES as readonly string[]).includes(status);
}

/** Movable item portion of a payment row (excludes SPX COD Remittance and fee-tagged amounts). */
export function movablePaymentPart(p: {
  amount: number | string | null;
  payment_method?: string | null;
  fee_type?: string | null;
  fee_amount?: number | string | null;
}): number {
  if ((p.payment_method || '') === 'SPX COD Remittance') return 0;
  const amount = Number(p.amount || 0);
  const fee = Number(p.fee_amount || 0);
  if (p.fee_type && fee <= 0) return 0;
  return Math.max(0, round2(amount - fee));
}

export interface MovePaymentPreviewInput {
  source: MovePaymentSourceInfo;
  target: MovePaymentTargetOrder | null;
  requestedAmount?: number;
  switchCodToFullPayment?: boolean;
}

export interface MovePaymentPreviewResult {
  valid: boolean;
  error?: string;
  maxMove: number;
  suggestedMove: number;
  moveAmount: number;
  newSourcePaid: number;
  newSourceBalance: number;
  newTargetPaid: number;
  newTargetBalance: number;
  canOfferCodSwitch: boolean;
  effectiveTargetPaymentMethod: string;
  willResetSourceShippingVerified: boolean;
  sourceLayawayDropsBelow90: boolean;
  targetHasTrackingWarning: boolean;
  targetIsShippedWarning: boolean;
}

export function computeMovePaymentPreview(input: MovePaymentPreviewInput): MovePaymentPreviewResult {
  const { source, target } = input;
  const srcPaid = Math.max(0, round2(source.amountPaid));
  const srcMovable = Math.max(0, round2(source.movablePaid));
  const tgtBalance = target ? Math.max(0, round2(target.balanceDue)) : 0;
  const maxMove = target ? round2(Math.min(srcPaid, srcMovable, tgtBalance)) : 0;
  const suggestedMove = maxMove;

  let error: string | undefined;
  if (srcPaid > source.backedPaid + 1) {
    error = `Order #${source.shortCode} shows ₱${srcPaid.toFixed(2)} paid, but its payments add up to ₱${source.backedPaid.toFixed(2)}. Fix the payments first (Payment & Remittance Audit → Unlogged Paid).`;
  } else if (srcMovable <= 0.009) {
    error = `No movable item payments on #${source.shortCode} (fee-only or remittance payments cannot move).`;
  } else if (!target) {
    error = 'Pick a target order to receive the payment.';
  } else if (tgtBalance <= 0.009) {
    error = `Order #${target.shortCode} already has ₱0 balance due.`;
  }

  const rawReq = input.requestedAmount === undefined ? suggestedMove : input.requestedAmount;
  if (!error && !Number.isFinite(rawReq)) {
    error = 'Enter how much to move.';
  }
  const moveAmount = Number.isFinite(rawReq) ? round2(rawReq) : 0;

  if (!error && moveAmount <= 0.009) {
    error = 'Amount to move must be greater than ₱0.';
  } else if (!error && moveAmount > maxMove + 0.009) {
    error = `You can move up to ₱${maxMove.toFixed(2)} from #${source.shortCode} to #${target?.shortCode}.`;
  }

  const clampedMove = error ? 0 : round2(Math.min(Math.max(0, moveAmount), maxMove));
  const newSourcePaid = round2(Math.max(0, srcPaid - clampedMove));
  const newSourceBalance = round2(Math.max(0, source.totalAmount - newSourcePaid));
  const tgtPaid = target ? Math.max(0, round2(target.amountPaid)) : 0;
  const newTargetPaid = round2(tgtPaid + clampedMove);
  const newTargetBalance = target ? round2(Math.max(0, target.totalAmount - newTargetPaid)) : 0;

  const canOfferCodSwitch = Boolean(target && target.paymentType === 'COD' && !error && newTargetBalance <= 0.009);
  const effectiveTargetPaymentMethod =
    canOfferCodSwitch && input.switchCodToFullPayment ? 'Full Payment' : target?.paymentType || '';

  const srcShipType = (source.shippingPaymentType || '').trim().toLowerCase();
  const willResetSourceShippingVerified =
    !error &&
    newSourceBalance > 0.009 &&
    (source.shippingVerified || srcShipType === 'free shipping' || srcShipType === 'paid items, sf only');

  const sourceLayawayDropsBelow90 =
    !error &&
    source.paymentType === 'Lay-away' &&
    source.totalAmount > 0 &&
    srcPaid >= source.totalAmount * 0.9 - 0.009 &&
    newSourcePaid < source.totalAmount * 0.9 - 0.009;

  return {
    valid: !error,
    error,
    maxMove,
    suggestedMove,
    moveAmount: clampedMove,
    newSourcePaid,
    newSourceBalance,
    newTargetPaid,
    newTargetBalance,
    canOfferCodSwitch,
    effectiveTargetPaymentMethod,
    willResetSourceShippingVerified,
    sourceLayawayDropsBelow90,
    targetHasTrackingWarning: Boolean(target?.hasTracking),
    targetIsShippedWarning: Boolean(target && (target.status === 'Shipped' || target.status === 'For Pick-up')),
  };
}
