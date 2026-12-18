import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  OWNER_AFTER_DAYS,
  TASK_SHIP_WORDS,
  buildSendBackTaskDraft,
  firstSalesAgentName,
  hasRecentDelegatedTask,
  matchDefaultAssigneeKeys,
  parseSalesAgentNames,
  type DelegatedTaskCheckRow,
} from '../../src/lib/shipping/ship-hold-rules';
import { answerTask } from '../../src/lib/services/staff-tasks/task-answer-service';
import {
  filterDelegatedRtsPrompts,
  type RtsPromptCandidate,
} from '../../src/lib/services/customer-returns/customer-return-rts-prompts';

const now = Date.parse('2026-12-12T06:30:00Z');
const hoursAgo = (h: number) => new Date(now - h * 3600000).toISOString();
const daysAgo = (d: number) => new Date(now - d * 86400000).toISOString();

const ownerId = 'owner-1';
const otherOwnerId = 'owner-2';
const saId = 'sa-1';
const invId = 'inv-1';
const salesIds = new Set([saId]);

// 1. hasRecentDelegatedTask
{
  const tasks: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: hoursAgo(2), progress: null },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], tasks, ownerId, now, salesIds), true, 'fresh task to SA clears owner card');
  assert.equal(hasRecentDelegatedTask(['ord-1'], tasks, otherOwnerId, now, salesIds), true, 'fresh task to SA clears second owner card too');
  assert.equal(hasRecentDelegatedTask(['ord-1'], tasks, saId, now, salesIds), false, 'task assigned to caller does not clear caller card');
  assert.equal(hasRecentDelegatedTask(['ord-other'], tasks, ownerId, now, salesIds), false, 'task on different order does not match');
  assert.equal(hasRecentDelegatedTask(['ord-other', 'ord-1'], tasks, ownerId, now, salesIds), true, 'matches any order in ship-together group');
}

{
  const waitingTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: hoursAgo(4), progress: 'waiting' },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], waitingTask, ownerId, now, salesIds), true, 'waiting SA task still clears owner card');

  const problemTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: hoursAgo(1), progress: 'problem' },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], problemTask, ownerId, now, salesIds), false, 'problem task escalates back to owner immediately');

  const warehouseTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [invId], assigned_by_id: ownerId, created_at: hoursAgo(1), progress: null },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], warehouseTask, ownerId, now, salesIds), false, 'inventory/warehouse task does not clear owner hold card');
}

{
  const staleTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: daysAgo(OWNER_AFTER_DAYS + 0.1) },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], staleTask, ownerId, now, salesIds), false, 'task older than 3 days re-escalates to owner');
}

{
  const selfReminder: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-1', assignee_ids: [ownerId], assigned_by_id: ownerId, created_at: hoursAgo(1) },
  ];
  assert.equal(hasRecentDelegatedTask(['ord-1'], selfReminder, otherOwnerId, now), false, 'self-reminder does not clear escalated card');
}

// 2. parseSalesAgentNames & firstSalesAgentName
assert.deepEqual(parseSalesAgentNames('Jan Marie Sabado, Czarina, jan marie sabado'), ['Jan Marie Sabado', 'Czarina']);
assert.equal(firstSalesAgentName('Jan Marie Sabado'), 'Jan Marie Sabado');
assert.equal(firstSalesAgentName('Jan Marie Sabado, Czarina'), 'Jan Marie Sabado');
assert.equal(firstSalesAgentName('   '), null);
assert.equal(firstSalesAgentName(null), null);

// 3. matchDefaultAssigneeKeys
{
  const people = [
    { key: 'k-me', name: 'Keneth Usares' },
    { key: 'k-jm', name: 'Jan Marie Sabado' },
    { key: 'k-cz', name: 'Czarina' },
  ];
  assert.deepEqual(matchDefaultAssigneeKeys(['Jan Marie Sabado'], people, 'k-me'), ['k-jm'], 'exact match');
  assert.deepEqual(matchDefaultAssigneeKeys(['Jan Marie'], people, 'k-me'), ['k-jm'], 'prefix match >= 3 chars');
  assert.deepEqual(matchDefaultAssigneeKeys(['Ja'], people, 'k-me'), [], 'refuses 1-2 char prefix match');
  assert.deepEqual(matchDefaultAssigneeKeys(['Keneth'], people, 'k-me'), [], 'excludes self key when delegating');
  assert.deepEqual(matchDefaultAssigneeKeys(['Keneth'], people, null), ['k-me'], 'matches self when excludeKey is null');
  assert.deepEqual(matchDefaultAssigneeKeys(['Jan Marie Sabado', 'Czarina'], people, 'k-me'), ['k-jm', 'k-cz'], 'multi-agent match');
}

