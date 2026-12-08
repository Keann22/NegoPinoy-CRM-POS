import assert from 'node:assert/strict';
import { analyzeIrregularCounts } from '../../src/lib/services/inventory/irregular-count-report';
import {
  classifyCountSource,
  detectCountConflicts,
  detectRapidFireSessions,
  detectSuspiciousSingleCounts,
  normalizeAuditPerson,
  type RawAuditRow,
} from '../../src/lib/services/inventory/irregular-count-rules';

function makeAudit(overrides: Partial<RawAuditRow>): RawAuditRow {
  return {
    id: overrides.id || 'aud-1',
    productId: overrides.productId || 'prod-1',
    productName: overrides.productName || 'Test Product',
    sku: overrides.sku ?? null,
    currentShelfStock: overrides.currentShelfStock ?? 0,
    physicalCount: overrides.physicalCount ?? 0,
    systemStockBefore: overrides.systemStockBefore ?? -1,
    systemStockAfter: overrides.systemStockAfter ?? -1,
    discrepancy: overrides.discrepancy ?? 0,
    actorName: overrides.actorName ?? 'Al Pinaka cute',
    notes: overrides.notes ?? 'Physical count verified',
    createdAt: overrides.createdAt ?? '2026-12-07T01:00:00.000Z',
  };
}

// 1. Person & source classification
{
  assert.deepEqual(normalizeAuditPerson('Keneth Ornos'), { label: 'Owner (Keneth)', isOwner: true });
  assert.deepEqual(normalizeAuditPerson('Jasmin Urs'), { label: 'Jasmin', isOwner: false });
  assert.deepEqual(normalizeAuditPerson('Al Pinaka cute'), { label: 'Al', isOwner: false });
  assert.deepEqual(normalizeAuditPerson('Tess Ong'), { label: 'Tess', isOwner: false });

  assert.equal(classifyCountSource('Physical count verified'), 'Guardian');
  assert.equal(classifyCountSource('Counted by picker Tess Ong while picking #123'), 'Picker');
  assert.equal(classifyCountSource('[Procurement Direct Edit] Target Unallocated: 5'), 'Procurement');
  assert.equal(classifyCountSource('Recount requested by Keneth Ornos'), 'Pabilang');
}

// 2. Rapid-fire Guardian session detection
{
  const nowMs = new Date('2026-12-09T01:00:00.000Z').getTime();
  const windowStart = nowMs - 14 * 86400000;

  // 5 Guardian items in 20 seconds by Al, 2 of them zeroed a stocked shelf -> flagged
  const fastAudits: RawAuditRow[] = [0, 4, 8, 13, 18].map((sec, idx) =>
    makeAudit({
      id: `fast-${idx}`,
      productId: `p-${idx}`,
      productName: `Fast Product ${idx}`,
      actorName: 'Al Pinaka cute',
      physicalCount: 0,
      systemStockBefore: idx <= 1 ? 5 : -1,
      systemStockAfter: idx <= 1 ? 0 : -1,
      discrepancy: idx <= 1 ? -5 : 0,
      createdAt: new Date(new Date('2026-12-07T01:30:00.000Z').getTime() + sec * 1000).toISOString(),
    })
  );

  // Slow 90s/item session by Tess -> NOT flagged
  const slowAudits: RawAuditRow[] = [0, 90, 180, 270].map((sec, idx) =>
    makeAudit({
      id: `slow-${idx}`,
      productId: `ps-${idx}`,
      actorName: 'Tess Ong',
      physicalCount: idx % 2 === 0 ? 3 : 0,
      createdAt: new Date(new Date('2026-12-07T02:00:00.000Z').getTime() + sec * 1000).toISOString(),
    })
  );

  // Fast Owner session -> ignored
  const ownerAudits: RawAuditRow[] = [0, 2, 4, 6].map((sec, idx) =>
    makeAudit({
      id: `own-${idx}`,
      productId: `po-${idx}`,
      actorName: 'Keneth Ornos',
      physicalCount: 0,
      createdAt: new Date(new Date('2026-12-07T03:00:00.000Z').getTime() + sec * 1000).toISOString(),
    })
  );

  // Fast zeros by Jasmin on empty (ghost negative) shelves -> NOT flagged
  const emptyShelfAudits: RawAuditRow[] = [0, 3, 6, 9, 12].map((sec, idx) =>
    makeAudit({
      id: `empty-${idx}`,
      productId: `pe-${idx}`,
      actorName: 'Jasmin Urs',
      physicalCount: 0,
      createdAt: new Date(new Date('2026-12-07T04:00:00.000Z').getTime() + sec * 1000).toISOString(),
    })
  );

  const sessions = detectRapidFireSessions(
    [...fastAudits, ...slowAudits, ...ownerAudits, ...emptyShelfAudits],
    windowStart
  );
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].staffName, 'Al');
  assert.equal(sessions[0].itemCount, 5);
  assert.equal(sessions[0].zeroedStockCount, 2);
  assert.equal(sessions[0].id, 'rapid:fast-0', 'Session id stays stable (first count id)');
}

