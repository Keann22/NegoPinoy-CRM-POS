import type { MessengerAiAction } from '@/types';

export interface PendingProofSummary {
  id: string;
  amount: number;
  paymentMethod: string;
  referenceNumber: string | null;
}

export interface ExistingCodPaymentSummary {
  id: string;
  amount: number;
  paymentDate?: string | null;
}

export interface CodCompletionGuardInput {
  trackingNumber?: string | null;
  shippingPaymentType?: string | null;
  pendingPaymentProofs?: PendingProofSummary[];
  existingCodPayments?: ExistingCodPaymentSummary[];
  balanceDue?: number | null;
}

export type CodCompletionWarningCode =
  | 'existing_cod_payment'
  | 'already_paid'
  | 'pending_gcash_card'
  | 'paid_items_sf_only'
  | 'no_tracking_number';

export interface CodCompletionWarning {
  code: CodCompletionWarningCode;
  title: string;
  detail: string;
  severity: 'high' | 'medium';
}

/** Extracts unique pending payment-proof Copilot cards for an order. */
export function extractPendingPaymentProofs(actions: MessengerAiAction[]): PendingProofSummary[] {
  const seen = new Set<string>();
  const out: PendingProofSummary[] = [];
  for (const a of actions) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    if (
      a.status === 'pending_confirm' &&
      a.actionType === 'payment_proof' &&
      a.proposedPayload?.kind === 'payment_proof'
    ) {
      out.push({
        id: a.id,
        amount: Number(a.proposedPayload.totalAmount || 0),
        paymentMethod: a.proposedPayload.paymentMethod || 'GCash',
        referenceNumber: a.proposedPayload.referenceNumber ?? null,
      });
    }
  }
  return out;
}

/** Evaluates whether Complete COD Payment should warn/require confirmation before saving. */
export function evaluateCodCompletionWarnings(input: CodCompletionGuardInput): CodCompletionWarning[] {
  const warnings: CodCompletionWarning[] = [];
  const existingCod = input.existingCodPayments ?? [];
  const proofs = input.pendingPaymentProofs ?? [];

  if (existingCod.length > 0) {
    const list = existingCod
      .map((p) => {
        const amt = `₱${Number(p.amount || 0).toLocaleString('en-PH', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;
        const dateLabel = p.paymentDate
          ? ` (${new Date(p.paymentDate).toLocaleDateString('en-PH', {
              month: 'short',
              day: 'numeric',
              timeZone: 'Asia/Manila',
            })})`
          : '';
        return `${amt}${dateLabel}`;
      })
      .join(', ');
    warnings.push({
      code: 'existing_cod_payment',
      severity: 'high',
      title: 'COD Payed already logged on this order',
      detail: `Existing COD Payed: ${list}. Logging another COD remittance will double-count it and create fake store credit.`,
    });
  }

  if (input.balanceDue != null && Number(input.balanceDue) <= 0.009) {
    warnings.push({
      code: 'already_paid',
      severity: 'high',
      title: 'Order already has ₱0.00 balance due',
      detail:
        'This order is already fully paid. Completing COD payment will overpay the order and add store credit.',
    });
  }

  if (proofs.length > 0) {
    const list = proofs
      .map((p) => {
        const amt = `₱${p.amount.toLocaleString('en-PH')}`;
        const ref = p.referenceNumber ? ` (Ref ${p.referenceNumber})` : '';
        return `${amt} ${p.paymentMethod}${ref}`;
      })
      .join(', ');
    warnings.push({
      code: 'pending_gcash_card',
      severity: 'high',
      title: 'Unlogged GCash / transfer card waiting on this order',
      detail: `Pending Approval Queue proof: ${list}. Log this via Log Payment instead of Complete COD Payment so it is not mislogged as COD remittance or double-logged.`,
    });
  }

  if ((input.shippingPaymentType || '').trim().toLowerCase() === 'paid items, sf only') {
    warnings.push({
      code: 'paid_items_sf_only',
      severity: 'high',
      title: 'Order is marked "Paid items, SF only"',
      detail:
        "The courier only collected the shipping fee, not item payment. Use Log Payment for the customer's GCash or bank transfer instead.",
    });
  }

  if (!(input.trackingNumber || '').trim()) {
    warnings.push({
      code: 'no_tracking_number',
      severity: 'medium',
      title: 'No courier tracking number on this order',
      detail:
        'Orders shipped via Lalamove or pick-up do not have courier COD remittance. Use Log Payment if the customer paid via GCash, bank transfer, or cash.',
    });
  }

  return warnings;
}

const DUPLICATE_CODES: CodCompletionWarningCode[] = ['existing_cod_payment', 'already_paid'];

/** True when a warning says the order may already be paid / COD-logged (a double log). */
export function hasDuplicateRisk(warnings: CodCompletionWarning[]): boolean {
  return warnings.some((w) => DUPLICATE_CODES.includes(w.code));
}

/**
 * Warnings found on a fresh re-check that the user was not shown when they ticked
 * the confirmation (e.g. someone else logged a COD Payed meanwhile, or the same
 * dialog was submitted twice). Compares the text too, so a 2nd COD Payed added to
 * an "already logged" warning counts as new.
 */
export function newWarningCodes(
  shown: CodCompletionWarning[],
  fresh: CodCompletionWarning[],
): CodCompletionWarningCode[] {
  const seen = new Set(shown.map((w) => `${w.code}|${w.detail}`));
  return fresh.filter((w) => !seen.has(`${w.code}|${w.detail}`)).map((w) => w.code);
}

export interface CodSettleCheckInput {
  balanceDue: number;
  collected: number;
  /** Non-rejected COD Payed rows already on the order. */
  existingCod: Array<{ amount: number; createdAt: string | null }>;
  now?: Date;
}

/**
 * Server-side check before batch-settling a COD order. Returns why the order is
 * skipped, or null when it is safe to log the COD Payed.
 */
export function codSettleSkipReason(input: CodSettleCheckInput): string | null {
  if (!(input.collected > 0)) return 'amount collected is ₱0';
  if (input.balanceDue <= 0.009) return 'order is already fully paid';
  const now = (input.now ?? new Date()).getTime();
  const recentSame = input.existingCod.some(
    (p) =>
      Math.abs(Number(p.amount) - input.collected) < 0.01 &&
      p.createdAt != null &&
      now - new Date(p.createdAt).getTime() < 10 * 60 * 1000,
  );
  if (recentSame) return 'the same COD amount was logged in the last 10 minutes';
  return null;
}
