import {
  cleanNumericRef,
  isDigitalProofLoggedInPerson,
  isHardFlaggedForStatement,
  isStandardGcashRef,
} from './payment-ref-utils';
import { minutesDiff } from './payment-date-ocr';
import { statementLineHolder } from './statement-line-claims';
import type { StatementTransaction } from './gcash-statement-parser';
import type { PaymentLogItem, StatementAmountMismatch } from '@/types/payment-log.types';

const IN_PERSON_SET = new Set(['Cash', 'COD Payed', 'Shopee Platform Payouts']);
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface Pass2CandidateUnit {
  payment: PaymentLogItem;
  pendingLegs: PaymentLogItem[];
  liveLegs: PaymentLogItem[];
  ownIds: ReadonlySet<string>;
  totalAmount: number;
  ocrAmount: number | null;
  ocrDate: string | null;
  ocrTime: string | null;
  referenceNumber: string | null;
  proofUrl: string | null;
  transferId: string | null;
  hasHardFlag: boolean;
}

function isEligibleDigitalLeg(p: PaymentLogItem): boolean {
  return !IN_PERSON_SET.has(p.payment_method) || isDigitalProofLoggedInPerson(p);
}

function buildUnitFromLegs(
  representative: PaymentLogItem,
  pendingLegs: PaymentLogItem[],
  liveLegs: PaymentLogItem[],
  transferId: string | null,
): Pass2CandidateUnit {
  const ordered = [representative, ...liveLegs.filter((l) => l.id !== representative.id)];
  const ocrLeg = ordered.find((l) => Boolean(l.ocr_payment_date));
  const ocrAmtLeg = ordered.find((l) => l.ocr_amount != null && Number(l.ocr_amount) > 0);
  const refLeg = ordered.find((l) => Boolean(l.reference_number && l.reference_number.trim()));
  const proofLeg = ordered.find((l) => Boolean(l.proof_url));
  const timeLeg = ocrLeg?.ocr_payment_time ? ocrLeg : ordered.find((l) => Boolean(l.ocr_payment_time));

  return {
    payment: representative,
    pendingLegs,
    liveLegs,
    ownIds: new Set(liveLegs.map((l) => l.id)),
    totalAmount: round2(liveLegs.reduce((s, p) => s + Number(p.amount || 0), 0)),
    ocrAmount: ocrAmtLeg ? Number(ocrAmtLeg.ocr_amount) : null,
    ocrDate: ocrLeg?.ocr_payment_date || null,
    ocrTime: timeLeg?.ocr_payment_time || null,
    referenceNumber: refLeg?.reference_number || null,
    proofUrl: proofLeg?.proof_url || null,
    transferId,
    hasHardFlag: liveLegs.some(isHardFlaggedForStatement),
  };
}

/**
 * Builds Pass 2 candidate units for standalone pending payments AND multi-order
 * split transfers (`transfer_id`), summing all live legs of a transfer together.
 */
export function buildPass2CandidateUnits(params: {
  livePayments: PaymentLogItem[];
  verifiedSet: ReadonlySet<string>;
  mismatchPaymentIds: ReadonlySet<string>;
}): Pass2CandidateUnit[] {
  const { livePayments, verifiedSet, mismatchPaymentIds } = params;
  const units: Pass2CandidateUnit[] = [];
  const transferGroups = new Map<string, PaymentLogItem[]>();

  for (const p of livePayments) {
    if (p.transfer_id) {
      const list = transferGroups.get(p.transfer_id) || [];
      list.push(p);
      transferGroups.set(p.transfer_id, list);
      continue;
    }
    if (
      p.status === 'Pending' &&
      !verifiedSet.has(p.id) &&
      !mismatchPaymentIds.has(p.id) &&
      isEligibleDigitalLeg(p) &&
      Number(p.amount) > 0
    ) {
      units.push(buildUnitFromLegs(p, [p], [p], null));
    }
  }

  for (const [transferId, liveLegs] of transferGroups) {
    const pendingLegs = liveLegs.filter(
      (p) => p.status === 'Pending' && !verifiedSet.has(p.id) && !mismatchPaymentIds.has(p.id),
    );
    if (pendingLegs.length === 0) continue;
    if (!liveLegs.some(isEligibleDigitalLeg)) continue;
    const totalAmount = round2(liveLegs.reduce((s, p) => s + Number(p.amount || 0), 0));
    if (!(totalAmount > 0)) continue;

    const withOcrDate = pendingLegs.find((p) => Boolean(p.ocr_payment_date))
      || liveLegs.find((p) => Boolean(p.ocr_payment_date));
    const largestPending = [...pendingLegs].sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    const representative = withOcrDate && withOcrDate.status === 'Pending'
      ? withOcrDate
      : withOcrDate || largestPending;

    units.push(buildUnitFromLegs(representative, pendingLegs, liveLegs, transferId));
  }

  return units;
}

