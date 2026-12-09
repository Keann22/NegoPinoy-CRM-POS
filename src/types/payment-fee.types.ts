import type { ReceiverCheckStatus } from '@/lib/services/payments/official-accounts';

export type PaymentFeeType = 'shipping_fee' | 'late_penalty' | 'tip';

export type ExcessDisposition = 'store_credit' | PaymentFeeType;

export interface ReceiptPreviewOcrResult {
  ocrAmount: number | null;
  referenceNumber: string | null;
  ocrPaymentDate: string | null;
  ocrPaymentTime: string | null;
  receiverCheckStatus: ReceiverCheckStatus | null;
  receiverMatchedAccount: string | null;
  receiverDetectedValue: string | null;
  usedFallback?: boolean;
  source: 'copilot' | 'ocr';
}

export interface ReceiptAmountMismatch {
  status: 'none' | 'entered_less' | 'entered_more';
  enteredAmount: number;
  screenshotAmount: number;
  diff: number;
}
