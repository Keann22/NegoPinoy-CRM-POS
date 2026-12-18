/**
 * Phase B tests: handoff card folding, pending questions pruning, and hand-back guards.
 * Zero DB, zero network, zero AI (uses an in-memory fake Supabase client).
 * Run: npx tsx scripts/tests/copilot-handoff-fold.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isSensitiveCopilotCardType } from '@/lib/messenger-ai/messenger-desk';
import { SENSITIVE_CARD_TYPES } from '@/lib/services/chatbot/chatbot-handback';
import {
  foldHandoffCards,
  hasMergedEscalationNote,
  loadPendingByPsid,
  MERGED_REPLY_HANDLED_TAG,
} from '@/lib/services/messenger-ai/copilot-handoff-fold';
import {
  canCallerHandBackCard,
  handBackFromCard,
  isRealAgentReply,
} from '@/lib/services/messenger-ai/escalation-card-state';
import type { MessengerAiAction, PendingHandoffItem } from '@/types';

const nowMs = Date.parse('2026-12-18T04:00:00.000Z');
const minsAgoIso = (m: number) => new Date(nowMs - m * 60_000).toISOString();

function makeAction(overrides: Partial<MessengerAiAction> = {}): MessengerAiAction {
  return {
    id: 'act-1',
    psid: 'psid-1',
    customerId: 'cust-1',
    customerName: 'Maria Santos',
    orderId: 'ord-1',
    sourceLogIds: [],
    chatExcerpt: 'Sample',
    attachmentUrl: null,
    actionType: 'payment_proof',
    executionMode: 'stage_confirm',
    confidence: 0.9,
    ambiguousOrder: false,
    aiReasoning: 'Payment proof',
    summaryTaglish: 'GCash receipt',
    draftReply: null,
    beforeSnapshot: {},
    proposedPayload: {
      kind: 'payment_proof',
      orderId: 'ord-1',
      totalAmount: 1000,
      paymentMethod: 'GCash',
      referenceNumber: '1234567890123',
      receiverVerified: true,
      shares: [{ orderId: 'ord-1', amount: 1000 }],
    },
    finalPayload: null,
    openOrdersSnapshot: [],
    status: 'pending_confirm',
    assigneeIds: [],
    assigneeName: null,
    verdict: null,
    errorCategory: null,
    diffFields: null,
    staffNote: null,
    appliedSummary: null,
    reviewedByName: null,
    reviewedAt: null,
    createdAt: minsAgoIso(15),
    ...overrides,
  };
}

function makeHandoff(id: string, psid: string, reason = 'Exact height not in catalog'): MessengerAiAction {
  return makeAction({
    id,
    psid,
    actionType: 'chatbot_escalation',
    orderId: null,
    aiReasoning: reason,
    summaryTaglish: 'Needs sales reply',
    draftReply: 'Sandali lang po',
    proposedPayload: {
      kind: 'chatbot_escalation',
      orderId: null,
      chatbotReplyId: `reply-${id}`,
      topic: 'product_inquiry',
      escalationReason: reason,
      holdingReplySent: true,
      suggestedReply: 'AI draft',
    },
  });
}

async function main() {
// 1. Payment card + handoff card for one chat -> 1 card with foldedHandoff; handoff card left out.
{
  const payment = makeAction({ id: 'pay-1', psid: 'psid-a', actionType: 'payment_proof' });
  const handoff = makeHandoff('esc-1', 'psid-a');
  const pendingMap = new Map<string, PendingHandoffItem[]>([
    ['psid-a', [{ question: 'Ilang cm yung taas?', reason: 'Not in catalog', passedAt: minsAgoIso(10) }]],
  ]);
  const folded = foldHandoffCards([handoff, payment], pendingMap);
  assert.equal(folded.length, 1);
  assert.equal(folded[0].id, 'pay-1');
  assert.equal(folded[0].foldedHandoff?.cardId, 'esc-1');
  assert.equal(folded[0].foldedHandoff?.pendingItems.length, 1);
}

// 2. Two Copilot cards + one handoff card -> folded into the most urgent one ONLY.
{
  const noteCard = makeAction({
    id: 'note-1',
    psid: 'psid-b',
    actionType: 'delivery_or_order_note',
    proposedPayload: { kind: 'delivery_or_order_note', orderId: 'ord-1', deliveryNote: 'Call before delivery' },
  });
  const paymentCard = makeAction({
    id: 'pay-2',
    psid: 'psid-b',
    actionType: 'payment_proof',
  });
  const handoff = makeHandoff('esc-2', 'psid-b');
  const folded = foldHandoffCards([noteCard, handoff, paymentCard], new Map());
  assert.equal(folded.length, 2);
  assert.equal(folded[0].id, 'pay-2');
  assert.equal(folded[0].foldedHandoff?.cardId, 'esc-2');
  assert.equal(folded[1].id, 'note-1');
  assert.equal(folded[1].foldedHandoff, undefined);
}

// 3. Handoff card alone -> not folded, still listed (with pendingHandoffItems if present).
//    Host card closed (removed) -> handoff card listed on its own again.
{
  const handoff = makeHandoff('esc-3', 'psid-c');
  const pendingMap = new Map<string, PendingHandoffItem[]>([
    ['psid-c', [{ question: 'May takip po ba?', reason: 'Unknown spec', passedAt: minsAgoIso(5) }]],
  ]);
  const alone = foldHandoffCards([handoff], pendingMap);
  assert.equal(alone.length, 1);
  assert.equal(alone[0].id, 'esc-3');
  assert.equal(alone[0].foldedHandoff, undefined);
  assert.equal(alone[0].pendingHandoffItems?.length, 1);
}

// 3b. botContinueBlocked mirrors hasSensitiveOpenCard: any other sensitive card in the chat
//     within 72h blocks "Bot can continue", even when it isn't the host; the handoff itself never does.
{
  const note = (id: string, psid: string) =>
    makeAction({
      id,
      psid,
      actionType: 'delivery_or_order_note',
      proposedPayload: { kind: 'delivery_or_order_note', orderId: 'ord-1', deliveryNote: 'Call first' },
    });
  const cancel = (id: string, psid: string, hoursAgo: number) =>
    makeAction({
      id,
      psid,
      actionType: 'order_cancel',
      createdAt: minsAgoIso(hoursAgo * 60),
      proposedPayload: { kind: 'order_cancel', orderId: 'ord-1', reason: 'Changed mind' },
    });
  const hostOf = (list: MessengerAiAction[]) => list.find((c) => c.foldedHandoff)?.foldedHandoff;

  const plain = foldHandoffCards([note('n1', 'psid-d'), makeHandoff('esc-d', 'psid-d')], new Map(), nowMs);
  assert.equal(hostOf(plain)?.botContinueBlocked, false, 'note only: hand-back allowed');

  const withCancel = foldHandoffCards(
    [note('n2', 'psid-e'), cancel('c2', 'psid-e', 1), makeHandoff('esc-e', 'psid-e')],
    new Map(),
    nowMs
  );
  assert.equal(hostOf(withCancel)?.botContinueBlocked, true, 'open cancel in the chat blocks it');

  const oldCancel = foldHandoffCards(
    [note('n3', 'psid-f'), cancel('c3', 'psid-f', 100), makeHandoff('esc-f', 'psid-f')],
    new Map(),
    nowMs
  );
  assert.equal(hostOf(oldCancel)?.botContinueBlocked, false, 'cancel older than 72h: server allows it too');

  const otherChat = foldHandoffCards(
    [note('n4', 'psid-g'), cancel('c4', 'psid-h', 1), makeHandoff('esc-g', 'psid-g')],
    new Map(),
    nowMs
  );
  assert.equal(hostOf(otherChat)?.botContinueBlocked, false, "another customer's cancel doesn't count");

  const checkerSoftHold = foldHandoffCards(
    [
      note('n5', 'psid-i'),
      makeHandoff('esc-i1', 'psid-i', 'Answer checker: Draft promises a refund.'),
      makeHandoff('esc-i2', 'psid-i', 'Needs confirmation'),
    ],
    new Map(),
    nowMs
  );
  assert.equal(
    hostOf(checkerSoftHold)?.botContinueBlocked,
    false,
    'Answer checker soft hold mentioning refund must not block Bot can continue'
  );

  const realRefundHold = foldHandoffCards(
    [
      note('n6', 'psid-j'),
      makeHandoff('esc-j1', 'psid-j', 'Needs confirmation'),
      makeHandoff('esc-j2', 'psid-j', 'Customer wants a refund'),
    ],
    new Map(),
    nowMs
  );
  assert.equal(hostOf(realRefundHold)?.botContinueBlocked, true, 'real refund escalation blocks Bot can continue');
}

// 4. Pending questions: dropped after 12h, dropped when real Business Suite agent replied after passedAt,
//    kept when agent replied before passedAt; bot / failed / Meta notice rows don't count.
{
  assert.equal(isRealAgentReply({ message_text: 'Meron po ₱1,500', metadata: { source: 'business_suite' } }), true);
  assert.equal(isRealAgentReply({ message_text: 'Auto reply', metadata: { sent_by_bot: true } }), false);
  assert.equal(isRealAgentReply({ message_text: 'Failed msg', metadata: { delivery: 'failed' } }), false);
  assert.equal(
    isRealAgentReply({ message_text: 'Your AI agent transferred this chat to you.', metadata: {} }),
    false
  );
  assert.equal(
    isRealAgentReply({ message_text: 'Hi Maria! Please let us know how we can help you.', metadata: {} }),
    false
  );

  const fakeSessions = [
    {
      psid: 'psid-answered',
      pending_handoff_json: {
        items: [{ question: 'Thickness?', reason: 'Unknown spec', passedAt: minsAgoIso(30) }],
        cardId: 'esc-a',
        holdingSentAt: minsAgoIso(30),
        reassuredAt: null,
      },
    },
    {
      psid: 'psid-still-waiting',
      pending_handoff_json: {
        items: [
          { question: 'New question?', reason: 'Unknown spec', passedAt: minsAgoIso(20) },
          { question: 'Expired question?', reason: 'Old', passedAt: minsAgoIso(13 * 60) },
        ],
        cardId: 'esc-w',
        holdingSentAt: minsAgoIso(20),
        reassuredAt: null,
      },
    },
  ];

  const fakeLogs = [
    // Real Business Suite reply AFTER passedAt(30m ago) -> clears psid-answered
    {
      customer_psid: 'psid-answered',
      sender_type: 'agent',
      message_text: '1.2mm thick po maam',
      metadata: {},
      created_at: minsAgoIso(10),
    },
    // Real reply BEFORE passedAt(20m ago) + bot/failed/Meta noise AFTER -> does NOT clear psid-still-waiting
    {
      customer_psid: 'psid-still-waiting',
      sender_type: 'agent',
      message_text: 'Earlier greeting',
      metadata: {},
      created_at: minsAgoIso(40),
    },
    {
      customer_psid: 'psid-still-waiting',
      sender_type: 'agent',
      message_text: 'Bot reassurance',
      metadata: { sent_by_bot: true },
      created_at: minsAgoIso(5),
    },
    {
      customer_psid: 'psid-still-waiting',
      sender_type: 'agent',
      message_text: 'Failed reply',
      metadata: { delivery: 'failed' },
      created_at: minsAgoIso(4),
    },
    {
      customer_psid: 'psid-still-waiting',
      sender_type: 'agent',
      message_text: 'Hi Customer! Please let us know how we can help you.',
      metadata: {},
      created_at: minsAgoIso(3),
    },
  ];

  const fakeSupabase = {
    from(table: string) {
      return {
        select() {
          return this;
        },
        in() {
          return this;
        },
        eq() {
          return this;
        },
        gt() {
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        then(resolve: (val: { data: unknown[] }) => unknown) {
          if (table === 'chatbot_sessions') return resolve({ data: fakeSessions });
          if (table === 'conversation_logs') return resolve({ data: fakeLogs });
          return resolve({ data: [] });
        },
      };
    },
  } as unknown as SupabaseClient;

  const loaded = await loadPendingByPsid(fakeSupabase, ['psid-answered', 'psid-still-waiting'], nowMs);
  assert.equal(loaded.has('psid-answered'), false);
  const waiting = loaded.get('psid-still-waiting');
  assert.equal(waiting?.length, 1);
  assert.equal(waiting?.[0].question, 'New question?');
}

// 5. Hand-back permission & sensitive-card server guard (fake Supabase).
{
  assert.equal(
    canCallerHandBackCard({ assignee_ids: ['sales-2'], not_mine_ids: [] }, { id: 'sales-1', isManagement: false, isSales: true }),
    false
  );
  assert.equal(
    canCallerHandBackCard({ assignee_ids: [], not_mine_ids: ['sales-1'] }, { id: 'sales-1', isManagement: false, isSales: true }),
    false
  );
  assert.equal(
    canCallerHandBackCard({ assignee_ids: [], not_mine_ids: [] }, { id: 'inv-1', isManagement: false, isSales: false }),
    false
  );
  assert.equal(
    canCallerHandBackCard({ assignee_ids: ['sales-2'], not_mine_ids: [] }, { id: 'owner-1', isManagement: true, isSales: false }),
    true
  );

  let updatedCards: Array<Record<string, unknown>> = [];
  let upsertedSessions: Array<Record<string, unknown>> = [];

  function createFakeHandbackDb(opts: {
    card: { id: string; psid: string; action_type: string; assignee_ids: string[]; not_mine_ids: string[] };
    openCardsInChat: Array<{ id: string; action_type: string; ai_reasoning: string }>;
  }): SupabaseClient {
    return {
      from(table: string) {
        const state: { mode: 'select' | 'update' | 'upsert'; payload?: Record<string, unknown> } = { mode: 'select' };
        const builder = {
          select() {
            return builder;
          },
          update(p: Record<string, unknown>) {
            state.mode = 'update';
            state.payload = p;
            return builder;
          },
          upsert(p: Record<string, unknown>) {
            upsertedSessions.push(p);
            return Promise.resolve({ error: null });
          },
          eq() {
            return builder;
          },
          gte() {
            return builder;
          },
          limit() {
            return builder;
          },
          order() {
            return builder;
          },
          single() {
            if (table === 'chatbot_settings') {
              return Promise.resolve({
                data: { id: 1, human_pause_hours: 12, updated_at: nowMs },
                error: null,
              });
            }
            return Promise.resolve({ data: null, error: null });
          },
          maybeSingle() {
            if (table === 'messenger_ai_actions') return Promise.resolve({ data: opts.card, error: null });
            if (table === 'chatbot_settings') return Promise.resolve({ data: { human_pause_hours: 12 }, error: null });
            return Promise.resolve({ data: null, error: null });
          },
          then(resolve: (v: { data: unknown; error: null }) => unknown) {
            if (table === 'messenger_ai_actions' && state.mode === 'update') {
              updatedCards.push(state.payload ?? {});
              return resolve({ data: [{ id: opts.card.id }], error: null });
            }
            if (table === 'messenger_ai_actions') {
              return resolve({ data: opts.openCardsInChat, error: null });
            }
            if (table === 'chatbot_topic_rules') {
              return resolve({ data: [], error: null });
            }
            return resolve({ data: [], error: null });
          },
        };
        return builder;
      },
    } as unknown as SupabaseClient;
  }

  // Sales agent on another agent's card -> 403
  const dbWrongAgent = createFakeHandbackDb({
    card: { id: 'esc-1', psid: 'psid-1', action_type: 'chatbot_escalation', assignee_ids: ['sales-2'], not_mine_ids: [] },
    openCardsInChat: [],
  });
  await assert.rejects(
    () => handBackFromCard(dbWrongAgent, 'esc-1', 'handed_back_to_bot', { id: 'sales-1', name: 'Sales 1', isManagement: false, isSales: true }),
    (err: unknown) => (err as { status?: number }).status === 403
  );

  // Payment card open in chat -> "Bot can continue" refused (409), "I'll keep this chat" allowed
  const dbWithPayment = createFakeHandbackDb({
    card: { id: 'esc-1', psid: 'psid-1', action_type: 'chatbot_escalation', assignee_ids: ['sales-1'], not_mine_ids: [] },
    openCardsInChat: [
      { id: 'esc-1', action_type: 'chatbot_escalation', ai_reasoning: 'Unknown spec' },
      { id: 'pay-1', action_type: 'payment_proof', ai_reasoning: 'GCash receipt' },
    ],
  });
  await assert.rejects(
    () => handBackFromCard(dbWithPayment, 'esc-1', 'handed_back_to_bot', { id: 'sales-1', name: 'Sales 1', isManagement: false, isSales: true }),
    (err: unknown) => (err as { status?: number }).status === 409
  );
  updatedCards = [];
  upsertedSessions = [];
  await handBackFromCard(dbWithPayment, 'esc-1', 'agent_keeps_chat', { id: 'sales-1', name: 'Sales 1', isManagement: false, isSales: true });
  assert.equal(updatedCards.length, 2);
  assert.equal(upsertedSessions.length, 1);

  // Handoff card alone (even with sensitive reason text) -> excludeId ignores itself so "Bot can continue" succeeds
  const dbHandoffOnly = createFakeHandbackDb({
    card: { id: 'esc-1', psid: 'psid-1', action_type: 'chatbot_escalation', assignee_ids: ['sales-1'], not_mine_ids: [] },
    openCardsInChat: [{ id: 'esc-1', action_type: 'chatbot_escalation', ai_reasoning: 'Customer mentioned refund' }],
  });
  updatedCards = [];
  upsertedSessions = [];
  await handBackFromCard(dbHandoffOnly, 'esc-1', 'handed_back_to_bot', { id: 'sales-1', name: 'Sales 1', isManagement: false, isSales: true });
  assert.equal(updatedCards.length, 2);
  assert.equal(upsertedSessions.length, 1);
  assert.equal(upsertedSessions[0].bot_paused, false);
}

// 6. Client SENSITIVE_COPILOT_CARD_TYPES stays aligned with server SENSITIVE_CARD_TYPES.
for (const t of SENSITIVE_CARD_TYPES) {
  assert.equal(isSensitiveCopilotCardType(t), true);
}
assert.equal(isSensitiveCopilotCardType('order_edit_items'), false);

// 7. Option A merged card (no standalone chatbot_escalation row) surfaces in Needs reply & clears once handled.
{
  const mergedEdit = makeAction({
    id: 'merged-edit',
    psid: 'psid-opt-a',
    actionType: 'order_edit_items',
    summaryTaglish: 'Needs reply: May induction po ba to? · Edit order',
    aiReasoning: '[Sales Chatbot Handoff] Edit order [Also needs sales reply: Stove compatibility]',
    draftReply: 'Sige po, ipapasa ko sa sales.',
  });
  const pendingMap = new Map<string, PendingHandoffItem[]>([
    ['psid-opt-a', [{ question: 'May induction po ba to?', reason: 'Stove compatibility', passedAt: minsAgoIso(5) }]],
  ]);
  assert.equal(hasMergedEscalationNote(mergedEdit), true);
  const folded = foldHandoffCards([mergedEdit], pendingMap, nowMs);
  assert.equal(folded.length, 1);
  assert.equal(folded[0].foldedHandoff?.cardId, 'merged-edit');
  assert.equal(folded[0].foldedHandoff?.reason, 'Stove compatibility');
  assert.equal(folded[0].foldedHandoff?.pendingItems.length, 1);
  assert.equal(folded[0].foldedHandoff?.botContinueBlocked, false);

  const mergedPayment = makeAction({
    id: 'merged-pay',
    psid: 'psid-opt-pay',
    actionType: 'payment_proof',
    summaryTaglish: 'Needs reply: Kailan ship? · GCash ₱1,500',
    aiReasoning: 'GCash receipt [Also needs sales reply: Ship date]',
  });
  const foldedPay = foldHandoffCards([mergedPayment], new Map(), nowMs);
  assert.equal(foldedPay[0].foldedHandoff?.botContinueBlocked, true, 'sensitive host card blocks Bot can continue');

  const handledMerged = makeAction({
    ...mergedEdit,
    staffNote: MERGED_REPLY_HANDLED_TAG,
  });
  assert.equal(hasMergedEscalationNote(handledMerged), false);
  const foldedHandled = foldHandoffCards([handledMerged], pendingMap, nowMs);
  assert.equal(foldedHandled[0].foldedHandoff, undefined);
}

console.log('COPILOT_HANDOFF_FOLD_TESTS_PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
