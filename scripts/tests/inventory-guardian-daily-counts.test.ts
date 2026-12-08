import assert from 'node:assert/strict';
import {
  computeCarryOverFromAuditDates,
  isAssignedAuditor,
  resolveStaffDisplayName,
  matchesStaff,
} from '../../src/lib/services/inventory/inventory-guardian-carryover-service';
import {
  AUDIT_COOLDOWN_MS,
  shouldSkipAuditedNegativeStock,
  shouldSkipAuditedPickerIssue,
  partitionQueueForStaff,
  guardianSlotOf,
  sortGuardianAnomalies,
} from '../../src/lib/services/inventory/guardian-queue-partition';
import type { InventoryAnomaly } from '../../src/types';

function makeAnomaly(overrides: Partial<InventoryAnomaly>): InventoryAnomaly {
  return {
    id: overrides.id || 'anom-1',
    productId: overrides.productId || 'prod-1',
    productName: overrides.productName || 'Product 1',
    currentStock: overrides.currentStock ?? -1,
    unfulfilledOrdersCount: overrides.unfulfilledOrdersCount ?? 1,
    unfulfilledQty: overrides.unfulfilledQty ?? 1,
    type: overrides.type || 'picker_shortage',
    severity: overrides.severity || 'high',
    title: overrides.title || 'Title',
    description: overrides.description || 'Desc',
    recommendation: overrides.recommendation || 'Rec',
    detectedAt: overrides.detectedAt || '2026-12-08T00:00:00.000Z',
    memoryContext: overrides.memoryContext,
  };
}

// 1. Carryover: normal 5/day completion -> 0 carryover
{
  const staffMap = new Map<string, Set<string>>([
    ['2026-12-05', new Set(['p1', 'p2', 'p3', 'p4', 'p5'])],
    ['2026-12-07', new Set(['p6', 'p7', 'p8', 'p9', 'p10'])],
  ]);
  const teamActive = new Set(['2026-12-05', '2026-12-07']);
  // 2026-12-06 is Sunday (skipped), 2026-12-08 is holiday/closed (skipped)
  const carry = computeCarryOverFromAuditDates('2026-12-05', '2026-12-09', staffMap, teamActive, true);
  assert.equal(carry, 0, '5/day completion with Sunday and closed holiday should yield 0 carryover');
}