/**
 * Pass 2b: surfaces strictly 1-to-1 unambiguous pairs where exact receipt date+time (±5m)
 * and `ocr_amount` (±₱1) match a free statement line, but logged `totalAmount` differs.
 */
export function findReceiptDateTimeMismatches(params: {
  candidateUnits: Pass2CandidateUnit[];
  remainingTxs: StatementTransaction[];
  claimedRefs: Map<string, string[]>;
  matchedPaymentIds: ReadonlySet<string>;
  matchedTxIndices: ReadonlySet<number>;
  existingMismatchRefs: ReadonlySet<string>;
  tolerance: number;
}): StatementAmountMismatch[] {
  const {
    candidateUnits,
    remainingTxs,
    claimedRefs,
    matchedPaymentIds,
    matchedTxIndices,
    existingMismatchRefs,
    tolerance,
  } = params;

  const dtPairs: { unit: Pass2CandidateUnit; tx: StatementTransaction }[] = [];
  const dtUnitCounts = new Map<string, number>();
  const dtTxCounts = new Map<number, number>();

  for (const unit of candidateUnits) {
    if (matchedPaymentIds.has(unit.payment.id) || unit.hasHardFlag) continue;
    if (!unit.ocrDate || !unit.ocrTime) continue;
    if (unit.ocrAmount === null || !(unit.ocrAmount > 0)) continue;
    if (Math.abs(unit.ocrAmount - unit.totalAmount) <= tolerance) continue;

    const payCleanRef = cleanNumericRef(unit.referenceNumber);
    const payHasStdGcashRef = isStandardGcashRef(unit.referenceNumber);

    for (const tx of remainingTxs) {
      if (matchedTxIndices.has(tx.index) || !tx.refNo || existingMismatchRefs.has(tx.refNo)) continue;
      if (tx.amount === null || Math.abs(tx.amount - unit.ocrAmount) > tolerance) continue;
      if (tx.date !== unit.ocrDate || !tx.time) continue;
      if (Math.abs(minutesDiff(tx.time, unit.ocrTime)) > 5) continue;
      if (statementLineHolder(tx, claimedRefs, unit.ownIds)) continue;
      if (
        payHasStdGcashRef &&
        !tx.isBankOrRemittance &&
        isStandardGcashRef(tx.refNo) &&
        tx.refNo !== payCleanRef
      ) {
        continue;
      }
      dtPairs.push({ unit, tx });
      dtUnitCounts.set(unit.payment.id, (dtUnitCounts.get(unit.payment.id) || 0) + 1);
      dtTxCounts.set(tx.index, (dtTxCounts.get(tx.index) || 0) + 1);
    }
  }

  const out: StatementAmountMismatch[] = [];
  for (const { unit, tx } of dtPairs) {
    if (dtUnitCounts.get(unit.payment.id) !== 1 || dtTxCounts.get(tx.index) !== 1) continue;
    out.push({
      refNo: tx.refNo!,
      statementDate: tx.date,
      statementAmount: tx.amount!,
      statementDesc: tx.description,
      recordedSum: unit.totalAmount,
      matchSource: 'receipt_datetime',
      payments: unit.pendingLegs.map((p) => ({
        id: p.id,
        orderId: p.order_id,
        orderShortId: (p.order_id || '').slice(0, 7).toUpperCase(),
        customerName: p.customer_name,
        amount: Number(p.amount),
        status: p.status,
        proofUrl: p.proof_url,
      })),
    });
  }
  return out;
}
