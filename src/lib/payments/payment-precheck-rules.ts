/**
 * Pure (zero-DB) payment reference precheck rules.
 * Used by POST /api/payments/precheck and unit tests.
 */
import { round2 } from '@/lib/services/payments/order-payment-rules';
import { shortOrderId } from '@/lib/shipping/ship-hold-rules';

export interface ExistingRefPayment {
  id: string;
  orderId: string;
  customerId: string | null;
  customerName: string | null;
  amount: number;
  transferId: string | null;
  transferAmount: number | null;
  ocrAmount: number | null;
  status: string | null;
}

export interface PrecheckShareSummary {
  paymentId: string;
  orderId: string;
  shortOrderId: string;
  amount: number;
  status: string | null;
}

export type PaymentPrecheckOutcome =
  | { status: 'ok' }
  | {
      status: 'partly_logged';
      transferId: string | null;
      existingPaymentId: string;
      loggedTotal: number;
      screenshotTotal: number;
      remainingAmount: number;
      existingShares: PrecheckShareSummary[];
      message: string;
    }
  | {
      status: 'fully_logged';
      loggedTotal: number;
      screenshotTotal: number;
      existingShares: PrecheckShareSummary[];
      message: string;
    }
  | {
      status: 'other_customer';
      requiresOwner: true;
      existingCustomerName: string | null;
      existingShares: PrecheckShareSummary[];
      message: string;
    }
  | {
      status: 'whole_amount_on_one_order';
      existingPaymentId: string;
      existingOrderId: string;
      existingShortOrderId: string;
      existingAmount: number;
      existingStatus: string | null;
      canSplit: boolean;
      message: string;
    };

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

export function classifyPaymentPrecheck(input: {
  referenceNumber: string | null;
  totalAmount: number;
  shares: Array<{ orderId: string; amount: number }>;
  customerId: string | null;
  isManagement: boolean;
  existingRefPayments: ExistingRefPayment[];
}): PaymentPrecheckOutcome {
  const digits = String(input.referenceNumber || '').replace(/\D/g, '');
  const active = input.existingRefPayments.filter((p) => p.status !== 'Rejected');
  if (digits.length < 8 || active.length === 0) return { status: 'ok' };

  const existingShares: PrecheckShareSummary[] = active.map((p) => ({
    paymentId: p.id,
    orderId: p.orderId,
    shortOrderId: shortOrderId(p.orderId),
    amount: round2(Number(p.amount || 0)),
    status: p.status,
  }));

  if (input.customerId) {
    const foreign = active.find((p) => p.customerId && p.customerId !== input.customerId);
    if (foreign) {
      const custLabel = foreign.customerName || 'another customer';
      const where = existingShares.map((s) => `${s.shortOrderId} (${peso(s.amount)})`).join(', ');
      return {
        status: 'other_customer',
        requiresOwner: true,
        existingCustomerName: foreign.customerName,
        existingShares,
        message: `This reference is already logged for ${custLabel} on ${where}. Only an owner can override with a reason.`,
      };
    }
  }

  const loggedTotal = round2(active.reduce((sum, p) => sum + Number(p.amount || 0), 0));
  const screenshotTotal = Math.max(
    Number(input.totalAmount || 0),
    ...active.map((p) => Number(p.transferAmount || 0)),
    ...active.map((p) => Number(p.ocrAmount || 0)),
    loggedTotal
  );

  if (
    active.length === 1 &&
    Math.abs(Number(active[0].amount || 0) - screenshotTotal) <= 1 &&
    (input.shares.length >= 2 || input.shares.some((s) => s.orderId !== active[0].orderId))
  ) {
    const only = active[0];
    const canSplit = only.status !== 'Verified' || input.isManagement;
    const short = shortOrderId(only.orderId);
    return {
      status: 'whole_amount_on_one_order',
      existingPaymentId: only.id,
      existingOrderId: only.orderId,
      existingShortOrderId: short,
      existingAmount: round2(Number(only.amount || 0)),
      existingStatus: only.status,
      canSplit,
      message: canSplit
        ? `The whole ${peso(only.amount)} is already on ${short}. Split this payment across orders instead?`
        : `The whole ${peso(only.amount)} is already Verified on ${short}. Only an owner can split a Verified payment.`,
    };
  }

  if (loggedTotal < screenshotTotal - 1) {
    const remainingAmount = round2(screenshotTotal - loggedTotal);
    return {
      status: 'partly_logged',
      transferId: active.find((p) => p.transferId)?.transferId ?? null,
      existingPaymentId: active[0].id,
      loggedTotal,
      screenshotTotal,
      remainingAmount,
      existingShares,
      message: `${peso(remainingAmount)} of this GCash isn't on any order yet (${peso(loggedTotal)} of ${peso(screenshotTotal)} already logged).`,
    };
  }

  const where = existingShares.map((s) => `${s.shortOrderId} (${peso(s.amount)})`).join(', ');
  return {
    status: 'fully_logged',
    loggedTotal,
    screenshotTotal,
    existingShares,
    message: `This payment (${peso(loggedTotal)}) is already logged on ${where}.`,
  };
}
