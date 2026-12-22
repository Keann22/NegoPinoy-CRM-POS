/**
 * Ready-First, Oldest-First (FIFO) candidate queue tests (zero DB, zero network, zero LLM).
 * Run: npx tsx scripts/tests/chatbot-candidate-queue.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isCandidateSessionPaused,
  loadOrderedCandidatePsids,
  orderCandidatePsidsReadyFirstFifo,
  type CandidateSessionPause,
  type UnprocessedLogRef,
} from '../../src/lib/services/chatbot/chatbot-candidate-queue';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

async function testAsync(name: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const NOW_MS = Date.parse('2026-12-21T10:50:00.000Z');

test('1. ready threads are ordered oldest-first (FIFO)', () => {
  const unprocRows: UnprocessedLogRef[] = [
    { customer_psid: 'psid_new', sender_type: 'customer', created_at: '2026-12-21T10:49:00.000Z' },
    { customer_psid: 'psid_old', sender_type: 'customer', created_at: '2026-12-21T10:20:00.000Z' },
    { customer_psid: 'psid_mid', sender_type: 'customer', created_at: '2026-12-21T10:35:00.000Z' },
  ];
  const out = orderCandidatePsidsReadyFirstFifo({
    unprocRows,
    sessions: [],
    maxCandidates: 10,
    nowMs: NOW_MS,
  });
  assert.deepEqual(out, ['psid_old', 'psid_mid', 'psid_new']);
});

test('2. ready threads always precede actively paused threads even if paused threads are older', () => {
  const unprocRows: UnprocessedLogRef[] = [
    { customer_psid: 'paused_temp', sender_type: 'customer', created_at: '2026-12-21T10:05:00.000Z' },
    { customer_psid: 'paused_manual', sender_type: 'customer', created_at: '2026-12-21T10:01:00.000Z' },
    { customer_psid: 'ready_newer', sender_type: 'customer', created_at: '2026-12-21T10:40:00.000Z' },
    { customer_psid: 'ready_older', sender_type: 'customer', created_at: '2026-12-21T10:30:00.000Z' },
  ];
  const sessions: CandidateSessionPause[] = [
    { psid: 'paused_temp', bot_paused: false, paused_until: '2026-12-21T11:10:00.000Z' },
    { psid: 'paused_manual', bot_paused: true, paused_until: null },
  ];
  const out = orderCandidatePsidsReadyFirstFifo({
    unprocRows,
    sessions,
    maxCandidates: 10,
    nowMs: NOW_MS,
  });
  assert.deepEqual(out, ['ready_older', 'ready_newer', 'paused_temp', 'paused_manual']);
});

test('3. expired paused_until is treated as ready and beats newer threads (Cora Velasco regression)', () => {
  const unprocRows: UnprocessedLogRef[] = [
    { customer_psid: 'cora', sender_type: 'customer', created_at: '2026-12-21T10:17:17.000Z' },
    { customer_psid: 'joan', sender_type: 'customer', created_at: '2026-12-21T10:26:07.000Z' },
    { customer_psid: 'amor', sender_type: 'customer', created_at: '2026-12-21T10:29:07.000Z' },
    { customer_psid: 'annajane', sender_type: 'customer', created_at: '2026-12-21T10:35:06.000Z' },
    { customer_psid: 'fresh_chat', sender_type: 'customer', created_at: '2026-12-21T10:49:30.000Z' },
  ];
  const sessions: CandidateSessionPause[] = [
    { psid: 'cora', bot_paused: false, paused_until: '2026-12-21T10:45:51.214Z' },
    { psid: 'joan', bot_paused: false, paused_until: '2026-12-21T10:45:41.169Z' },
    { psid: 'amor', bot_paused: false, paused_until: '2026-12-21T10:45:44.337Z' },
    { psid: 'annajane', bot_paused: false, paused_until: '2026-12-21T10:45:56.594Z' },
  ];
  const out = orderCandidatePsidsReadyFirstFifo({
    unprocRows,
    sessions,
    maxCandidates: 10,
    nowMs: NOW_MS,
  });
  assert.deepEqual(out, ['cora', 'joan', 'amor', 'annajane', 'fresh_chat']);
});

test('4. bot_paused=true stays paused even with past/null paused_until; temp pauses sort before manual', () => {
  assert.equal(
    isCandidateSessionPaused(
      { psid: 'p1', bot_paused: true, paused_until: '2026-12-21T09:00:00.000Z' },
      NOW_MS
    ),
    true
  );
  assert.equal(
    isCandidateSessionPaused(
      { psid: 'p2', bot_paused: false, paused_until: '2026-12-21T10:50:00.000Z' },
      NOW_MS
    ),
    false
  );

  const out = orderCandidatePsidsReadyFirstFifo({
    unprocRows: [
      { customer_psid: 'manual_old', sender_type: 'customer', created_at: '2026-12-21T10:00:00.000Z' },
      { customer_psid: 'temp_new', sender_type: 'customer', created_at: '2026-12-21T10:40:00.000Z' },
      { customer_psid: 'temp_old', sender_type: 'customer', created_at: '2026-12-21T10:10:00.000Z' },
    ],
    sessions: [
      { psid: 'manual_old', bot_paused: true, paused_until: null },
      { psid: 'temp_new', bot_paused: false, paused_until: '2026-12-21T11:00:00.000Z' },
      { psid: 'temp_old', bot_paused: false, paused_until: '2026-12-21T11:05:00.000Z' },
    ],
    maxCandidates: 10,
    nowMs: NOW_MS,
  });
  assert.deepEqual(out, ['temp_old', 'temp_new', 'manual_old']);
});

test('5. prioritizePsid jumps to index 0, deduplicates, and works even if absent from unprocRows', () => {
  const unprocRows: UnprocessedLogRef[] = [
    { customer_psid: 'p1', sender_type: 'customer', created_at: '2026-12-21T10:10:00.000Z' },
    { customer_psid: 'p2', sender_type: 'customer', created_at: '2026-12-21T10:20:00.000Z' },
  ];
  assert.deepEqual(
    orderCandidatePsidsReadyFirstFifo({
      unprocRows,
      sessions: [],
      maxCandidates: 10,
      prioritizePsid: 'p2',
      nowMs: NOW_MS,
    }),
    ['p2', 'p1']
  );
  assert.deepEqual(
    orderCandidatePsidsReadyFirstFifo({
      unprocRows,
      sessions: [],
      maxCandidates: 10,
      prioritizePsid: 'p_live_only',
      nowMs: NOW_MS,
    }),
    ['p_live_only', 'p1', 'p2']
  );
});

test('6. bypassPause treats paused threads as ready (pure FIFO)', () => {
  const out = orderCandidatePsidsReadyFirstFifo({
    unprocRows: [
      { customer_psid: 'p_paused_old', sender_type: 'customer', created_at: '2026-12-21T10:05:00.000Z' },
      { customer_psid: 'p_ready_new', sender_type: 'customer', created_at: '2026-12-21T10:40:00.000Z' },
    ],
    sessions: [
      { psid: 'p_paused_old', bot_paused: true, paused_until: '2026-12-21T12:00:00.000Z' },
    ],
    maxCandidates: 10,
    bypassPause: true,
    nowMs: NOW_MS,
  });
  assert.deepEqual(out, ['p_paused_old', 'p_ready_new']);
});

test('7. uses earliest customer message timestamp over earlier non-customer row, with fallback', () => {
  const out = orderCandidatePsidsReadyFirstFifo({
    unprocRows: [
      // p_noise_first has an agent noise row at 10:00, but customer message only at 10:30
      { customer_psid: 'p_noise_first', sender_type: 'agent', created_at: '2026-12-21T10:00:00.000Z' },
      { customer_psid: 'p_noise_first', sender_type: 'customer', created_at: '2026-12-21T10:30:00.000Z' },
      // p_cust_earlier has customer message at 10:15
      { customer_psid: 'p_cust_earlier', sender_type: 'customer', created_at: '2026-12-21T10:15:00.000Z' },
      // p_agent_only has only an agent row at 10:20
      { customer_psid: 'p_agent_only', sender_type: 'agent', created_at: '2026-12-21T10:20:00.000Z' },
    ],
    sessions: [],
    maxCandidates: 10,
    nowMs: NOW_MS,
  });
  assert.deepEqual(out, ['p_cust_earlier', 'p_agent_only', 'p_noise_first']);
});

test('8. maxCandidates slices after ready-first partitioning so paused threads never crowd out ready ones', () => {
  const unprocRows: UnprocessedLogRef[] = [
    { customer_psid: 'paused_1', sender_type: 'customer', created_at: '2026-12-21T10:01:00.000Z' },
    { customer_psid: 'paused_2', sender_type: 'customer', created_at: '2026-12-21T10:02:00.000Z' },
    { customer_psid: 'paused_3', sender_type: 'customer', created_at: '2026-12-21T10:03:00.000Z' },
    { customer_psid: 'ready_1', sender_type: 'customer', created_at: '2026-12-21T10:40:00.000Z' },
    { customer_psid: 'ready_2', sender_type: 'customer', created_at: '2026-12-21T10:45:00.000Z' },
  ];
  const sessions: CandidateSessionPause[] = [
    { psid: 'paused_1', bot_paused: false, paused_until: '2026-12-21T11:10:00.000Z' },
    { psid: 'paused_2', bot_paused: false, paused_until: '2026-12-21T11:10:00.000Z' },
    { psid: 'paused_3', bot_paused: false, paused_until: '2026-12-21T11:10:00.000Z' },
  ];
  const out = orderCandidatePsidsReadyFirstFifo({
    unprocRows,
    sessions,
    maxCandidates: 2,
    nowMs: NOW_MS,
  });
  assert.deepEqual(out, ['ready_1', 'ready_2']);
});

function makeQueueMockSupabase(opts: {
  logs: UnprocessedLogRef[];
  sessions: CandidateSessionPause[];
  sessionError?: boolean;
}) {
  let seenLogOrderAsc: boolean | null = null;
  let sessionLookups = 0;

  const client = {
    from(table: string) {
      let inPsids: string[] | null = null;
      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        is() {
          return builder;
        },
        gte() {
          return builder;
        },
        order(_col: string, cfg?: { ascending?: boolean }) {
          if (table === 'conversation_logs') {
            seenLogOrderAsc = Boolean(cfg?.ascending);
          }
          return builder;
        },
        limit() {
          return Promise.resolve({
            data: seenLogOrderAsc ? opts.logs : [...opts.logs].reverse(),
            error: null,
          });
        },
        in(_col: string, vals: string[]) {
          sessionLookups += 1;
          inPsids = vals;
          if (opts.sessionError) {
            return Promise.resolve({ data: null, error: { message: 'simulated session error' } });
          }
          const filtered = opts.sessions.filter((s) => inPsids?.includes(s.psid));
          return Promise.resolve({ data: filtered, error: null });
        },
      };
      return builder;
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    getSeenLogOrderAsc: () => seenLogOrderAsc,
    getSessionLookups: () => sessionLookups,
  };
}

async function runAsyncTests() {
  await testAsync('9. loadOrderedCandidatePsids queries ascending, batches sessions, and falls back gracefully', async () => {
    const logs: UnprocessedLogRef[] = [
      { customer_psid: 'paused_old', sender_type: 'customer', created_at: '2026-12-21T10:10:00.000Z' },
      { customer_psid: 'ready_mid', sender_type: 'customer', created_at: '2026-12-21T10:20:00.000Z' },
      { customer_psid: 'ready_new', sender_type: 'customer', created_at: '2026-12-21T10:30:00.000Z' },
    ];
    const sessions: CandidateSessionPause[] = [
      { psid: 'paused_old', bot_paused: false, paused_until: '2026-12-21T11:15:00.000Z' },
    ];

    const okMock = makeQueueMockSupabase({ logs, sessions });
    const ordered = await loadOrderedCandidatePsids(okMock.supabase, {
      lookbackIso: '2026-12-19T10:50:00.000Z',
      maxCandidates: 10,
      nowMs: NOW_MS,
    });
    assert.equal(okMock.getSeenLogOrderAsc(), true);
    assert.equal(okMock.getSessionLookups(), 1);
    assert.deepEqual(ordered, ['ready_mid', 'ready_new', 'paused_old']);

    const errMock = makeQueueMockSupabase({ logs, sessions, sessionError: true });
    const fallbackOrdered = await loadOrderedCandidatePsids(errMock.supabase, {
      lookbackIso: '2026-12-19T10:50:00.000Z',
      maxCandidates: 10,
      nowMs: NOW_MS,
    });
    assert.deepEqual(fallbackOrdered, ['paused_old', 'ready_mid', 'ready_new']);
  });

  console.log(`\n${passed}/9 tests passed.`);
}

void runAsyncTests();
