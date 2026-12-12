import assert from 'node:assert/strict';
import {
  OWNER_AFTER_DAYS,
  buildSendBackTaskDraft,
  firstSalesAgentName,
  hasRecentDelegatedTask,
  type DelegatedTaskCheckRow,
} from '../../src/lib/shipping/ship-hold-rules';

const SHIP_WORDS = /ipadala|padala|i-?book|ship/i;
const now = Date.parse('2026-12-12T06:30:00Z');
const hoursAgo = (h: number) => new Date(now - h * 3600000).toISOString();
const daysAgo = (d: number) => new Date(now - d * 86400000).toISOString();

const ownerId = 'owner-1';
const otherOwnerId = 'owner-2';
const saId = 'sa-1';

// 1. hasRecentDelegatedTask
{
  const tasks: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: hoursAgo(2) },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], tasks, ownerId, now), true, 'fresh task to SA clears owner card');
  assert.equal(hasRecentDelegatedTask(['ord-1'], tasks, otherOwnerId, now), true, 'fresh task to SA clears second owner card too');
  assert.equal(hasRecentDelegatedTask(['ord-1'], tasks, saId, now), false, 'task assigned to caller does not clear caller card');
  assert.equal(hasRecentDelegatedTask(['ord-other'], tasks, ownerId, now), false, 'task on different order does not match');
  assert.equal(hasRecentDelegatedTask(['ord-other', 'ord-1'], tasks, ownerId, now), true, 'matches any order in ship-together group');
}

{
  const staleTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: daysAgo(OWNER_AFTER_DAYS + 0.1) },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], staleTask, ownerId, now), false, 'task older than 3 days re-escalates to owner');
}

{
  const selfReminder: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [ownerId], assigned_by_id: ownerId, created_at: hoursAgo(1) },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], selfReminder, otherOwnerId, now), false, 'self-reminder does not clear escalated card');
}

// 2. firstSalesAgentName
assert.equal(firstSalesAgentName('Jan Marie Sabado'), 'Jan Marie Sabado');
assert.equal(firstSalesAgentName('Jan Marie Sabado, Czarina'), 'Jan Marie Sabado');
assert.equal(firstSalesAgentName('   '), null);
assert.equal(firstSalesAgentName(null), null);

// 3. buildSendBackTaskDraft
{
  const pickDraft = buildSendBackTaskDraft({
    kind: 'pick_question',
    orderId: '6c585e9-0000',
    shortId: '#6C585E9',
    customerName: 'Elizabeth Burns',
    salesPersonName: 'Jan Marie Sabado',
  });
  assert.ok(pickDraft);
  assert.deepEqual(pickDraft.order, { id: '6c585e9-0000', label: '#6C585E9 · Elizabeth Burns' });
  assert.equal(pickDraft.assigneeName, 'Jan Marie Sabado');
  assert.equal(SHIP_WORDS.test(pickDraft.defaultMessage), false, 'pick_question draft must not trigger SHIP_WORDS warning');

  const holdCheckDraft = buildSendBackTaskDraft({
    kind: 'ship_hold',
    reason: 'check',
    checkOn: '2026-12-08',
    customerName: 'Lloyd Angeles',
    salesPersonName: 'Jan Marie Sabado',
    orders: [{ id: 'd0713a1-0000', shortId: '#D0713A1' }],
  });
  assert.ok(holdCheckDraft);
  assert.equal(holdCheckDraft.order.label, '#D0713A1 · Lloyd Angeles');
  assert.match(holdCheckDraft.defaultMessage, /Dec 8/);
  assert.equal(SHIP_WORDS.test(holdCheckDraft.defaultMessage), false, 'ship_hold check draft must not trigger SHIP_WORDS warning');

  const holdCompleteGroupDraft = buildSendBackTaskDraft({
    kind: 'ship_hold',
    reason: 'complete',
    checkOn: '2026-12-08',
    customerName: 'Lloyd Angeles',
    salesPersonName: 'Jan Marie Sabado, Czarina',
    orders: [
      { id: 'd0713a1-0000', shortId: '#D0713A1' },
      { id: 'abc1234-0000', shortId: '#ABC1234' },
    ],
  });
  assert.ok(holdCompleteGroupDraft);
  assert.equal(holdCompleteGroupDraft.assigneeName, 'Jan Marie Sabado');
  assert.match(holdCompleteGroupDraft.defaultMessage, /\(with #ABC1234\)/);
  assert.equal(SHIP_WORDS.test(holdCompleteGroupDraft.defaultMessage), false, 'ship_hold complete draft must not trigger SHIP_WORDS warning');

  assert.equal(
    buildSendBackTaskDraft({
      kind: 'ship_hold',
      reason: 'check',
      checkOn: '2026-12-08',
      customerName: 'Empty',
      salesPersonName: null,
      orders: [],
    }),
    null,
  );
}

console.log('ship-hold-send-back.test.ts: all passed');
