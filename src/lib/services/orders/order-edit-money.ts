import { round2 } from '@/lib/services/payments/order-payment-rules';

export interface EditOrderMoneyInput {
  subtotal: number;
  totalDiscount: number;
  insuranceFee: number;
  shippingFee: number;
  creditApplied: number;
  oldTotal: number;
  oldPaid: number;
  /** A Cancelled order's money was settled by the cancel: an edit never credits it again. */
  oldStatus?: string | null;
}

export interface EditOrderMoneyResult {
  beforeCredit: number;
  creditUsed: number;
  creditReturned: number;
  totalAmount: number;
  effectivePaid: number;
  newAmountPaid: number;
  balanceDue: number;
  overpayment: number;
}

/**
 * Computes order totals, balance due, and incremental overpayment on an order edit.
 * Caps `effectivePaid` at `min(oldPaid, oldTotal)` so prior overpayments already moved
 * to store credit are never re-credited on subsequent edits.
 */
export function computeEditOrderMoney(input: EditOrderMoneyInput): EditOrderMoneyResult {
  const beforeCredit = round2(input.subtotal - input.totalDiscount + input.insuranceFee + input.shippingFee);
  const creditUsed = round2(Math.min(input.creditApplied, Math.max(0, beforeCredit)));
  const creditReturned = round2(Math.max(0, input.creditApplied - creditUsed));
  const totalAmount = round2(Math.max(0, beforeCredit - creditUsed));

  const wasCancelled = input.oldStatus === 'Cancelled';
  const effectivePaid = round2(Math.min(Math.max(0, input.oldPaid), Math.max(0, input.oldTotal)));
  const overpayment = wasCancelled ? 0 : round2(Math.max(0, effectivePaid - totalAmount));
  const newAmountPaid = wasCancelled ? round2(Math.max(0, input.oldPaid)) : round2(Math.min(effectivePaid, totalAmount));
  const balanceDue = round2(Math.max(0, totalAmount - newAmountPaid));

  return {
    beforeCredit,
    creditUsed,
    creditReturned,
    totalAmount,
    effectivePaid,
    newAmountPaid,
    balanceDue,
    overpayment,
  };
}
