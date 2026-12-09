import type { MessengerAiAction } from '@/types';

export interface PendingProofSummary {
  id: string;
  amount: number;
  paymentMethod: string;
  referenceNumber: string | null;
}

export interface CodCompletionGuardInput {
  trackingNumber?: string | null;
  shippingPaymentType?: string | null;
  pendingPaymentProofs?: PendingProofSummary[];
}

export type CodCompletionWarningCode =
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
  const proofs = input.pendingPaymentProofs ?? [];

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