// 2. Carryover: individual absence when teammates worked -> +5, capped at 15
{
  const staffMap = new Map<string, Set<string>>([
    ['2026-12-01', new Set(['p1', 'p2', 'p3', 'p4', 'p5'])],
    // 2026-12-02 missed
    ['2026-12-03', new Set(['p6', 'p7', 'p8', 'p9', 'p10'])], // did 5 when target was 10 -> +5 left
  ]);
  const teamActive = new Set(['2026-12-01', '2026-12-02', '2026-12-03']);
  const carry = computeCarryOverFromAuditDates('2026-12-01', '2026-12-04', staffMap, teamActive, true);
  assert.equal(carry, 5, 'Missing 1 working day when team was active should carry over +5');

  const emptyStaff = new Map<string, Set<string>>();
  const team5Days = new Set(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  const capped = computeCarryOverFromAuditDates('2026-12-01', '2026-12-07', emptyStaff, team5Days, true);
  assert.equal(capped, 15, 'Carryover must be capped at MAX_CARRYOVER (15)');
}

// 3. Carryover: long history (>1000 rows equivalent across 80+ days) resets to 0 when recent days are met
{
  const staffMap = new Map<string, Set<string>>();
  const teamActive = new Set<string>();
  const startMs = new Date('2026-09-18T00:00:00+08:00').getTime();
  const endMs = new Date('2026-12-09T00:00:00+08:00').getTime();
  const DAY = 24 * 60 * 60 * 1000;
  let seq = 0;
  for (let ms = startMs; ms < endMs; ms += DAY) {
    const ph = new Date(ms + 8 * 60 * 60 * 1000);
    if (ph.getUTCDay() === 0) continue;
    const d = ph.toISOString().slice(0, 10);
    if (d === '2026-12-08' || d === '2026-11-30') continue;
    teamActive.add(d);
    const set = new Set<string>();
    for (let i = 0; i < 20; i++) set.add(`prod-${seq++}`);
    staffMap.set(d, set);
  }
  const carry = computeCarryOverFromAuditDates('2026-09-18', '2026-12-09', staffMap, teamActive, true);
  assert.equal(carry, 0, 'Full historical audit map should yield 0 carryover');
}

// 4. Staff identifier matching (word-boundary "al" avoids matching "Geraldizo" / "Valerie")
{
  assert.equal(isAssignedAuditor({ name: 'Jasmin Urs', email: 'jas@gmail.com' }), true);
  assert.equal(isAssignedAuditor({ name: 'Al Pinaka cute', email: 'alpinakacute@gmail.com' }), true);
  assert.equal(isAssignedAuditor({ name: 'Tess Ong', email: 'tess@example.com' }), true);

  assert.equal(isAssignedAuditor({ name: 'Keneth Ornos', email: 'keneth@example.com' }), false);
  assert.equal(isAssignedAuditor({ name: 'Renzy Geraldizo', email: 'reneryneg@gmail.com' }), false);
  assert.equal(isAssignedAuditor({ name: 'Valerie Cruz', email: 'valerie@example.com' }), false);

  assert.equal(resolveStaffDisplayName({ name: 'Jasmin Urs' }), 'Jasmin');
  assert.equal(resolveStaffDisplayName({ name: 'Al Pinaka cute' }), 'Al');
  assert.equal(resolveStaffDisplayName({ name: 'Tess Ong' }), 'Tess');
  assert.equal(resolveStaffDisplayName({ name: 'Renzy Geraldizo' }), undefined);

  assert.equal(matchesStaff('Al Pinaka cute', null, { name: 'Al Pinaka cute' }), true);
  assert.equal(matchesStaff('Renzy Geraldizo', null, { name: 'Al Pinaka cute' }), false);
}

// 5. 7-day cooldown on 0-confirmed picker issues & negative stock
{
  const nowMs = new Date('2026-12-09T09:00:00+08:00').getTime();
  const issueAt = '2026-12-01T10:00:00+08:00';
  const twoDaysAgo = new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString();
  const eightDaysAgo = new Date(nowMs - (AUDIT_COOLDOWN_MS + 60 * 60 * 1000)).toISOString();
  const newerIssueAt = '2026-12-08T10:00:00+08:00';

  assert.equal(
    shouldSkipAuditedPickerIssue({
      lastAudit: { createdAt: twoDaysAgo, physicalCount: 0 },
      latestIssueCreatedAt: issueAt,
      nowMs,
    }),
    true,
    'Should skip picker issue audited 0 within 7 days after issue'
  );

  assert.equal(
    shouldSkipAuditedPickerIssue({
      lastAudit: { createdAt: twoDaysAgo, physicalCount: 0 },
      latestIssueCreatedAt: newerIssueAt,
      nowMs,
    }),
    false,
    'Must NOT skip when a newer issue was reported after the 0 audit'
  );

  assert.equal(
    shouldSkipAuditedPickerIssue({
      lastAudit: { createdAt: eightDaysAgo, physicalCount: 0 },
      latestIssueCreatedAt: '2026-11-25T10:00:00+08:00',
      nowMs,
    }),
    false,
    'Should resurface 0-audited picker issue after 7 days'
  );

  assert.equal(
    shouldSkipAuditedPickerIssue({
      lastAudit: { createdAt: eightDaysAgo, physicalCount: 3 },
      latestIssueCreatedAt: '2026-11-25T10:00:00+08:00',
      nowMs,
    }),
    true,
    'Should skip picker issue where positive stock was found after issue'
  );

  assert.equal(
    shouldSkipAuditedNegativeStock({
      lastAudit: { createdAt: twoDaysAgo, physicalCount: 0 },
      shelfStock: 0,
      nowMs,
    }),
    true,
    'Should skip negative stock confirmed 0 within 7 days when shelfStock is 0'
  );

  assert.equal(
    shouldSkipAuditedNegativeStock({
      lastAudit: { createdAt: twoDaysAgo, physicalCount: 0 },
      shelfStock: 4,
      nowMs,
    }),
    false,
    'Should surface after 24h if shelfStock is now positive'
  );
}

// 6. Per-staff disjoint queue partitioning + rotation + fallback
{
  const items = Array.from({ length: 30 }, (_, i) =>
    makeAnomaly({ id: `a-${i}`, productId: `prod-${String(i).padStart(2, '0')}` })
  );

  const jasQueue = partitionQueueForStaff(items, 'Jasmin', '2026-12-09', 5);
  const alQueue = partitionQueueForStaff(items, 'Al', '2026-12-09', 5);
  const tessQueue = partitionQueueForStaff(items, 'Tess', '2026-12-09', 5);

  assert.equal(jasQueue.length, 5);
  assert.equal(alQueue.length, 5);
  assert.equal(tessQueue.length, 5);

  const allIds = new Set([
    ...jasQueue.map(i => i.productId),
    ...alQueue.map(i => i.productId),
    ...tessQueue.map(i => i.productId),
  ]);
  assert.equal(allIds.size, 15, 'Jasmin, Al, and Tess must receive 15 completely disjoint items');

  // Fallback fills up to limit when backlog < 15
  const smallBacklog = items.slice(0, 4);
  const smallJas = partitionQueueForStaff(smallBacklog, 'Jasmin', '2026-12-09', 5);
  assert.equal(smallJas.length, 4, 'Small backlog tops up from remaining items up to backlog size');

  // Different dates rotate assignments
  const jasNextDay = partitionQueueForStaff(items, 'Jasmin', '2026-12-10', 5).map(i => i.productId);
  const jasSameDay = jasQueue.map(i => i.productId);
  assert.notDeepEqual(jasNextDay, jasSameDay, 'Queue should rotate across dates');
}

// 6b. Short slice tops up from items nobody else is shown before sharing
{
  const date = '2026-12-09';
  const bySlot: string[][] = [[], [], []];
  for (let i = 0; bySlot.some(b => b.length < 8); i++) {
    const id = `top-${i}`;
    const slot = guardianSlotOf(id, date);
    if (bySlot[slot].length < 8) bySlot[slot].push(id);
  }
  // Jasmin (slot 0) has only 2 items; Al and Tess have 8 each.
  const ids = [...bySlot[0].slice(0, 2), ...bySlot[1], ...bySlot[2]];
  const items = ids.map(id => makeAnomaly({ id, productId: id }));

  const jas = partitionQueueForStaff(items, 'Jasmin', date, 5).map(i => i.productId);
  const al = partitionQueueForStaff(items, 'Al', date, 5).map(i => i.productId);
  const tess = partitionQueueForStaff(items, 'Tess', date, 5).map(i => i.productId);

  assert.equal(jas.length, 5);
  assert.deepEqual(al, bySlot[1].slice(0, 5));
  assert.deepEqual(tess, bySlot[2].slice(0, 5));
  const overlap = jas.filter(id => al.includes(id) || tess.includes(id));
  assert.deepEqual(overlap, [], 'Top-up must not take the items Al and Tess are shown');

  // Only when nothing unshown is left may the top-up share items.
  const tiny = [...bySlot[0].slice(0, 1), ...bySlot[1].slice(0, 2)].map(id => makeAnomaly({ id, productId: id }));
  assert.equal(partitionQueueForStaff(tiny, 'Jasmin', date, 5).length, 3);
}

// 7. Priority sorting
{
  const sorted = sortGuardianAnomalies([
    makeAnomaly({ id: '1', productId: 'p1', type: 'picker_shortage', memoryContext: { lastVerifiedAt: '2026-12-01T00:00:00Z' } }),
    makeAnomaly({ id: '2', productId: 'p2', type: 'unrecorded_purchase', memoryContext: {} }),
    makeAnomaly({ id: '3', productId: 'p3', type: 'picker_shortage', memoryContext: { hasMemoryConflict: true } }),
  ]);
  assert.deepEqual(sorted.map(s => s.productId), ['p3', 'p2', 'p1']);
}

console.log('INVENTORY_GUARDIAN_DAILY_COUNTS_TESTS_PASSED');
