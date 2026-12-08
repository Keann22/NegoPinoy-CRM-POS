import type {
  CountSourceKind,
  IrregularConflictKind,
  IrregularConflictType,
  IrregularCountConflict,
  IrregularRapidSession,
  IrregularRapidSessionItem,
  IrregularSingleCount,
} from '@/types/inventory-guardian.types';
import { scoreShelfCount } from './count-match';

export interface RawAuditRow {
  id: string;
  productId: string;
  productName: string;
  sku: string | null;
  currentShelfStock: number | null;
  physicalCount: number | null;
  systemStockBefore: number | null;
  systemStockAfter: number | null;
  discrepancy: number | null;
  actorName: string | null;
  notes: string | null;
  createdAt: string;
}

/** A shelf change between two counts: pick (-), put back / receive / return (+). */
export interface ShelfLedgerEvent {
  ms: number;
  qty: number;
}

/** Fast sessions are only suspicious when they zeroed this many stocked items. */
export const MIN_ZEROED_STOCKED_ITEMS = 2;

const TEN_MINUTES_MS = 10 * 60 * 1000;
export const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

function phDate(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(iso));
}

function scoreAudit(a: RawAuditRow) {
  return scoreShelfCount({
    physical_count: a.physicalCount,
    system_stock_before: a.systemStockBefore,
    system_stock_after: a.systemStockAfter,
    discrepancy: a.discrepancy,
  });
}

export function classifyCountSource(notes?: string | null): CountSourceKind {
  const n = (notes || '').trim();
  if (!n || n === 'Physical count verified') return 'Guardian';
  if (/picker|picking/i.test(n)) return 'Picker';
  if (/procurement/i.test(n)) return 'Procurement';
  if (/recount/i.test(n)) return 'Pabilang';
  return 'Other';
}

export function normalizeAuditPerson(actorName?: string | null): { label: string; isOwner: boolean } {
  const raw = (actorName || '').trim();
  const lower = raw.toLowerCase();
  if (
    !lower ||
    lower.includes('keneth') ||
    lower.includes('ornos') ||
    lower.includes('owner') ||
    lower.includes('admin') ||
    lower === 'system'
  ) {
    return { label: 'Owner (Keneth)', isOwner: true };
  }
  if (lower.includes('jas')) return { label: 'Jasmin', isOwner: false };
  if (/\bal\b/i.test(raw)) return { label: 'Al', isOwner: false };
  if (lower.includes('tess')) return { label: 'Tess', isOwner: false };
  return { label: raw || 'Staff', isOwner: false };
}

/**
 * Detects rapid-fire Guardian counting sessions (items submitted <= 10s apart or
 * <= 12s avg with >= 80% zeros) by non-owner staff that zeroed at least
 * MIN_ZEROED_STOCKED_ITEMS items the shelf said had stock. Fast zeros on empty
 * (ghost negative) shelves are normal: confirming an empty bin takes seconds, and
 * staff may count on paper first and type the numbers in afterwards.
 */
