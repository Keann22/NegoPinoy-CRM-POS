import type { PaymentBucket, PaymentLogItem } from '@/types/payment-log.types';
import { OUR_GCASH_NUMBERS, type ReceiverCheckStatus } from './official-accounts';

export { OUR_GCASH_NUMBERS };

const OWN_PHONE_PATTERNS = [
  '9171869554',
  '9232902128',
  '92322902128',
  '0917186',
  '63917186',
  '0923290',
  '63923290',
  // Official BPI & BDO accounts (must never be saved as payment reference numbers)
  '3905842246',
  '012900000463',
  '12900000463',
];

/**
 * Returns true if the extracted digits look like one of our own GCash phone numbers
 * (including OCR truncations/extra digits like 6391718695544, 1639171869554, 0345590917186).
 */
export function isOwnPhoneNumberRef(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return false;
  if (OWN_PHONE_PATTERNS.some((p) => digits.includes(p))) return true;
  if (digits.endsWith('917186') || digits.endsWith('923290')) return true;
  return false;
}

/**
 * Extracts a 13-digit GCash reference number from payment notes (e.g. "7047 441 297305"),
 * ignoring our own phone numbers and date-prefixed bank trace IDs.
 */
export function extractGcashRefFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const regex = /\b(\d{4}\s?\d{3}\s?\d{6}|\d{13})\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(notes)) !== null) {
    const clean = match[1].replace(/\s/g, '');
    if (clean.length !== 13) continue;
    if (isOwnPhoneNumberRef(clean)) continue;
    // Skip ISO-like date-prefixed bank traces (2025.../2026...) unless clearly a GCash ref
    if (/^202[4-9]/.test(clean)) continue;
    return clean;
  }
  return null;
}

export function cleanNumericRef(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.replace(/[\s-]/g, '').match(/\d{8,}/);
  if (!m) return null;
  const clean = m[0];
  if (clean.length <= 5 || isOwnPhoneNumberRef(clean)) return null;
  return clean;
}

export function isStandardGcashRef(ref: string | null | undefined): boolean {
  if (!ref) return false;
  const clean = ref.replace(/[\s-]/g, '');
  if (isOwnPhoneNumberRef(clean)) return false;
  return /^\d0[34]\d{10}$/.test(clean) || /^00\d0[34]\d{9}$/.test(clean);
}

export function isBankDatePrefixedRef(ref: string | null | undefined): boolean {
  if (!ref) return false;
  const clean = ref.replace(/[\s-]/g, '');
  return /^(202[4-9]|026|251[0-2]|260|261)/.test(clean);
}

