import type { ReceiverCheckStatus } from '@/lib/services/payments/official-accounts';

export type PaymentStatus = 'Pending' | 'Verified' | 'Rejected';
export type CashierStatus = 'pending_cashier' | 'held_by_cashier' | 'remitted' | 'disputed';

export type PaymentBucket =
  | 'all'
  | 'flagged'
  | 'gcash_ref'
  | 'amount_mismatch'
  | 'missing_ref'
  | 'bank_other'
  | 'cash_cod'
  | 'cancelled';

export interface PaymentLogItem {
  id: string;
  order_id: string | null;
  amount: number;
  payment_date: string;
  created_at: string;
  payment_method: string;
  notes: string | null;
  reference_number: string | null;
  proof_url: string | null;
  ocr_amount: number | null;
  ocr_payment_date: string | null;
  ocr_payment_time: string | null;
  status: PaymentStatus;
  transfer_id: string | null;
  transfer_amount: number | null;
  order_status: string | null;
  customer_id: string | null;
  customer_name: string;
  sales_person_name: string;
  receiver_check_status?: ReceiverCheckStatus | null;
  receiver_matched_account?: string | null;
  receiver_detected_value?: string | null;
  cashier_status?: CashierStatus | null;
  cashier_confirmed_by_name?: string | null;
}

export interface PaymentLogCounts {
  Pending: number;
  Verified: number;
  Rejected: number;
}

export interface StatementMismatchPayment {
  id: string;
  orderId: string | null;
  orderShortId: string;
  customerName: string;
  amount: number;
  status: PaymentStatus;
  proofUrl: string | null;
}

export interface StatementAmountMismatch {
  refNo: string;
  statementDate: string | null;
  statementAmount: number;
  statementDesc: string;
  recordedSum: number;
  matchSource?: 'ref' | 'receipt_datetime';
  payments: StatementMismatchPayment[];
}

export interface StatementDateAmountCandidate {
  paymentId: string;
  orderId: string | null;
  orderShortId: string;
  customerName: string;
  paymentDate: string;
  paymentMethod: string;
  amount: number;
  ocrAmount: number | null;
  proofUrl: string | null;
  notes: string | null;
  /** Row of the uploaded statement; one row can be confirmed for one payment only. */
  statementTxIndex: number;
  statementDate: string;
  statementTime: string | null;
  statementRef: string | null;
  statementAmount: number;
  statementDesc: string;
  channelLabel: string | null;
  receiptDate: string | null;
  receiptTime: string | null;
  timeDiffMinutes: number | null;
  matchReason: string;
  confidence: 'high' | 'medium';
  confidenceScore: number;
  dayDiff: number;
  isAmbiguous: boolean;
  transferId?: string | null;
  transferPaymentIds?: string[];
  transferOrders?: { orderId: string | null; orderShortId: string; amount: number }[];
}

export interface VerifyPdfResponse {
  success: boolean;
  verifiedCount: number;
  amountMismatches: StatementAmountMismatch[];
  suggestedMatches: StatementDateAmountCandidate[];
  statementRowCount: number;
  statementDateRange: { min: string | null; max: string | null };
}

/** Owner settles a "Ref found on statement, amount differs" card before it is verified. */
export interface SettleStatementMismatchInput {
  paymentIds: string[];
  statementRef: string;
  statementDate: string | null;
  statementDesc: string;
  statementAmount: number;
  resolution: 'add_difference' | 'verify_with_reason';
  addToPaymentId?: string | null;
  reason?: string | null;
}

export interface SettleStatementMismatchResult {
  verifiedIds: string[];
  diff: number;
  addedTo: { paymentId: string; orderId: string | null; amount: number; storeCredit: number } | null;
}
