import type {
  ReceivableHealthBand,
  ReceivableHealthSummary,
  SalesIncentiveEstimate,
} from '@/types';

const PH_OFFSET_MS = 8 * 3_600_000;
const SHIFT_START_HOUR = 8; // 8:00 AM PH (first shift starts 8:00 AM)
const SHIFT_END_HOUR = 21; // 9:00 PM PH (covers afternoon shift starting 12:00 PM)
const DAY_MS = 86_400_000;

/**
 * Excludes Gold/Jewelry category products from Big Items incentives.
 * Checks product category only so color variants like "Korean Utensils Gold" still qualify.
 */
export function isGoldCategory(category: string | null | undefined): boolean {
  if (!category) return false;
  return /\b(gold|jewelry|jewellery|alahas)\b/i.test(category);
}

export function isPerfumeKitProduct(name: string | null | undefined): boolean {
  if (!name) return false;
  return /perfume\s*kit/i.test(name);
}

/**
 * Estimates payout under the owner's current ladderized scheme:
 * - 0.4% of total shipped sales once >= ₱310,000
 * - Big Items (₱1,600+, non-Gold): ₱0–130k (0%), +₱65k (2%), +₱65k (3%), +₱65k+ (3.5%)
 * - Perfume Kit: ₱100 per kit
 */
export function computeCurrentSchemeEstimate(params: {
  shippedSales: number;
  bigItemsShippedAmount: number;
  perfumeKitQty: number;
}): SalesIncentiveEstimate {
  const { shippedSales, bigItemsShippedAmount, perfumeKitQty } = params;
  const salesIncentiveEstimate = shippedSales >= 310_000 ? Math.round(shippedSales * 0.004) : 0;

  const tier1 = Math.min(Math.max(bigItemsShippedAmount - 130_000, 0), 65_000) * 0.02;
  const tier2 = Math.min(Math.max(bigItemsShippedAmount - 195_000, 0), 65_000) * 0.03;
  const tier3 = Math.max(bigItemsShippedAmount - 260_000, 0) * 0.035;
  const bigItemsIncentiveEstimate = Math.round(tier1 + tier2 + tier3);

  const perfumeKitBonusEstimate = Math.max(0, Math.round(perfumeKitQty)) * 100;

  return {
    salesIncentiveEstimate,
    bigItemsIncentiveEstimate,
    perfumeKitBonusEstimate,
    totalEstimate: salesIncentiveEstimate + bigItemsIncentiveEstimate + perfumeKitBonusEstimate,
  };
}

/**
 * 3-band receivables health classification:
 * - Green: not past due_date, or paid within 30 days
 * - Amber (Needs Nudge): 1–14 days past due, or 31–45 days since last payment
 * - Red (Stalled): 15+ days past due, or 46+ days silent
 */
export function classifyReceivableBand(params: {
  nextDueDate: string | null;
  lastPaymentOrOrderDate: string;
  nowMs: number;
}): { band: ReceivableHealthBand; daysMetric: number } {
  const { nextDueDate, lastPaymentOrOrderDate, nowMs } = params;
  if (nextDueDate) {
    const dueMs = new Date(nextDueDate).getTime();
    if (!Number.isNaN(dueMs)) {
      const daysPastDue = Math.floor((nowMs - dueMs) / DAY_MS);
      if (daysPastDue <= 0) return { band: 'green', daysMetric: 0 };
      if (daysPastDue <= 14) return { band: 'amber', daysMetric: daysPastDue };
      return { band: 'red', daysMetric: daysPastDue };
    }
  }
  const refMs = new Date(lastPaymentOrOrderDate).getTime();
  const daysSilent = Number.isNaN(refMs) ? 0 : Math.max(0, Math.floor((nowMs - refMs) / DAY_MS));
  if (daysSilent <= 30) return { band: 'green', daysMetric: daysSilent };
  if (daysSilent <= 45) return { band: 'amber', daysMetric: daysSilent };
  return { band: 'red', daysMetric: daysSilent };
}

/**
 * Computes elapsed minutes strictly within 08:00–21:00 Asia/Manila (UTC+8)
 * to reflect shifting coverage without penalizing overnight customer messages.
 */
export function computeBusinessHoursMinutes(startIso: string, endIso: string): number {
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return 0;

  const startPh = startMs + PH_OFFSET_MS;
  const endPh = endMs + PH_OFFSET_MS;

  const d0 = new Date(startPh);
  let cursorDayMs = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate());
  const d1 = new Date(endPh);
  const lastDayMs = Date.UTC(d1.getUTCFullYear(), d1.getUTCMonth(), d1.getUTCDate());

  let totalMs = 0;
  // Cap iterations defensively in case of malformed ancient timestamps
  let steps = 0;
  while (cursorDayMs <= lastDayMs && steps < 90) {
    const winStart = cursorDayMs + SHIFT_START_HOUR * 3_600_000;
    const winEnd = cursorDayMs + SHIFT_END_HOUR * 3_600_000;
    const overlapStart = Math.max(startPh, winStart);
    const overlapEnd = Math.min(endPh, winEnd);
    if (overlapEnd > overlapStart) totalMs += overlapEnd - overlapStart;
    cursorDayMs += DAY_MS;
    steps++;
  }
  return Math.round(totalMs / 60_000);
}

export function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
}

export function createEmptyReceivableSummary(): ReceivableHealthSummary {
  return {
    totalOrders: 0,
    totalAmount: 0,
    greenCount: 0,
    amberCount: 0,
    redCount: 0,
    greenAmount: 0,
    amberAmount: 0,
    redAmount: 0,
    healthPct: null,
  };
}

export function addReceivableToSummary(
  summary: ReceivableHealthSummary,
  band: ReceivableHealthBand,
  amount: number
): void {
  summary.totalOrders += 1;
  summary.totalAmount += amount;
  if (band === 'green') {
    summary.greenCount += 1;
    summary.greenAmount += amount;
  } else if (band === 'amber') {
    summary.amberCount += 1;
    summary.amberAmount += amount;
  } else {
    summary.redCount += 1;
    summary.redAmount += amount;
  }
  summary.healthPct =
    summary.totalAmount > 0 ? Math.round((summary.greenAmount / summary.totalAmount) * 100) : null;
}

export function mergeReceivableSummaries(list: ReceivableHealthSummary[]): ReceivableHealthSummary {
  const out = createEmptyReceivableSummary();
  for (const s of list) {
    out.totalOrders += s.totalOrders;
    out.totalAmount += s.totalAmount;
    out.greenCount += s.greenCount;
    out.amberCount += s.amberCount;
    out.redCount += s.redCount;
    out.greenAmount += s.greenAmount;
    out.amberAmount += s.amberAmount;
    out.redAmount += s.redAmount;
  }
  out.healthPct = out.totalAmount > 0 ? Math.round((out.greenAmount / out.totalAmount) * 100) : null;
  return out;
}
