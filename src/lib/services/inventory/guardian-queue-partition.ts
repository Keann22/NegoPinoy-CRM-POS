import type { InventoryAnomaly } from '@/types';

export const AUDIT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export const ASSIGNED_AUDITOR_SLOTS = ['Jasmin', 'Al', 'Tess'] as const;

export interface AuditSnapshot {
  createdAt: string;
  physicalCount?: number | null;
}

/**
 * Determines whether a negative-stock anomaly should be skipped because it was
 * recently audited. Always skips within 24h; also skips up to 7 days when
 * staff already confirmed 0 and the shelf is still 0.
 */
export function shouldSkipAuditedNegativeStock(params: {
  lastAudit?: AuditSnapshot;
  shelfStock: number;
  nowMs?: number;
}): boolean {
  const { lastAudit, shelfStock, nowMs = Date.now() } = params;
  if (!lastAudit?.createdAt) return false;

  const auditMs = new Date(lastAudit.createdAt).getTime();
  if (!Number.isFinite(auditMs)) return false;

  const ageMs = nowMs - auditMs;
  if (ageMs < ONE_DAY_MS) return true;

  return ageMs < AUDIT_COOLDOWN_MS && lastAudit.physicalCount === 0 && shelfStock === 0;
}

/**
 * Determines whether an open picker shortage issue should be skipped.
 * Always shows if a newer shortage was reported after the last audit.
 * Skips if stock > 0 was found after the issue, or if 0 was confirmed within 7 days.
 */
export function shouldSkipAuditedPickerIssue(params: {
  lastAudit?: AuditSnapshot;
  latestIssueCreatedAt?: string | null;
  nowMs?: number;
}): boolean {
  const { lastAudit, latestIssueCreatedAt, nowMs = Date.now() } = params;
  if (!lastAudit?.createdAt || !latestIssueCreatedAt) return false;

  const auditMs = new Date(lastAudit.createdAt).getTime();
  const issueMs = new Date(latestIssueCreatedAt).getTime();
  if (!Number.isFinite(auditMs) || !Number.isFinite(issueMs)) return false;

  if (auditMs <= issueMs) return false;

  if (typeof lastAudit.physicalCount === 'number' && lastAudit.physicalCount > 0) {
    return true;
  }

  return lastAudit.physicalCount === 0 && nowMs - auditMs < AUDIT_COOLDOWN_MS;
}

/**
 * Sorts anomalies by priority:
 * 1. Memory conflicts first
 * 2. Unrecorded purchases before picker shortages
 * 3. Never-audited or oldest lastVerifiedAt first
 * 4. Deterministic productId tie-breaker
 */
export function sortGuardianAnomalies(anomalies: InventoryAnomaly[]): InventoryAnomaly[] {
  return [...anomalies].sort((a, b) => {
    const conflictA = a.memoryContext?.hasMemoryConflict ? 1 : 0;
    const conflictB = b.memoryContext?.hasMemoryConflict ? 1 : 0;
    if (conflictA !== conflictB) return conflictB - conflictA;

    const typeRankA = a.type === 'unrecorded_purchase' ? 0 : 1;
    const typeRankB = b.type === 'unrecorded_purchase' ? 0 : 1;
    if (typeRankA !== typeRankB) return typeRankA - typeRankB;

    const verifiedA = a.memoryContext?.lastVerifiedAt || '';
    const verifiedB = b.memoryContext?.lastVerifiedAt || '';
    if (verifiedA !== verifiedB) {
      if (!verifiedA) return -1;
      if (!verifiedB) return 1;
      return verifiedA.localeCompare(verifiedB);
    }

    return a.productId.localeCompare(b.productId);
  });
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Which staff slot (index into ASSIGNED_AUDITOR_SLOTS) owns a product on a PH date. */
export function guardianSlotOf(productId: string, phDateStr: string): number {
  return fnv1a32(`${phDateStr}:${productId}`) % ASSIGNED_AUDITOR_SLOTS.length;
}

/**
 * Partitions pending anomalies into disjoint per-staff buckets using a deterministic
 * hash of `${phDateStr}:${item.productId}` mod 3. A short bucket is topped up first
 * from items the other staff are not being shown, and only then from shared items.
 */
export function partitionQueueForStaff<T extends { productId: string }>(
  pending: T[],
  staffName: string | undefined,
  phDateStr: string,
  limit: number
): T[] {
  if (limit <= 0 || pending.length === 0) return [];

  const slotIndex = ASSIGNED_AUDITOR_SLOTS.indexOf(
    staffName as (typeof ASSIGNED_AUDITOR_SLOTS)[number]
  );
  if (slotIndex < 0) return pending.slice(0, limit);

  const bucketOf = (item: T) => guardianSlotOf(item.productId, phDateStr);

  const selected: T[] = [];
  const selectedIds = new Set<string>();
  const take = (item: T) => {
    selected.push(item);
    selectedIds.add(item.productId);
  };

  for (const item of pending) {
    if (selected.length >= limit) break;
    if (bucketOf(item) === slotIndex) take(item);
  }
  if (selected.length >= limit) return selected;

  // Top-up when this person's slice is short. The other staff are shown the first
  // items of their own slices, so take what's left after those first (each other
  // slice's first `limit` items, using this person's limit as the estimate);
  // only when that runs out too, share items with someone else.
  const shownToOthers = new Set<string>();
  const shownCount = ASSIGNED_AUDITOR_SLOTS.map(() => 0);
  for (const item of pending) {
    const bucket = bucketOf(item);
    if (bucket === slotIndex || shownCount[bucket] >= limit) continue;
    shownCount[bucket]++;
    shownToOthers.add(item.productId);
  }

  for (const item of pending) {
    if (selected.length >= limit) break;
    if (!selectedIds.has(item.productId) && !shownToOthers.has(item.productId)) take(item);
  }
  for (const item of pending) {
    if (selected.length >= limit) break;
    if (!selectedIds.has(item.productId)) take(item);
  }

  return selected;
}
