export const STATEMENT_AMOUNT_TOLERANCE = 1;

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) =>
  n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface PaymentAmountRow {
  amount: number | string | null;
  transfer_id: string | null;
}

export interface StatementAmountCheckInput {
  statementAmount: number | null | undefined;
  recordedTotal: number;
  tolerance?: number;
}

export interface StatementAmountCheckResult {
  ok: boolean;
  diff: number;
  reason: string | null;
}

/**
 * Returns the recorded total for a payment: if it belongs to a multi-order transfer_id,
 * uses the sum of all non-rejected shares on that transfer; otherwise uses payment.amount
 * (which already includes any fee_amount).
 */
export function computeRecordedTotalForPayment(
  payment: PaymentAmountRow,
  transferTotals: Map<string, number>,
): number {
  if (payment.transfer_id && transferTotals.has(payment.transfer_id)) {
    return round2(transferTotals.get(payment.transfer_id)!);
  }
  return round2(Number(payment.amount || 0));
}

/**
 * Blocks confirming a statement match when the statement amount differs from what is
 * logged on the payment (or its linked transfer) beyond tolerance.
 */
export function checkStatementAmountMatch(
  input: StatementAmountCheckInput,
): StatementAmountCheckResult {
  const { statementAmount, recordedTotal } = input;
  if (
    statementAmount == null ||
    !Number.isFinite(Number(statementAmount)) ||
    Number(statementAmount) <= 0
  ) {
    return { ok: true, diff: 0, reason: null };
  }

  const stmt = round2(Number(statementAmount));
  const rec = round2(Number(recordedTotal));
  const diff = round2(stmt - rec);
  const tol = input.tolerance ?? STATEMENT_AMOUNT_TOLERANCE;

  if (diff > tol) {
    return {
      ok: false,
      diff,
      reason: `Statement shows ₱${fmt(stmt)} but only ₱${fmt(rec)} is logged (₱${fmt(diff)} extra unaccounted). Update the payment or add the missing share/store credit before verifying.`,
    };
  }

  if (diff < -tol) {
    return {
      ok: false,
      diff,
      reason: `Statement shows ₱${fmt(stmt)} but ₱${fmt(rec)} is logged (₱${fmt(Math.abs(diff))} over-logged). Check the payment amount before verifying.`,
    };
  }

  return { ok: true, diff, reason: null };
}

/**
 * "Ref found on statement, amount differs": a statement line whose ref is on our payments
 * but the amounts don't agree. Verifying it as-is buried the difference (found 2026-12-12:
 * a ₱3,000 BDO transfer verified as ₱2,443.65, the ₱556.35 extra never credited). The owner
 * must settle it first:
 * - add_difference: the statement is higher; the missing money is added to one of the
 *   payments (it pays the order down, anything over goes to store credit);
 * - verify_with_reason: any difference, verified as-is with a written reason (fees taken by
 *   a remittance service, money that went to another order and was logged there...).
 */
export type MismatchResolution = 'add_difference' | 'verify_with_reason';

export const MIN_MISMATCH_REASON_LENGTH = 5;

export interface MismatchSettlementInput {
  statementAmount: number;
  recordedSum: number;
  resolution: MismatchResolution;
  reason?: string | null;
  addToPaymentId?: string | null;
  pendingPaymentIds: string[];
}

export type MismatchSettlementPlan =
  | { ok: true; diff: number; action: 'verify' | 'add_difference' | 'verify_with_reason' }
  | { ok: false; diff: number; error: string };

export function planMismatchSettlement(input: MismatchSettlementInput): MismatchSettlementPlan {
  const diff = round2(Number(input.statementAmount) - Number(input.recordedSum));
  if (!Number.isFinite(diff) || !(Number(input.statementAmount) > 0)) {
    return { ok: false, diff: 0, error: 'The statement amount is missing.' };
  }
  if (input.pendingPaymentIds.length === 0) {
    return { ok: false, diff, error: 'None of these payments is still Pending.' };
  }
  // Fixed since the upload (e.g. the missing share was logged): nothing left to settle.
  if (Math.abs(diff) <= STATEMENT_AMOUNT_TOLERANCE) return { ok: true, diff, action: 'verify' };

  if (input.resolution === 'add_difference') {
    if (diff < 0) {
      return {
        ok: false,
        diff,
        error: `₱${fmt(Math.abs(diff))} more is logged than came in, so there is nothing to add. Fix or reject the payment, or verify it with a reason.`,
      };
    }
    if (!input.addToPaymentId || !input.pendingPaymentIds.includes(input.addToPaymentId)) {
      return { ok: false, diff, error: 'Pick the payment that gets the missing amount.' };
    }
    return { ok: true, diff, action: 'add_difference' };
  }

  if ((input.reason || '').trim().length < MIN_MISMATCH_REASON_LENGTH) {
    return { ok: false, diff, error: 'Write why the amounts differ before verifying.' };
  }
  return { ok: true, diff, action: 'verify_with_reason' };
}
