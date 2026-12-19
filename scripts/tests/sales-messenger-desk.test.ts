/**
 * Sales Messenger Desk & Shared Pill Stack tests: zero DB, zero network, zero AI.
 * Run: npx tsx scripts/tests/sales-messenger-desk.test.ts
 */
import assert from 'node:assert/strict';
import {
  consumeDeskPreferredTab,
  defaultDeskTab,
  deskCounts,
  deskLabel,
  hasVisibleFilterVariety,
  isDeskSuppressedPath,
  isUrgentPopupCard,
  onOpenMessengerDesk,
  openMessengerDesk,
  preferredDeskTabForActions,
  rememberDeskPreferredTab,
  resetDeskEventStateForTests,
  resolveActiveCheckFilter,
  splitDeskTabs,
  type MessengerDeskTab,
} from '@/lib/messenger-ai/messenger-desk';
import { FLOATING_PILL_PRIORITY, sortPillPriorities } from '@/components/dashboard/floating-pill-stack';
import { canCallerSeeDueFollowup } from '@/lib/services/chatbot/chat-followup-service';
import type { MessengerAiAction } from '@/types';

const nowIso = '2026-12-18T04:00:00.000Z';

function makeAction(overrides: Partial<MessengerAiAction> = {}): MessengerAiAction {
  return {
    id: 'act-1',
    psid: 'psid-1',
    customerId: 'cust-1',
    customerName: 'Maria Santos',
    orderId: 'ord-1',
    sourceLogIds: [],
    chatExcerpt: 'Sample message',
    attachmentUrl: null,
    actionType: 'payment_proof',
    executionMode: 'stage_confirm',
    confidence: 0.9,
    ambiguousOrder: false,
    aiReasoning: 'Payment screenshot',
    summaryTaglish: 'Nagpadala ng GCash receipt',
    draftReply: null,
    beforeSnapshot: {},
    proposedPayload: {
      kind: 'payment_proof',
      orderId: 'ord-1',
      totalAmount: 1500,
      paymentMethod: 'GCash',
      referenceNumber: '1234567890123',
      receiverVerified: true,
      shares: [{ orderId: 'ord-1', amount: 1500 }],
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
    createdAt: nowIso,
    ...overrides,
  };
}

// 1. Pill label: counts urgent + needs reply + follow-ups only (non-urgent Checks excluded, even for owners).
{
  const cards: MessengerAiAction[] = [
    makeAction({ id: 'u1', urgentPopup: true }),
    makeAction({ id: 'c1', urgentPopup: false, actionType: 'delivery_or_order_note' }),
    makeAction({ id: 'c2', urgentPopup: false, actionType: 'payment_promise' }),
    makeAction({ id: 'e1', actionType: 'chatbot_escalation', urgentPopup: false }),
    makeAction({
      id: 'f1',
      actionType: 'order_edit_items',
      urgentPopup: false,
      foldedHandoff: {
        cardId: 'e2',
        reason: 'Asking dimensions',
        agentRepliedAt: null,
        pendingItems: [],
      },
    }),
  ];
  const counts = deskCounts(cards, [{ id: 'fu-1' }, { id: 'fu-2' }, { id: 'fu-3' }]);
  assert.equal(counts.urgent, 1);
  assert.equal(counts.needReply, 2, 'counts both standalone escalation and folded handoff');
  assert.equal(counts.followups, 3);
  assert.equal(counts.totalBadge, 6);
  assert.equal(deskLabel(counts), '1 urgent · 2 need reply · 3 follow-ups');
  assert.equal(defaultDeskTab(counts), 'checks');
}

// 2. Zero counts -> empty label; singular grammar -> "1 needs reply · 1 follow-up".
{
  const zero = deskCounts([makeAction({ id: 'c1', urgentPopup: false })], []);
  assert.equal(zero.totalBadge, 0);
  assert.equal(deskLabel(zero), '');

  const single = deskCounts(
    [makeAction({ id: 'e1', actionType: 'chatbot_escalation', urgentPopup: false })],
    [{ id: 'fu-1' }]
  );
  assert.equal(deskLabel(single), '1 needs reply · 1 follow-up');
  assert.equal(defaultDeskTab(single), 'reply');

  const followupsOnly = deskCounts([], [{ id: 'fu-1' }]);
  assert.equal(deskLabel(followupsOnly), '1 follow-up');
  assert.equal(defaultDeskTab(followupsOnly), 'followups');
}

// 2b. Handoffs the agent already replied on are "to give back to bot", not "need reply".
{
  const replied = new Date(Date.now() - 10 * 60_000).toISOString();
  const counts = deskCounts(
    [
      makeAction({ id: 'e1', actionType: 'chatbot_escalation', urgentPopup: false, agentRepliedAt: replied }),
      makeAction({
        id: 'f1',
        actionType: 'payment_proof',
        urgentPopup: false,
        foldedHandoff: { cardId: 'e2', reason: null, agentRepliedAt: replied, pendingItems: [] },
      }),
      makeAction({ id: 'e3', actionType: 'chatbot_escalation', urgentPopup: false, agentRepliedAt: null }),
    ],
    []
  );
  assert.equal(counts.needReply, 1);
  assert.equal(counts.giveBack, 2);
  assert.equal(counts.totalBadge, 3);
  assert.equal(deskLabel(counts), '1 needs reply · 2 to give back to bot');

  const giveBackCard = makeAction({ id: 'e1', actionType: 'chatbot_escalation', urgentPopup: false, agentRepliedAt: replied });
  assert.equal(defaultDeskTab(deskCounts([giveBackCard], [{ id: 'fu-1' }])), 'followups', 'follow-ups before give-backs');
  assert.equal(defaultDeskTab(deskCounts([giveBackCard], [])), 'reply');
}

// 3. Tab split: Needs reply vs Checks (urgent first).
{
  const nonUrgentEdit = makeAction({
    id: 'edit-1',
    actionType: 'order_edit_items',
    confidence: 0.9,
    proposedPayload: {
      kind: 'order_edit_items',
      orderId: 'ord-1',
      createNewOrder: false,
      items: [],
    },
    foldedHandoff: {
      cardId: 'esc-folded',
      reason: 'Spec question',
      agentRepliedAt: null,
      pendingItems: [],
    },
  });
  const urgentPayment = makeAction({
    id: 'pay-1',
    actionType: 'payment_proof',
    urgentPopup: true,
    createdAt: '2026-12-18T03:00:00.000Z',
  });
  const standaloneEsc = makeAction({
    id: 'esc-1',
    actionType: 'chatbot_escalation',
    proposedPayload: {
      kind: 'chatbot_escalation',
      orderId: null,
      chatbotReplyId: 'cr-1',
      topic: 'product_inquiry',
      escalationReason: 'Unknown spec',
      holdingReplySent: true,
      suggestedReply: null,
    },
  });

  const { reply, checks } = splitDeskTabs([nonUrgentEdit, standaloneEsc, urgentPayment]);
  assert.deepEqual(
    reply.map((c) => c.id),
    ['edit-1', 'esc-1']
  );
  assert.deepEqual(
    checks.map((c) => c.id),
    ['pay-1', 'edit-1'],
    'checks excludes standalone escalation, keeps folded host card, and puts urgent first'
  );
}

// 4. urgentPopup: true only when Urgent Pop-up rule is ON and card meets urgency rules.
{
  const urgentPayment = makeAction({ id: 'p-urgent', actionType: 'payment_proof', confidence: 0.9 });
  const lowConfPayment = makeAction({
    id: 'p-low',
    actionType: 'payment_proof',
    confidence: 0.5,
    proposedPayload: {
      kind: 'payment_proof',
      orderId: 'ord-1',
      totalAmount: 1500,
      paymentMethod: 'GCash',
      referenceNumber: null,
      receiverVerified: true,
      shares: [],
    },
  });
  const rulesOn = new Map([['payment_proof', { popup: true }]]);
  const rulesOff = new Map([['payment_proof', { popup: false }]]);

  assert.equal(isUrgentPopupCard(urgentPayment, rulesOn), true);
  assert.equal(isUrgentPopupCard(urgentPayment, rulesOff), false);
  assert.equal(isUrgentPopupCard(lowConfPayment, rulesOn), false);
  assert.equal(isUrgentPopupCard(urgentPayment, new Map()), false);
}

// 5. Pill stack order by priority (lowest sits at bottom).
{
  const shuffled = [
    { key: 'recount', priority: FLOATING_PILL_PRIORITY.recount },
    { key: 'desk', priority: FLOATING_PILL_PRIORITY.desk },
    { key: 'handoverWatch', priority: FLOATING_PILL_PRIORITY.handoverWatch },
    { key: 'returns', priority: FLOATING_PILL_PRIORITY.returns },
    { key: 'busSf', priority: FLOATING_PILL_PRIORITY.busSf },
    { key: 'shipHolds', priority: FLOATING_PILL_PRIORITY.shipHolds },
  ];
  assert.deepEqual(
    sortPillPriorities(shuffled).map((i) => i.key),
    ['desk', 'returns', 'shipHolds', 'busSf', 'handoverWatch', 'recount']
  );
}

// 6. Suppressed paths match Tasks, Approval Queue, and AI Checks tab.
{
  assert.equal(isDeskSuppressedPath('/dashboard/tasks', null), true);
  assert.equal(isDeskSuppressedPath('/dashboard/approval-queue', null), true);
  assert.equal(isDeskSuppressedPath('/dashboard', 'ai-checks'), true);
  assert.equal(isDeskSuppressedPath('/dashboard', 'overview'), false);
  assert.equal(isDeskSuppressedPath('/dashboard/orders/123', null), false);
}

// 7. Owners/management see unassigned due follow-ups alongside Sales; Inventory-only does not.
{
  const owner = { id: 'owner-1', isSales: false, isManagement: true };
  const sales = { id: 'sales-1', isSales: true, isManagement: false };
  const inv = { id: 'inv-1', isSales: false, isManagement: false };
  assert.equal(canCallerSeeDueFollowup([], owner), true);
  assert.equal(canCallerSeeDueFollowup([], sales), true);
  assert.equal(canCallerSeeDueFollowup([], inv), false);
  assert.equal(canCallerSeeDueFollowup(['sales-2'], owner), false);
  assert.equal(canCallerSeeDueFollowup(['owner-1'], owner), true);
}

// 8. Filter auto-fallback resets to 'all' when the selected category empties.
{
  const available = new Set<'all' | 'edits'>(['all', 'edits']);
  assert.equal(resolveActiveCheckFilter('payments', available), 'all');
  assert.equal(resolveActiveCheckFilter('edits', available), 'edits');
  assert.equal(resolveActiveCheckFilter('all', available), 'all');
}

// 9. Filter chip variety hides redundant single-category / identical Urgent chips.
{
  assert.equal(
    hasVisibleFilterVariety(
      [
        { key: 'all', count: 2 },
        { key: 'urgent', count: 2 },
        { key: 'payments', count: 2 },
      ],
      2
    ),
    false,
    'hides chips when every chip shows the exact same 2 cards'
  );
  assert.equal(
    hasVisibleFilterVariety(
      [
        { key: 'all', count: 3 },
        { key: 'urgent', count: 2 },
        { key: 'payments', count: 3 },
      ],
      3
    ),
    true,
    'shows chips when Urgent narrows 3 payments down to 2'
  );
}

// 10. Escalation-only queues route to 'reply'; queues with checks route to 'checks'.
{
  assert.equal(preferredDeskTabForActions([{ actionType: 'chatbot_escalation' }]), 'reply');
  assert.equal(
    preferredDeskTabForActions([{ actionType: 'chatbot_escalation' }, { actionType: 'payment_proof' }]),
    'checks'
  );
}

// 11. Cold-load openMessengerDesk buffers until listener subscribes and clears stale preferredDeskTab.
{
  resetDeskEventStateForTests();
  rememberDeskPreferredTab('followups');
  openMessengerDesk('checks');
  assert.equal(consumeDeskPreferredTab(), null, 'openMessengerDesk clears stale preferred tab');

  const received: Array<MessengerDeskTab | undefined> = [];
  const unsub = onOpenMessengerDesk((tab) => received.push(tab));
  assert.deepEqual(received, ['checks'], 'drains buffered cold-load open request once on subscribe');
  unsub();

  const receivedSecond: Array<MessengerDeskTab | undefined> = [];
  const unsub2 = onOpenMessengerDesk((tab) => receivedSecond.push(tab));
  assert.deepEqual(receivedSecond, [], 'buffered open request is consumed only once');
  unsub2();
  resetDeskEventStateForTests();
}

console.log('SALES_MESSENGER_DESK_TESTS_PASSED');