// 3. Conflict detection: false_zero, wiped_to_zero, owner_correction; the shelf ledger explains the rest
{
  const nowMs = new Date('2026-12-09T01:00:00.000Z').getTime();
  const windowStart = nowMs - 14 * 86400000;

  const audits: RawAuditRow[] = [
    // Case A: Al counts 0, Owner corrects to 3 two hours later (no restock) -> false_zero + owner_correction
    makeAudit({
      id: 'a1',
      productId: 'prod-a',
      productName: 'Standfan',
      actorName: 'Al Pinaka cute',
      physicalCount: 0,
      createdAt: '2026-12-08T01:00:00.000Z',
    }),
    makeAudit({
      id: 'a2',
      productId: 'prod-a',
      productName: 'Standfan',
      actorName: 'Keneth Ornos',
      notes: '[Procurement Direct Edit]',
      physicalCount: 3,
      createdAt: '2026-12-08T03:00:00.000Z',
    }),

    // Case B: Jasmin counts 5, Tess wipes to 0 next day (no restock, 0 sales) -> wiped_to_zero + staff_vs_staff
    makeAudit({
      id: 'b1',
      productId: 'prod-b',
      productName: 'Basin',
      actorName: 'Jasmin Urs',
      notes: 'Recount requested',
      physicalCount: 5,
      createdAt: '2026-12-07T02:00:00.000Z',
    }),
    makeAudit({
      id: 'b2',
      productId: 'prod-b',
      productName: 'Basin',
      actorName: 'Tess Ong',
      physicalCount: 0,
      createdAt: '2026-12-08T01:00:00.000Z',
    }),

    // Case C: Al counts 0, Tess counts 10 after 10 were received -> MUST be skipped
    makeAudit({
      id: 'c1',
      productId: 'prod-c',
      productName: 'Restocked Item',
      actorName: 'Al Pinaka cute',
      physicalCount: 0,
      createdAt: '2026-12-07T01:00:00.000Z',
    }),
    makeAudit({
      id: 'c2',
      productId: 'prod-c',
      productName: 'Restocked Item',
      actorName: 'Tess Ong',
      physicalCount: 10,
      createdAt: '2026-12-08T01:00:00.000Z',
    }),

    // Case D: Jasmin counts 2, Tess counts 0 after 2 pieces were picked -> MUST be skipped
    makeAudit({
      id: 'd1',
      productId: 'prod-d',
      productName: 'Sold Out Item',
      actorName: 'Jasmin Urs',
      physicalCount: 2,
      createdAt: '2026-12-07T01:00:00.000Z',
    }),
    makeAudit({
      id: 'd2',
      productId: 'prod-d',
      productName: 'Sold Out Item',
      actorName: 'Tess Ong',
      physicalCount: 0,
      createdAt: '2026-12-08T01:00:00.000Z',
    }),

    // Case E: > 48h apart -> skipped
    makeAudit({
      id: 'e1',
      productId: 'prod-e',
      actorName: 'Al Pinaka cute',
      physicalCount: 0,
      createdAt: '2026-12-04T01:00:00.000Z',
    }),
    makeAudit({
      id: 'e2',
      productId: 'prod-e',
      actorName: 'Tess Ong',
      physicalCount: 4,
      createdAt: '2026-12-07T05:00:00.000Z',
    }),
  ];

  const ms = (iso: string) => new Date(iso).getTime();
  const shelfEvents = new Map([
    ['prod-c', [{ ms: ms('2026-12-07T12:00:00.000Z'), qty: 10 }]],
    [
      'prod-d',
      [
        { ms: ms('2026-12-07T06:00:00.000Z'), qty: -1 },
        { ms: ms('2026-12-07T10:00:00.000Z'), qty: -1 },
      ],
    ],
    // Case B: one piece picked between, still not enough to explain 5 -> 0
    ['prod-b', [{ ms: ms('2026-12-07T08:00:00.000Z'), qty: -1 }]],
  ]);

  const conflicts = detectCountConflicts(audits, shelfEvents, windowStart);
  assert.equal(conflicts.length, 2);
  assert.equal(conflicts[0].productId, 'prod-a');
  assert.equal(conflicts[0].conflictType, 'false_zero');
  assert.equal(conflicts[0].conflictKind, 'owner_correction');
  assert.equal(conflicts[1].productId, 'prod-b');
  assert.equal(conflicts[1].conflictType, 'wiped_to_zero');
  assert.equal(conflicts[1].conflictKind, 'staff_vs_staff');
  assert.equal(conflicts[1].expectedCount, 4);

  // Order edits are not shelf events: a 0 -> 3 with 3 pieces put back is explained,
  // while the same jump with nothing in the shelf log is a false 0.
  const putBack = [
    makeAudit({ id: 'f1', productId: 'prod-f', actorName: 'Tess Ong', physicalCount: 0, createdAt: '2026-12-08T01:00:00.000Z' }),
    makeAudit({ id: 'f2', productId: 'prod-f', actorName: 'Tess Ong', notes: 'Counted by picker Tess Ong while picking #1', physicalCount: 3, createdAt: '2026-12-08T05:00:00.000Z' }),
  ];
  const explained = detectCountConflicts(putBack, new Map([['prod-f', [{ ms: ms('2026-12-08T02:00:00.000Z'), qty: 3 }]]]), windowStart);
  assert.equal(explained.length, 0);
  const unexplained = detectCountConflicts(putBack, new Map(), windowStart);
  assert.equal(unexplained.length, 1);
  assert.equal(unexplained[0].conflictType, 'false_zero');
  assert.equal(unexplained[0].conflictKind, 'self_contradiction');
}

