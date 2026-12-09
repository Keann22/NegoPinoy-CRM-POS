/**
 * Zero-DB, zero-LLM tests for Phase 3 handover watch clock (8 AM - 9 PM PHT, 4 PM rule).
 * Run: npx tsx scripts/tests/handover-watch-clock.test.ts
 */
import assert from 'node:assert/strict';
import {
  activeHandoverAlerts,
  computeNoOrderAgentDueAt,
  computeNoOrderOwnerDueAt,
  evaluateHandoverWatchAlert,
  findFirstHumanReplyAfter,
  shiftMinutesBetween,
} from '../../src/lib/chatbot/handover-watch-clock';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check('shiftMinutesBetween: ignores overnight hours (9 PM - 8 AM PHT)', () => {
  // 8:30 PM Dec 9 to 8:30 AM Dec 10 PHT = 30m + 30m = 60 shift minutes
  const mins = shiftMinutesBetween('2026-12-09T20:30:00+08:00', '2026-12-10T08:30:00+08:00');
  assert.equal(mins, 60);

  // 8:30 PM Dec 9 to 9:30 AM Dec 10 PHT = 30m + 90m = 120 shift minutes
  const mins2 = shiftMinutesBetween('2026-12-09T20:30:00+08:00', '2026-12-10T09:30:00+08:00');
  assert.equal(mins2, 120);
});

check('4 PM rule: reply before 4 PM -> 6 PM same day; reply >= 4 PM -> noon next day', () => {
  assert.equal(computeNoOrderAgentDueAt('2026-12-09T15:45:00+08:00'), '2026-12-09T18:00:00+08:00');
  assert.equal(computeNoOrderAgentDueAt('2026-12-09T16:00:00+08:00'), '2026-12-10T12:00:00+08:00');
  assert.equal(computeNoOrderOwnerDueAt('2026-12-09T18:00:00+08:00'), '2026-12-10T08:30:00+08:00');
});

check('evaluateHandoverWatchAlert: triggers owner_no_reply, agent_no_order, owner_no_order', () => {
  assert.equal(
    evaluateHandoverWatchAlert(
      {
        status: 'watching',
        transferAt: '2026-12-09T10:00:00+08:00',
        firstHumanReplyAt: null,
        orderId: null,
        ownerAlertedAt: null,
        agentAlertedAt: null,
      },
      '2026-12-09T12:05:00+08:00'
    ),
    'owner_no_reply'
  );

  assert.equal(
    evaluateHandoverWatchAlert(
      {
        status: 'replied_no_order',
        transferAt: '2026-12-09T10:00:00+08:00',
        firstHumanReplyAt: '2026-12-09T11:00:00+08:00',
        orderId: null,
        ownerAlertedAt: null,
        agentAlertedAt: null,
      },
      '2026-12-09T18:05:00+08:00'
    ),
    'agent_no_order'
  );

  assert.equal(
    evaluateHandoverWatchAlert(
      {
        status: 'replied_no_order',
        transferAt: '2026-12-09T10:00:00+08:00',
        firstHumanReplyAt: '2026-12-09T11:00:00+08:00',
        orderId: null,
        ownerAlertedAt: null,
        agentAlertedAt: '2026-12-09T18:05:00+08:00',
      },
      '2026-12-10T08:35:00+08:00'
    ),
    'owner_no_order'
  );
});

check('findFirstHumanReplyAfter: ignores pre-handover replies and Meta handoff lines, returns earliest real reply', () => {
  const transferAt = '2026-12-09T10:00:00+08:00';
  const reply = findFirstHumanReplyAfter(
    [
      { sender: 'agent', text: 'Old reply before handover', createdAt: '2026-12-09T09:00:00+08:00' },
      { sender: 'agent', text: "I've connected you with our team", createdAt: '2026-12-09T10:01:00+08:00' },
      { sender: 'agent', text: 'Hi po, check ko po ito', createdAt: '2026-12-09T10:30:00+08:00' },
      { sender: 'agent', text: 'Follow up po', createdAt: '2026-12-09T15:00:00+08:00' },
    ],
    transferAt
  );
  assert.equal(reply, '2026-12-09T10:30:00+08:00');
  assert.equal(
    findFirstHumanReplyAfter(
      [{ sender: 'agent', text: 'Old reply before handover', createdAt: '2026-12-09T09:00:00+08:00' }],
      transferAt
    ),
    null
  );
});

check('activeHandoverAlerts: owner gets next-morning alert even if agent alert is due; non-ready_to_buy skips no-order alerts', () => {
  const nextMorning = activeHandoverAlerts(
    {
      status: 'replied_no_order',
      transferAt: '2026-12-09T10:00:00+08:00',
      transferReason: 'ready_to_buy',
      firstHumanReplyAt: '2026-12-09T11:00:00+08:00',
      orderId: null,
    },
    '2026-12-10T09:00:00+08:00'
  );
  assert.equal(nextMorning.ownerAlert, 'owner_no_order');
  assert.equal(nextMorning.agentAlert, 'agent_no_order');

  const nonOrder = activeHandoverAlerts(
    {
      status: 'replied_no_order',
      transferAt: '2026-12-09T10:00:00+08:00',
      transferReason: 'teach_ai',
      firstHumanReplyAt: '2026-12-09T11:00:00+08:00',
      orderId: null,
    },
    '2026-12-10T09:00:00+08:00'
  );
  assert.equal(nonOrder.ownerAlert, null);
  assert.equal(nonOrder.agentAlert, null);
});

console.log(`\n${passed} handover watch clock checks passed.`);
