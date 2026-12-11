import { round2 } from '@/lib/services/payments/order-payment-rules';
import { REFUND_VOIDED_SALE_EXPENSE_CATEGORY } from '@/types/customer-returns.types';
import {
  REFUND_CANCELLED_ORDER_EXPENSE_CATEGORY,
  REFUND_PAYMENT_METHODS,
  REFUND_STORE_CREDIT_CASHOUT_EXPENSE_CATEGORY,
  STORE_CREDIT_LIABILITY_EXPENSE_CATEGORY,
  type RefundPaymentMethod,
} from '@/types/store-credit.types';

export interface ValidateCancelledOrderRefundInput {
  status: string;
  amountPaid: number;
  alreadyRefunded: number;
  alreadyCredited?: number;
  alreadyHandled?: boolean;
  requestedAmount: number;
  method: string;
  referenceNumber: string;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export interface ValidatedCancelledOrderRefund {
  amount: number;
  remainingRefundable: number;
  method: RefundPaymentMethod;
  referenceNumber: string;
}

export interface ValidateStoreCreditRefundInput {
  storeCredit: number;
  requestedAmount: number;
  method: string;
  referenceNumber: string;
}

export interface ValidatedStoreCreditRefund {
  amount: number;
  creditLeft: number;
  method: RefundPaymentMethod;
  referenceNumber: string;
}

function isRefundMethod(value: string): value is RefundPaymentMethod {
  return (REFUND_PAYMENT_METHODS as readonly string[]).includes(value);
}

/** Validates a cancelled-order cash/ewallet refund against paid & previously refunded totals. */
export function validateCancelledOrderRefund(
  input: ValidateCancelledOrderRefundInput,
): ValidationResult<ValidatedCancelledOrderRefund> {
  if (input.status !== 'Cancelled') {
    return {
      ok: false,
      error: `Only Cancelled orders can record a cancelled-order refund (current status: ${input.status}).`,
    };
  }
  if (input.alreadyHandled) {
    return {
      ok: false,
      error: 'This cancelled order was already marked as handled/transferred when cancelled.',
    };
  }
  if (!isRefundMethod(input.method)) {
    return {
      ok: false,
      error: `Invalid refund method "${input.method}". Choose GCash, Maya, Bank Transfer, Cash, or Other.`,
    };
  }
  const ref = input.referenceNumber.trim();
  if (!ref) {
    return { ok: false, error: 'Reference number or payout receipt is required.' };
  }
  const amount = round2(Number(input.requestedAmount));
  if (!Number.isFinite(amount) || amount < 0.01) {
    return { ok: false, error: 'Refund amount must be at least ₱0.01.' };
  }
  const credited = round2(Math.max(0, Number(input.alreadyCredited || 0)));
  const remainingBefore = round2(
    Math.max(0, Number(input.amountPaid) - Number(input.alreadyRefunded) - credited),
  );
  if (remainingBefore <= 0.009) {
    if (credited > 0.009) {
      return {
        ok: false,
        error: `This cancelled order's paid amount was already issued as store credit (₱${credited.toFixed(2)}). Refund from the customer's Store Credit instead.`,
      };
    }
    return {
      ok: false,
      error: 'This order has no remaining paid balance left to refund.',
    };
  }
  if (amount > remainingBefore + 0.009) {
    return {
      ok: false,
      error: `Refund amount (₱${amount.toFixed(2)}) exceeds remaining refundable paid amount (₱${remainingBefore.toFixed(2)}).`,
    };
  }
  const applied = Math.min(amount, remainingBefore);
  return {
    ok: true,
    data: {
      amount: round2(applied),
      remainingRefundable: round2(Math.max(0, remainingBefore - applied)),
      method: input.method,
      referenceNumber: ref,
    },
  };
}

/** Validates a customer store-credit cash-out refund against the current store credit balance. */
export function validateStoreCreditRefund(
  input: ValidateStoreCreditRefundInput,
): ValidationResult<ValidatedStoreCreditRefund> {
  if (!isRefundMethod(input.method)) {
    return {
      ok: false,
      error: `Invalid refund method "${input.method}". Choose GCash, Maya, Bank Transfer, Cash, or Other.`,
    };
  }
  const ref = input.referenceNumber.trim();
  if (!ref) {
    return { ok: false, error: 'Reference number or payout receipt is required.' };
  }
  const amount = round2(Number(input.requestedAmount));
  if (!Number.isFinite(amount) || amount < 0.01) {
    return { ok: false, error: 'Refund amount must be at least ₱0.01.' };
  }
  const balance = round2(Math.max(0, Number(input.storeCredit)));
  if (balance <= 0.009) {
    return { ok: false, error: 'Customer has no store credit balance to refund.' };
  }
  if (amount > balance + 0.009) {
    return {
      ok: false,
      error: `Refund amount (₱${amount.toFixed(2)}) exceeds customer store credit balance (₱${balance.toFixed(2)}).`,
    };
  }
  const applied = Math.min(amount, balance);
  return {
    ok: true,
    data: {
      amount: round2(applied),
      creditLeft: round2(Math.max(0, balance - applied)),
      method: input.method,
      referenceNumber: ref,
    },
  };
}

/** Builds a consistent expense description for a cancelled-order refund. */
export function buildCancelledOrderRefundDescription(params: {
  orderNumber: string;
  customerName: string;
  method: RefundPaymentMethod;
  referenceNumber: string;
  note?: string;
}): string {
  const base = `Refund for cancelled order #${params.orderNumber} (${params.customerName}) via ${params.method} Ref: ${params.referenceNumber}`;
  const trimmedNote = params.note?.trim();
  return trimmedNote ? `${base} — ${trimmedNote}` : base;
}

/** Builds a consistent expense description for a store-credit cash-out refund. */
export function buildStoreCreditRefundDescription(params: {
  customerName: string;
  method: RefundPaymentMethod;
  referenceNumber: string;
  note?: string;
}): string {
  const base = `Store credit cash-out refund for ${params.customerName} via ${params.method} Ref: ${params.referenceNumber}`;
  const trimmedNote = params.note?.trim();
  return trimmedNote ? `${base} — ${trimmedNote}` : base;
}

const EXCLUDED_OPERATING_EXPENSE_CATEGORIES = new Set([
  REFUND_VOIDED_SALE_EXPENSE_CATEGORY,
  STORE_CREDIT_LIABILITY_EXPENSE_CATEGORY,
  REFUND_CANCELLED_ORDER_EXPENSE_CATEGORY,
  REFUND_STORE_CREDIT_CASHOUT_EXPENSE_CATEGORY,
]);

/** Returns true when an expense category should be excluded from P&L / Dashboard operating expenses. */
export function isExcludedFromOperatingExpenses(category: string | null | undefined): boolean {
  const cat = (category || '').trim();
  if (!cat) return false;
  if (cat.toLowerCase() === 'cost of goods sold') return true;
  return EXCLUDED_OPERATING_EXPENSE_CATEGORIES.has(cat);
}
