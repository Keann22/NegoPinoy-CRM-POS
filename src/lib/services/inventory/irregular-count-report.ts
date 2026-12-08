import type {
  IrregularCountMonitorReport,
  IrregularFlagReview,
  StaffIrregularSummary,
} from '@/types/inventory-guardian.types';
import {
  FORTY_EIGHT_HOURS_MS,
  classifyCountSource,
  detectCountConflicts,
  detectRapidFireSessions,
  detectSuspiciousSingleCounts,
  normalizeAuditPerson,
  type RawAuditRow,
  type ShelfLedgerEvent,
} from './irregular-count-rules';

/**
 * Runs all irregular-count detectors and aggregates per-staff summaries.
 * Flags the owners already reviewed (or sent to Recount) carry `reviewed` and
 * don't count in the totals, so the Owner To-Do line clears once handled.
 */
export function analyzeIrregularCounts(
  audits: RawAuditRow[],
  shelfEventsByProduct: Map<string, ShelfLedgerEvent[]>,
  days: number,
  nowMs = Date.now(),
  reviews: Map<string, IrregularFlagReview> = new Map()
): IrregularCountMonitorReport {
  const windowStartMs = nowMs - days * 24 * 60 * 60 * 1000;
  const recent48hMs = nowMs - FORTY_EIGHT_HOURS_MS;

  const withReview = <T extends { id: string; reviewed: IrregularFlagReview | null }>(list: T[]): T[] =>
    list.map((f) => ({ ...f, reviewed: reviews.get(f.id) ?? null }));
  const rapidSessions = withReview(detectRapidFireSessions(audits, windowStartMs));
  const conflicts = withReview(detectCountConflicts(audits, shelfEventsByProduct, windowStartMs));
  const suspiciousSingles = withReview(detectSuspiciousSingleCounts(audits, windowStartMs));
  const open = <T extends { reviewed: IrregularFlagReview | null }>(list: T[]) => list.filter((f) => !f.reviewed);
  const openRapid = open(rapidSessions);
  const openConflicts = open(conflicts);
  const openSingles = open(suspiciousSingles);

  const summaryMap = new Map<string, StaffIrregularSummary>();
  const ensureStaff = (name: string): StaffIrregularSummary => {
    const cur = summaryMap.get(name);
    if (cur) return cur;
    const created: StaffIrregularSummary = {
      staffName: name,
      guardianCount: 0,
      guardianUnder10sCount: 0,
      guardianUnder10sPct: 0,
      rapidSessionCount: 0,
      conflictCount: 0,
      falseZeroCount: 0,
      wipedToZeroCount: 0,
      singleFlagCount: 0,
    };
    summaryMap.set(name, created);
    return created;
  };

  // Track Guardian <=10s rate per staff across the window
  const guardianByStaff = new Map<string, number[]>();
  for (const a of audits) {
    const ms = new Date(a.createdAt).getTime();
    if (!Number.isFinite(ms) || ms < windowStartMs) continue;
    const person = normalizeAuditPerson(a.actorName);
    if (person.isOwner) continue;
    ensureStaff(person.label);
    if (classifyCountSource(a.notes) === 'Guardian') {
      const list = guardianByStaff.get(person.label) || [];
      list.push(ms);
      guardianByStaff.set(person.label, list);
    }
  }

  guardianByStaff.forEach((times, staffName) => {
    const sorted = [...times].sort((a, b) => a - b);
    const s = ensureStaff(staffName);
    s.guardianCount = sorted.length;
    let under10 = 0;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] - sorted[i - 1] <= 10_000) under10 += 1;
    }
    s.guardianUnder10sCount = under10;
    s.guardianUnder10sPct = sorted.length > 0 ? Math.round((under10 / sorted.length) * 100) : 0;
  });

  for (const rs of rapidSessions) {
    ensureStaff(rs.staffName).rapidSessionCount += 1;
  }
  for (const c of conflicts) {
    const s = ensureStaff(c.first.staffName);
    s.conflictCount += 1;
    if (c.conflictType === 'false_zero') s.falseZeroCount += 1;
    if (c.conflictType === 'wiped_to_zero') s.wipedToZeroCount += 1;
  }
  for (const f of suspiciousSingles) {
    ensureStaff(f.staffName).singleFlagCount += 1;
  }

  const staffSummaries = Array.from(summaryMap.values()).sort((a, b) => {
    const scoreA = a.rapidSessionCount + a.conflictCount + a.singleFlagCount;
    const scoreB = b.rapidSessionCount + b.conflictCount + b.singleFlagCount;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.staffName.localeCompare(b.staffName);
  });

  const recent48hFlags =
    openRapid.filter((r) => new Date(r.endTime).getTime() >= recent48hMs).length +
    openConflicts.filter((c) => new Date(c.second.createdAt).getTime() >= recent48hMs).length +
    openSingles.filter((f) => new Date(f.createdAt).getTime() >= recent48hMs).length;
  const openTotal = openRapid.length + openConflicts.length + openSingles.length;

  return {
    days,
    generatedAt: new Date(nowMs).toISOString(),
    totals: {
      rapidSessions: openRapid.length,
      conflicts: openConflicts.length,
      suspiciousSingles: openSingles.length,
      totalFlags: openTotal,
      recent48hFlags,
      reviewedFlags: rapidSessions.length + conflicts.length + suspiciousSingles.length - openTotal,
    },
    staffSummaries,
    rapidSessions,
    conflicts,
    suspiciousSingles,
  };
}