// 4. Suspicious single counts & summary aggregation
{
  const nowMs = new Date('2026-12-09T01:00:00.000Z').getTime();
  const windowStart = nowMs - 14 * 86400000;

  const audits: RawAuditRow[] = [
    // Zeroed positive shelf (before=8, after=-5, count=0 -> shelfBefore=8 >= 2) -> flagged
    makeAudit({
      id: 's1',
      productId: 'ps-1',
      productName: 'Cutting Board',
      actorName: 'Jasmin Urs',
      physicalCount: 0,
      systemStockBefore: 8,
      systemStockAfter: -5,
      discrepancy: -13,
      createdAt: '2026-12-08T10:00:00.000Z',
    }),
    // Extreme spike (101010) -> flagged
    makeAudit({
      id: 's2',
      productId: 'ps-2',
      productName: 'Sandok Set',
      actorName: 'Al Pinaka cute',
      physicalCount: 101010,
      systemStockBefore: 2,
      systemStockAfter: 101010,
      discrepancy: 101008,
      createdAt: '2026-12-08T11:00:00.000Z',
    }),
    // Normal 0 on empty shelf (before=-2, after=-2, count=0 -> shelfBefore=0) -> NOT flagged
    makeAudit({
      id: 's3',
      productId: 'ps-3',
      actorName: 'Tess Ong',
      physicalCount: 0,
      systemStockBefore: -2,
      systemStockAfter: -2,
      discrepancy: 0,
      createdAt: '2026-12-08T12:00:00.000Z',
    }),
  ];

  const singles = detectSuspiciousSingleCounts(audits, windowStart);
  assert.equal(singles.length, 2);
  assert.equal(singles[0].kind, 'extreme_spike');
  assert.equal(singles[1].kind, 'zeroed_positive');

  const report = analyzeIrregularCounts(audits, new Map(), 14, nowMs);
  assert.equal(report.totals.suspiciousSingles, 2);
  assert.equal(report.totals.recent48hFlags, 2);
  assert.equal(report.totals.reviewedFlags, 0);
  assert.equal(report.staffSummaries.length, 3);

  // A reviewed flag stays listed (with who/when) but leaves the open totals.
  const reviews = new Map([['single:s2', { outcome: 'recount' as const, byName: 'Keneth Ornos', at: '2026-12-09T00:30:00.000Z' }]]);
  const reviewed = analyzeIrregularCounts(audits, new Map(), 14, nowMs, reviews);
  assert.equal(reviewed.totals.suspiciousSingles, 1);
  assert.equal(reviewed.totals.totalFlags, 1);
  assert.equal(reviewed.totals.reviewedFlags, 1);
  assert.equal(reviewed.suspiciousSingles.find(f => f.id === 'single:s2')?.reviewed?.outcome, 'recount');
}

console.log('IRREGULAR_COUNT_MONITOR_TESTS_PASSED');