export function detectRapidFireSessions(
  audits: RawAuditRow[],
  windowStartMs: number
): IrregularRapidSession[] {
  const grouped = new Map<string, { staffName: string; date: string; rows: RawAuditRow[] }>();

  for (const a of audits) {
    const ms = new Date(a.createdAt).getTime();
    if (!Number.isFinite(ms) || ms < windowStartMs) continue;
    const person = normalizeAuditPerson(a.actorName);
    if (person.isOwner) continue;
    if (classifyCountSource(a.notes) !== 'Guardian') continue;

    const date = phDate(a.createdAt);
    const key = `${person.label}::${date}`;
    const entry = grouped.get(key) || { staffName: person.label, date, rows: [] };
    entry.rows.push(a);
    grouped.set(key, entry);
  }

  const sessions: IrregularRapidSession[] = [];

  grouped.forEach(({ staffName, date, rows }) => {
    const sorted = [...rows].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    const chunks: RawAuditRow[][] = [];
    let current: RawAuditRow[] = [];

    for (const r of sorted) {
      if (current.length === 0) {
        current.push(r);
        continue;
      }
      const prevMs = new Date(current[current.length - 1].createdAt).getTime();
      const curMs = new Date(r.createdAt).getTime();
      if (curMs - prevMs > TEN_MINUTES_MS) {
        chunks.push(current);
        current = [r];
      } else {
        current.push(r);
      }
    }
    if (current.length > 0) chunks.push(current);

    chunks.forEach((chunk) => {
      if (chunk.length < 3) return;
      const startTime = chunk[0].createdAt;
      const endTime = chunk[chunk.length - 1].createdAt;
      const durationSec = Math.max(
        1,
        Math.round((new Date(endTime).getTime() - new Date(startTime).getTime()) / 1000)
      );

      let under10sCount = 0;
      let zeroCount = 0;
      let zeroedStockCount = 0;

      const items: IrregularRapidSessionItem[] = chunk.map((row, i) => {
        const gapSecFromPrev =
          i === 0
            ? null
            : Math.max(
                0,
                Math.round(
                  (new Date(row.createdAt).getTime() - new Date(chunk[i - 1].createdAt).getTime()) / 1000
                )
              );
        if (gapSecFromPrev !== null && gapSecFromPrev <= 10) {
          under10sCount += 1;
        }
        const count = row.physicalCount ?? 0;
        if (count === 0) zeroCount += 1;
        const { shelfBefore, shelfDiff } = scoreAudit(row);
        if (count === 0 && ((shelfBefore ?? 0) >= 1 || shelfDiff < 0)) {
          zeroedStockCount += 1;
        }
        return {
          id: row.id,
          productId: row.productId,
          productName: row.productName,
          physicalCount: count,
          shelfBefore,
          discrepancy: shelfDiff,
          createdAt: row.createdAt,
          gapSecFromPrev,
        };
      });

      const avgSecPerItem = Math.round((durationSec / chunk.length) * 10) / 10;
      const isRapid =
        under10sCount >= Math.ceil((chunk.length - 1) / 2) ||
        (avgSecPerItem <= 12 && zeroCount / chunk.length >= 0.8);

      if (isRapid && zeroedStockCount >= MIN_ZEROED_STOCKED_ITEMS) {
        sessions.push({
          id: `rapid:${chunk[0].id}`,
          staffName,
          date,
          startTime,
          endTime,
          durationSec,
          itemCount: chunk.length,
          zeroCount,
          under10sCount,
          avgSecPerItem,
          zeroedStockCount,
          items,
          reviewed: null,
        });
      }
    });
  });

  return sessions.sort((a, b) => b.startTime.localeCompare(a.startTime));
}

function netShelfChangeBetween(events: ShelfLedgerEvent[] | undefined, startMs: number, endMs: number): number {
  if (!events || events.length === 0) return 0;
  let total = 0;
  for (const e of events) {
    if (e.ms > startMs && e.ms < endMs) total += e.qty;
  }
  return total;
}

/**
 * Detects count contradictions on the same product within 48 hours: the second
 * count doesn't match the first count plus what the shelf ledger
 * (shelf_stock_movements: picks, put-backs, receiving, returns) says happened
 * in between. Order creation/edit movements say nothing about the shelf.
 */
