import type { PaymentFeeType } from '@/types/payment-fee.types';

/**
 * What a payment does to an order. Used by Log Payment for one order and by the
 * GCash-for-several-orders save, so both behave the same.
 */

export interface PayableOrder {
  amount_paid: number | string | null;
  total_amount: number | string | null;
  shipping_fee?: number | string | null;
  status: string;
  payment_method?: string | null;
}

export interface PaymentEffect {
  newAmountPaid: number;
  newBalanceDue: number;
  newShippingFee: number;
  newTotalAmount: number;
  /** Money above the order total that this payment added (earlier overpayment not counted again). */
  overpayment: number;
  newStatus: string;
}

export function paymentEffect(
  order: PayableOrder,
  amount: number,
  paymentMethod: string,
  fee?: { feeType?: PaymentFeeType | null; feeAmount?: number },
): PaymentEffect {
  const oldPaid = Number(order.amount_paid || 0);
  const oldTotal = Number(order.total_amount || 0);
  const oldSf = Number(order.shipping_fee || 0);
  const feeAmt = fee?.feeType
    ? round2(Math.min(Math.max(0, Number(fee.feeAmount || 0)), Math.max(0, amount)))
    : 0;
  const principal = round2(amount - feeAmt);

  let newShippingFee = oldSf;
  let newTotalAmount = oldTotal;
  let newAmountPaid = round2(oldPaid + amount);

  if (fee?.feeType === 'shipping_fee' && feeAmt > 0) {
    newShippingFee = round2(oldSf + feeAmt);
    newTotalAmount = round2(oldTotal + feeAmt);
  } else if ((fee?.feeType === 'late_penalty' || fee?.feeType === 'tip') && feeAmt > 0) {
    newAmountPaid = round2(oldPaid + principal);
  }

  const newBalanceDue = round2(Math.max(0, newTotalAmount - newAmountPaid));
  const overpayment = round2(
    Math.max(0, Math.max(0, newAmountPaid - newTotalAmount) - Math.max(0, oldPaid - oldTotal)),
  );

  // Fully paid only closes the order once it is already with the courier. A paid
  // lay-away that hasn't been packed must stay open, or it drops off the
  // picker, packer and Priority List and nobody ships it.
  const isCOD = order.payment_method === 'COD' || paymentMethod === 'COD Payed';
  let newStatus = order.status;
  if (newBalanceDue <= 0 && ['Shipped', 'For Pick-up'].includes(order.status)) {
    newStatus = isCOD ? 'Payment Received (COD)' : 'Completed';
  }
  return { newAmountPaid, newBalanceDue, newShippingFee, newTotalAmount, overpayment, newStatus };
}

export interface ShareableOrder {
  balance_due: number | string | null;
  payment_method?: string | null;
  installment_months?: number | null;
  monthly_payment?: number | string | null;
}

/** Lay-away = paid little by little: "Installment" (fixed months) or "Lay-away" (no schedule). */
export const isLayawayOrder = (o: ShareableOrder) =>
  o.payment_method === 'Lay-away' || o.payment_method === 'Installment' || (o.installment_months || 0) > 0;

/**
 * What one GCash transfer should put on an order by default (owner, 2026-11-04):
 * a lay-away's usual installment (never more than its balance), else the balance.
 * "Installment" orders store a monthly amount; "Lay-away" orders don't, but customers
 * pay the same amount each time, so their last payment is the best guess.
 */
export function suggestedShare(order: ShareableOrder, lastPayment?: number | null): number {
  const balance = Math.max(0, Number(order.balance_due || 0));
  if (isLayawayOrder(order)) {
    const usual = Number(order.monthly_payment || 0) || Number(lastPayment || 0);
    if (usual > 0) return round2(Math.min(usual, balance));
  }
  return round2(balance);
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