// 4. buildSendBackTaskDraft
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
  assert.deepEqual(pickDraft.assigneeNames, ['Jan Marie Sabado']);
  assert.equal(TASK_SHIP_WORDS.test(pickDraft.defaultMessage), false, 'pick_question draft must not trigger TASK_SHIP_WORDS warning');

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
  assert.equal(TASK_SHIP_WORDS.test(holdCheckDraft.defaultMessage), false, 'ship_hold check draft must not trigger TASK_SHIP_WORDS warning');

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
  assert.deepEqual(holdCompleteGroupDraft.assigneeNames, ['Jan Marie Sabado', 'Czarina']);
  assert.match(holdCompleteGroupDraft.defaultMessage, /\(with #ABC1234\)/);
  assert.equal(TASK_SHIP_WORDS.test(holdCompleteGroupDraft.defaultMessage), false, 'ship_hold complete draft must not trigger TASK_SHIP_WORDS warning');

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

  const rtsWholeDraft = buildSendBackTaskDraft({
    kind: 'rts_return',
    orderId: 'c372a0d-0000',
    shortId: '#C372A0D',
    customerName: 'Rogelio Baja',
    salesPersonName: 'Jan Marie Sabado',
  });
  assert.ok(rtsWholeDraft);
  assert.deepEqual(rtsWholeDraft.order, { id: 'c372a0d-0000', label: '#C372A0D · Rogelio Baja' });
  assert.equal(rtsWholeDraft.assigneeName, 'Jan Marie Sabado');
  assert.deepEqual(rtsWholeDraft.assigneeNames, ['Jan Marie Sabado']);
  assert.match(rtsWholeDraft.defaultMessage, /Returned parcel \(RTS\)/);
  assert.equal(TASK_SHIP_WORDS.test(rtsWholeDraft.defaultMessage), false, 'rts_return whole draft must not trigger TASK_SHIP_WORDS warning');

  const rtsPartialDraft = buildSendBackTaskDraft({
    kind: 'rts_return',
    orderId: '9659516-0000',
    shortId: '#9659516',
    customerName: 'Santina lim',
    salesPersonName: 'Jan Marie Sabado',
    partial: true,
    boxNames: 'Box 2',
  });
  assert.ok(rtsPartialDraft);
  assert.match(rtsPartialDraft.defaultMessage, /Returned box \(Box 2\)/);
  assert.equal(TASK_SHIP_WORDS.test(rtsPartialDraft.defaultMessage), false, 'rts_return partial draft must not trigger TASK_SHIP_WORDS warning');
}

// 4b. filterDelegatedRtsPrompts
{
  const candidate: RtsPromptCandidate = {
    mine: false,
    prompt: {
      id: 'ret-1',
      caseNo: 101,
      orderId: 'ord-rts-1',
      customerName: 'Rogelio Baja',
      salesPersonName: 'Jan Marie Sabado',
      items: '1× Stainless rice barrel',
      loggedAt: daysAgo(4),
      arrived: true,
      waitingCustomerAt: hoursAgo(72),
      escalated: true,
      partial: false,
      boxNames: null,
    },
  };
  const freshTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-rts-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: hoursAgo(2), progress: null },
  ];
  assert.equal(
    filterDelegatedRtsPrompts([candidate], { id: ownerId, isManagement: true }, freshTask, now, salesIds).length,
    0,
    'fresh SA task clears escalated RTS card for owner',
  );
  assert.equal(
    filterDelegatedRtsPrompts([candidate], { id: saId, isManagement: false }, freshTask, now, salesIds).length,
    1,
    'SA keeps seeing the RTS pop-up even when a task is assigned to them',
  );
  assert.equal(
    filterDelegatedRtsPrompts([{ ...candidate, mine: true }], { id: ownerId, isManagement: true }, freshTask, now, salesIds).length,
    1,
    'caller assigned directly to the order still sees their own RTS card',
  );

  const staleTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-rts-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: daysAgo(OWNER_AFTER_DAYS + 0.1), progress: null },
  ];
  const problemTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-rts-1', assignee_ids: [saId], assigned_by_id: ownerId, created_at: hoursAgo(1), progress: 'problem' },
  ];
  const selfReminder: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-rts-1', assignee_ids: [ownerId], assigned_by_id: ownerId, created_at: hoursAgo(1), progress: null },
  ];
  const warehouseTask: DelegatedTaskCheckRow[] = [
    { order_id: 'ord-rts-1', assignee_ids: [invId], assigned_by_id: ownerId, created_at: hoursAgo(1), progress: null },
  ];
  for (const [label, tasks] of [
    ['stale (>3d) task', staleTask],
    ['problem task', problemTask],
    ['self-reminder', selfReminder],
    ['non-SA task', warehouseTask],
  ] as const) {
    assert.equal(
      filterDelegatedRtsPrompts([candidate], { id: ownerId, isManagement: true }, tasks, now, salesIds).length,
      1,
      `${label} does not clear owner escalated RTS card`,
    );
  }
}