/** Note written when a Cash / COD Payed payment's proof is a digital transfer: "[Logged as Cash, but proof …]". */
export const CASH_MISMATCH_NOTE_RE = /\[Logged as (?:Cash|COD Payed), but proof/;

/** Methods that mean money handed over in person (or by the courier), not a transfer to our accounts. */
export const IN_PERSON_METHODS = ['Cash', 'COD Payed'] as const;

/**
 * Logged as Cash / COD Payed, but the proof is a GCash, InstaPay, bank or remittance screenshot
 * (found 2026-12-04: 10 such payments sat under Cash / COD, e.g. #FD87DD7 GCash ₱800 to 0917).
 * Known from the receiver check, its note, or a reference number OCR read off the screenshot
 * (a GCash ref, or a bank one like BN-20261201-…). Walk-in cash proofs ("WALK IN" photo) have none.
 */
export function isDigitalProofLoggedInPerson(
  p: Pick<PaymentLogItem, 'payment_method' | 'notes' | 'reference_number' | 'receiver_check_status'>,
): boolean {
  if (!(IN_PERSON_METHODS as readonly string[]).includes(p.payment_method)) return false;
  if (p.receiver_check_status === 'cash_mismatch') return true;
  if (CASH_MISMATCH_NOTE_RE.test(p.notes || '')) return true;
  return isStandardGcashRef(p.reference_number) || isBankDatePrefixedRef(p.reference_number);
}

export function isPaymentFlagged(
  notes: string | null | undefined,
  receiverCheckStatus?: ReceiverCheckStatus | null,
): boolean {
  if (
    receiverCheckStatus === 'wrong_account' ||
    receiverCheckStatus === 'receiver_not_shown' ||
    receiverCheckStatus === 'cash_mismatch'
  ) {
    return true;
  }
  if (!notes) return false;
  return (
    notes.includes('[Not sent to our GCash') ||
    notes.includes('[Not sent to our account') ||
    CASH_MISMATCH_NOTE_RE.test(notes) ||
    notes.includes('[GCash reference already used')
  );
}

/**
 * Hard-flagged payments are excluded from statement auto-matching (wrong account,
 * duplicate GCash ref, or unverified receiver).
 */
export function isHardFlaggedForStatement(p: {
  notes: string | null | undefined;
  receiver_check_status?: ReceiverCheckStatus | null;
}): boolean {
  const n = p.notes || '';
  return (
    p.receiver_check_status === 'wrong_account' ||
    (isPaymentFlagged(n, p.receiver_check_status) &&
      (n.includes('[GCash reference already used') ||
        n.includes('[Not sent to our GCash:') ||
        n.includes('[Not sent to our account:')))
  );
}

/** Unique non-empty numeric refs in priority order: reference_number first, then notes. */
export function extractAllPaymentRefs(p: {
  reference_number: string | null | undefined;
  notes: string | null | undefined;
}): string[] {
  const out: string[] = [];
  const r1 = cleanNumericRef(p.reference_number);
  if (r1) out.push(r1);
  const r2 = extractGcashRefFromNotes(p.notes);
  if (r2 && !out.includes(r2)) out.push(r2);
  return out;
}

/**
 * The amount the screenshot should show. A payment that is one share of a transfer
 * (one GCash for several orders, or a payment Split Items cut in two) carries the whole
 * transfer on its screenshot, so compare against transfer_amount, not this share.
 */
export function ocrExpectedAmount(p: Pick<PaymentLogItem, 'amount' | 'transfer_id' | 'transfer_amount'>): number {
  if (p.transfer_id && p.transfer_amount != null && Number(p.transfer_amount) > 0) return Number(p.transfer_amount);
  return Number(p.amount);
}

/** Screenshot amount differs from what was logged by more than `tolerance`. */
export function ocrAmountMismatch(
  p: Pick<PaymentLogItem, 'amount' | 'ocr_amount' | 'transfer_id' | 'transfer_amount'>,
  tolerance: number,
): boolean {
  if (p.ocr_amount === null || p.ocr_amount === undefined) return false;
  return Math.abs(Number(p.ocr_amount) - ocrExpectedAmount(p)) > tolerance;
}

export function classifyPaymentBucket(p: PaymentLogItem): Exclude<PaymentBucket, 'all'> {
  if (p.order_status === 'Cancelled') return 'cancelled';
  if (isPaymentFlagged(p.notes, p.receiver_check_status) || isDigitalProofLoggedInPerson(p)) return 'flagged';
  if (['Cash', 'COD Payed', 'Shopee Platform Payouts'].includes(p.payment_method)) {
    return 'cash_cod';
  }
  if (
    p.payment_method === 'Bank Transfer' ||
    p.payment_method === 'Maya' ||
    p.payment_method === 'PayMaya' ||
    isBankDatePrefixedRef(p.reference_number) ||
    (p.payment_method === 'Other' && !isStandardGcashRef(p.reference_number))
  ) {
    return 'bank_other';
  }
  const cleanRef = cleanNumericRef(p.reference_number);
  if (!cleanRef) return 'missing_ref';
  if (ocrAmountMismatch(p, 5)) {
    return 'amount_mismatch';
  }
  return 'gcash_ref';
}
