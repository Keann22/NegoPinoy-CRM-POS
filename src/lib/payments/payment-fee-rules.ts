import type {
  ExcessDisposition,
  PaymentFeeType,
  ReceiptAmountMismatch,
} from '@/types/payment-fee.types';

export const RECEIPT_MISMATCH_TOLERANCE = 1;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function detectReceiptAmountMismatch(
  enteredAmount: number,
  screenshotAmount: number | null | undefined,
  tolerance = RECEIPT_MISMATCH_TOLERANCE,
): ReceiptAmountMismatch {
  const entered = round2(Number(enteredAmount) || 0);
  const screenshot = round2(Number(screenshotAmount) || 0);
  if (
    screenshotAmount == null ||
    !(screenshot > 0) ||
    !(entered > 0) ||
    Math.abs(screenshot - entered) <= tolerance
  ) {
    return { status: 'none', enteredAmount: entered, screenshotAmount: screenshot, diff: 0 };
  }
  const diff = round2(Math.abs(screenshot - entered));
  return {
    status: entered < screenshot - tolerance ? 'entered_less' : 'entered_more',
    enteredAmount: entered,
    screenshotAmount: screenshot,
    diff,
  };
}

export interface EffectiveFeeResolution {
  feeType: PaymentFeeType | null;
  feeAmount: number;
  principalAmount: number;
  expectedStoreCredit: number;
}

export function resolveEffectiveFee(input: {
  amount: number;
  balanceDue: number;
  isSplit: boolean;
  sharesTotal?: number;
  excessDisposition: ExcessDisposition;
  partialFeeEnabled: boolean;
  partialFeeType: 'shipping_fee' | 'late_penalty';
  partialFeeAmount: number;
}): EffectiveFeeResolution {
  const amount = round2(Math.max(0, Number(input.amount) || 0));
  const balanceDue = Math.max(0, Number(input.balanceDue) || 0);
  const extraAmount = round2(
    input.isSplit ? amount - (Number(input.sharesTotal) || 0) : amount - balanceDue,
  );

  if (extraAmount > 0.009) {
    if (input.excessDisposition === 'store_credit') {
      return {
        feeType: null,
        feeAmount: 0,
        principalAmount: amount,
        expectedStoreCredit: extraAmount,
      };
    }
    const feeAmount = round2(Math.min(extraAmount, amount));
    return {
      feeType: input.excessDisposition,
      feeAmount,
      principalAmount: round2(amount - feeAmount),
      expectedStoreCredit: 0,
    };
  }

  if (!input.isSplit && input.partialFeeEnabled && Number(input.partialFeeAmount) > 0) {
    const feeAmount = round2(Math.min(Math.max(0, Number(input.partialFeeAmount)), amount));
    return {
      feeType: feeAmount > 0 ? input.partialFeeType : null,
      feeAmount,
      principalAmount: round2(amount - feeAmount),
      expectedStoreCredit: 0,
    };
  }

  return {
    feeType: null,
    feeAmount: 0,
    principalAmount: amount,
    expectedStoreCredit: 0,
  };
}

export function formatFeeNoteTag(feeType: PaymentFeeType | null, feeAmount: number): string {
  if (!feeType || !(feeAmount > 0.009)) return '';
  const amt = feeAmount.toFixed(2);
  if (feeType === 'shipping_fee') return `[Shipping fee: ₱${amt}]`;
  if (feeType === 'late_penalty') return `[Late penalty: ₱${amt}]`;
  return `[Tip / Keep the change: ₱${amt}]`;
}

export function paymentRejectionOrderDelta(payment: {
  amount: number | string;
  fee_type?: string | null;
  fee_amount?: number | string | null;
  notes?: string | null;
}): { paidDelta: number; shippingFeeDelta: number; madeCredit: boolean } {
  const amount = round2(Math.max(0, Number(payment.amount) || 0));
  const rawFee = round2(Math.max(0, Number(payment.fee_amount) || 0));
  const fee = round2(Math.min(amount, rawFee));

  if (payment.fee_type === 'late_penalty' || payment.fee_type === 'tip') {
    return {
      paidDelta: round2(amount - fee),
      shippingFeeDelta: 0,
      madeCredit: false,
    };
  }
  if (payment.fee_type === 'shipping_fee') {
    return {
      paidDelta: amount,
      shippingFeeDelta: fee,
      madeCredit: false,
    };
  }

  return {
    paidDelta: amount,
    shippingFeeDelta: 0,
    madeCredit: !(payment.notes || '').includes('[Tip / Keep the change'),
  };
}