export function detectCountConflicts(
  audits: RawAuditRow[],
  shelfEventsByProduct: Map<string, ShelfLedgerEvent[]>,
  windowStartMs: number
): IrregularCountConflict[] {
  const byProduct = new Map<string, RawAuditRow[]>();
  for (const a of audits) {
    if (!a.productId || a.physicalCount == null) continue;
    const list = byProduct.get(a.productId) || [];
    list.push(a);
    byProduct.set(a.productId, list);
  }

  const conflicts: IrregularCountConflict[] = [];

  byProduct.forEach((rows, productId) => {
    const sorted = [...rows].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    const events = shelfEventsByProduct.get(productId);

    for (let i = 0; i < sorted.length - 1; i++) {
      const first = sorted[i];
      const second = sorted[i + 1];
      const firstMs = new Date(first.createdAt).getTime();
      const secondMs = new Date(second.createdAt).getTime();
      if (!Number.isFinite(firstMs) || !Number.isFinite(secondMs)) continue;
      if (secondMs < windowStartMs) continue;
      if (secondMs - firstMs > FORTY_EIGHT_HOURS_MS) continue;

      const firstPerson = normalizeAuditPerson(first.actorName);
      if (firstPerson.isOwner) continue;

      const c1 = first.physicalCount ?? 0;
      const c2 = second.physicalCount ?? 0;
      if (c1 === c2) continue;

      const shelfChangeBetween = netShelfChangeBetween(events, firstMs, secondMs);
      const expectedCount = Math.max(0, c1 + shelfChangeBetween);
      if (c2 === expectedCount) continue;

      let conflictType: IrregularConflictType;
      if (c1 === 0 && c2 > expectedCount) {
        // Pieces appeared that the ledger can't explain: the 0 was likely wrong.
        conflictType = 'false_zero';
      } else if (c1 > 0 && c2 === 0) {
        conflictType = 'wiped_to_zero';
      } else {
        if (Math.abs(c2 - expectedCount) < 2) continue;
        conflictType = 'qty_mismatch';
      }

      const secondPerson = normalizeAuditPerson(second.actorName);
      const conflictKind: IrregularConflictKind = secondPerson.isOwner
        ? 'owner_correction'
        : firstPerson.label === secondPerson.label
          ? 'self_contradiction'
          : 'staff_vs_staff';

      conflicts.push({
        id: `conflict:${first.id}:${second.id}`,
        productId,
        productName: second.productName || first.productName,
        sku: second.sku ?? first.sku,
        currentShelfStock: second.currentShelfStock ?? first.currentShelfStock,
        conflictKind,
        conflictType,
        hoursApart: Math.round(((secondMs - firstMs) / (60 * 60 * 1000)) * 10) / 10,
        shelfChangeBetween,
        expectedCount,
        reviewed: null,
        first: {
          staffName: firstPerson.label,
          source: classifyCountSource(first.notes),
          count: c1,
          createdAt: first.createdAt,
        },
        second: {
          staffName: secondPerson.label,
          source: classifyCountSource(second.notes),
          count: c2,
          createdAt: second.createdAt,
        },
      });
    }
  });

  return conflicts.sort((a, b) => b.second.createdAt.localeCompare(a.second.createdAt));
}

/**
 * Flags individual counts that either zeroed out a positive shelf (>= 2 pcs)
 * or entered an extreme spike (>= 100 pcs and >= +50 above expected shelf).
 */
export function detectSuspiciousSingleCounts(
  audits: RawAuditRow[],
  windowStartMs: number
): IrregularSingleCount[] {
  const flags: IrregularSingleCount[] = [];

  for (const a of audits) {
    const ms = new Date(a.createdAt).getTime();
    if (!Number.isFinite(ms) || ms < windowStartMs) continue;
    if (a.physicalCount == null) continue;
    const person = normalizeAuditPerson(a.actorName);
    if (person.isOwner) continue;

    const { shelfBefore, shelfDiff } = scoreAudit(a);
    const count = a.physicalCount;

    if (count === 0 && shelfBefore !== null && shelfBefore >= 2) {
      flags.push({
        id: `single:${a.id}`,
        productId: a.productId,
        productName: a.productName,
        sku: a.sku,
        staffName: person.label,
        source: classifyCountSource(a.notes),
        kind: 'zeroed_positive',
        physicalCount: count,
        shelfBefore,
        discrepancy: shelfDiff,
        createdAt: a.createdAt,
        notes: a.notes,
        reviewed: null,
      });
    } else if (count >= 100 && (shelfBefore === null || count >= shelfBefore + 50)) {
      flags.push({
        id: `single:${a.id}`,
        productId: a.productId,
        productName: a.productName,
        sku: a.sku,
        staffName: person.label,
        source: classifyCountSource(a.notes),
        kind: 'extreme_spike',
        physicalCount: count,
        shelfBefore: shelfBefore ?? 0,
        discrepancy: shelfDiff,
        createdAt: a.createdAt,
        notes: a.notes,
        reviewed: null,
      });
    }
  }

  return flags.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