// 5. answerTask('ok_to_ship') resolves pick skips on all released ship-together siblings and logs Pick It Now
async function testAnswerTaskResolvesSiblingPickSkips() {
  const insertedLogs: { order_id: string; status: string }[] = [];
  let pickSkipInIds: string[] = [];

  function makeQuery(table: string) {
    let op: 'select' | 'update' | 'insert' = 'select';
    let inCol = '';
    let inVals: string[] = [];
    let eqMap: Record<string, string> = {};
    const chain: Record<string, unknown> = {
      select() {
        return chain;
      },
      update() {
        op = 'update';
        return chain;
      },
      insert(payload: unknown) {
        op = 'insert';
        if (table === 'order_logs' && Array.isArray(payload)) {
          insertedLogs.push(...(payload as { order_id: string; status: string }[]));
        }
        return Promise.resolve({ data: null, error: null });
      },
      eq(col: string, val: string) {
        eqMap[col] = val;
        return chain;
      },
      neq() {
        return chain;
      },
      is() {
        return chain;
      },
      in(col: string, vals: string[]) {
        inCol = col;
        inVals = vals;
        if (table === 'order_pick_skips' && op === 'update' && col === 'order_id') {
          pickSkipInIds = vals;
        }
        return chain;
      },
      maybeSingle() {
        if (table === 'staff_tasks') {
          return Promise.resolve({
            data: {
              id: 'task-1',
              message: 'Check hold',
              status: 'open',
              due_at: null,
              assignee_ids: ['sa-1'],
              assignee_name: 'Jan Marie',
              assigned_by_name: 'Keneth',
              seen_at: '2026-12-12T00:00:00Z',
              order_id: 'ord-a',
              kind: null,
              needs_answer: null,
              sender_ids: null,
              group_id: null,
            },
            error: null,
          });
        }
        if (table === 'orders') {
          return Promise.resolve({
            data: { id: 'ord-a', status: 'Processing', amount_paid: 0, balance_due: 500, total_amount: 500 },
            error: null,
          });
        }
        if (table === 'order_ship_holds') {
          return Promise.resolve({
            data: {
              id: 'hold-1',
              order_id: 'ord-a',
              group_id: 'grp-1',
              kind: 'with_orders',
              ship_via: 'courier',
              note: null,
              check_on: '2026-12-12',
              ask_again_at: null,
              created_by_name: 'Jan Marie',
              created_at: '2026-12-09T00:00:00Z',
            },
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then(resolve: (v: { data: unknown; error: null }) => void) {
        if (table === 'order_ship_holds' && op === 'select' && eqMap.group_id === 'grp-1') {
          resolve({
            data: [
              { id: 'hold-1', order_id: 'ord-a', group_id: 'grp-1', kind: 'with_orders', ship_via: 'courier', note: null, check_on: '2026-12-12', ask_again_at: null, created_by_name: 'Jan Marie', created_at: '2026-12-09T00:00:00Z' },
              { id: 'hold-2', order_id: 'ord-b', group_id: 'grp-1', kind: 'with_orders', ship_via: 'courier', note: null, check_on: '2026-12-12', ask_again_at: null, created_by_name: 'Jan Marie', created_at: '2026-12-09T00:00:00Z' },
            ],
            error: null,
          });
          return;
        }
        if (table === 'order_pick_skips' && op === 'update' && inCol === 'order_id') {
          // Only ord-b had an open pick skip.
          resolve({ data: inVals.includes('ord-b') ? [{ order_id: 'ord-b' }] : [], error: null });
          return;
        }
        resolve({ data: [], error: null });
      },
    };
    return chain;
  }

  const mockSupabase = {
    from: (table: string) => makeQuery(table),
    auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: null }) } },
  } as unknown as SupabaseClient;

  const res = await answerTask(
    mockSupabase,
    'task-1',
    { id: 'sa-1', name: 'Jan Marie', isManagement: false, isSales: true, canAnswer: true },
    'ok_to_ship',
    'Customer confirmed',
  );

  assert.match(res.outcome, /Hold released/);
  assert.deepEqual(pickSkipInIds.sort(), ['ord-a', 'ord-b'], 'resolvePickSkips receives all released group order IDs');
  const pickItNowLogs = insertedLogs.filter((l) => l.status === 'Pick It Now');
  assert.deepEqual(
    pickItNowLogs.map((l) => ({ order_id: l.order_id, status: l.status })),
    [{ order_id: 'ord-b', status: 'Pick It Now' }],
    'logs Pick It Now only for orders with an open pick skip',
  );
}

void testAnswerTaskResolvesSiblingPickSkips().then(() => {
  console.log('ship-hold-send-back.test.ts: all passed');
});
