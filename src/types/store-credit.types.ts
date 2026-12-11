/**
 * Old expense category for store credit from an edited order or an early settlement.
 * Not a cost or cash out: the order total already went down. Written until 2026-12-09
 * (60 rows, some duplicated); P&L and Cash Flow leave it out. The ledger
 * (store_credit_entries 'edit_refund' / 'early_settlement') records these now.
 */
export const STORE_CREDIT_LIABILITY_EXPENSE_CATEGORY = 'Customer Store Credit Liability';

export interface ApplyStoreCreditInput {
  orderId: string;
  amount: number;
  actorName: string;
  note?: string;
}

export interface ApplyStoreCreditResult {
  paymentId: string;
  orderId: string;
  amountApplied: number;
  newBalanceDue: number;
  creditLeft: number;
  newStatus: string;
  hasPendingSourcePayment: boolean;
}

export interface CustomerCreditInfo {
  customerId: string;
  customerName: string;
  storeCredit: number;
  balanceDue: number;
  hasPendingPayment: boolean;
  spxRemittanceTotal?: number;
  spxRemittanceCount?: number;
  orderPaymentMethod?: string | null;
}

export interface ApplySpxShippingFeeInput {
  orderId: string;
  shippingFee: number;
  creditToUse?: number;
  actorName: string;
  note?: string;
}

export interface ApplySpxShippingFeeResult {
  paymentId: string;
  orderId: string;
  shippingFee: number;
  creditUsed: number;
  newTotal: number;
  newBalanceDue: number;
  creditLeft: number;
  remainingFeeToPay: number;
}

export const REFUND_CANCELLED_ORDER_EXPENSE_CATEGORY = 'Customer Refund (cancelled order)';
export const REFUND_STORE_CREDIT_CASHOUT_EXPENSE_CATEGORY = 'Customer Refund (store credit cash-out)';
export const REFUND_PAYMENT_METHODS = ['GCash', 'Maya', 'Bank Transfer', 'Cash', 'Other'] as const;
export type RefundPaymentMethod = (typeof REFUND_PAYMENT_METHODS)[number];

export interface RecordOrderRefundInput {
  orderId: string;
  amount: number;
  method: RefundPaymentMethod;
  referenceNumber: string;
  actorName: string;
  actorId?: string;
  actorEmail?: string;
  note?: string;
}

export interface RecordOrderRefundResult {
  expenseId: string;
  orderId: string;
  amount: number;
  totalRefunded: number;
  remainingRefundable: number;
}

export interface RefundStoreCreditInput {
  customerId: string;
  amount: number;
  method: RefundPaymentMethod;
  referenceNumber: string;
  actorName: string;
  actorId?: string;
  actorEmail?: string;
  note?: string;
}

export interface RefundStoreCreditResult {
  expenseId: string;
  customerId: string;
  amount: number;
  creditLeft: number;
}

