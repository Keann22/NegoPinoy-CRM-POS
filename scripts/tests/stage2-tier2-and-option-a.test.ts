import assert from 'node:assert/strict';
import {
  buildMergedCardSummary,
  ESCALATION_FANOUT_MINUTES,
  FANOUT_NOTE_TAG,
  OWNER_ALERT_NOTE_TAG,
  shouldAlertOwnerForStuckHardCard,
  shouldFanOutEscalationCard,
  STUCK_HARD_CARD_HOURS,
} from '../../src/lib/services/chatbot/chatbot-tier2-safety';
import {
  PENDING_HANDOFF_OPEN_CARD_TTL_MS,
  PENDING_HANDOFF_TTL_MS,
  prunePendingHandoff,
} from '../../src/lib/services/chatbot/chatbot-pending-handoff';
import {
  COPILOT_BOT_DEFER_WINDOW_SECONDS,
  shouldDeferBurstForChatbot,
} from '../../src/lib/services/messenger-ai/copilot-bot-defer';
import type { PendingHandoff } from '../../src/types';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

const NOW = Date.parse('2026-12-18T12:00:00Z');
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

// 1. shouldFanOutEscalationCard
test('fan-out: false under 30 min', () => {
  assert.equal(
    shouldFanOutEscalationCard({
      createdAt: minsAgo(ESCALATION_FANOUT_MINUTES - 1),
      assigneeIds: ['agent-1'],
      hasRealHumanReplyAfter: false,
      isOwnerOnlyAssignee: false,
      aiReasoning: 'Needs sales reply',
      staffNote: null,
      nowMs: NOW,
    }),
    false
  );
});

test('fan-out: true at >= 30 min with no human reply', () => {
  assert.equal(
    shouldFanOutEscalationCard({
      createdAt: minsAgo(ESCALATION_FANOUT_MINUTES),
      assigneeIds: ['agent-1'],
      hasRealHumanReplyAfter: false,
      isOwnerOnlyAssignee: false,
      aiReasoning: 'Needs sales reply',
      staffNote: null,
      nowMs: NOW,
    }),
    true
  );
});

test('fan-out: false when already replied, owner-only, owner test, or already fanned out', () => {
  const base = {
    createdAt: minsAgo(45),
    assigneeIds: ['agent-1'],
    hasRealHumanReplyAfter: false,
    isOwnerOnlyAssignee: false,
    aiReasoning: 'Needs sales reply',
    staffNote: null as string | null,
    nowMs: NOW,
  };
  assert.equal(shouldFanOutEscalationCard({ ...base, hasRealHumanReplyAfter: true }), false);
  assert.equal(shouldFanOutEscalationCard({ ...base, isOwnerOnlyAssignee: true }), false);
  assert.equal(shouldFanOutEscalationCard({ ...base, aiReasoning: '[Owner Test] check' }), false);
  assert.equal(shouldFanOutEscalationCard({ ...base, staffNote: FANOUT_NOTE_TAG }), false);
  assert.equal(shouldFanOutEscalationCard({ ...base, assigneeIds: [] }), false);
});

// 2. shouldAlertOwnerForStuckHardCard
test('owner hard alert: false under 4h, true at 4h-72h for sensitive types, false >72h', () => {
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'payment_proof',
      aiReasoning: 'GCash receipt',
      createdAt: hoursAgo(STUCK_HARD_CARD_HOURS - 0.5),
      hasRealHumanReplyAfter: false,
      staffNote: null,
      nowMs: NOW,
    }),
    false
  );
  for (const actionType of ['payment_proof', 'order_cancel', 'damage_or_complaint']) {
    assert.equal(
      shouldAlertOwnerForStuckHardCard({
        actionType,
        aiReasoning: null,
        createdAt: hoursAgo(STUCK_HARD_CARD_HOURS),
        hasRealHumanReplyAfter: false,
        staffNote: null,
        nowMs: NOW,
      }),
      true
    );
  }
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'chatbot_escalation',
      aiReasoning: 'Customer angry about broken item',
      createdAt: hoursAgo(5),
      hasRealHumanReplyAfter: false,
      staffNote: null,
      nowMs: NOW,
    }),
    true
  );
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'chatbot_escalation',
      aiReasoning: 'Unknown rice barrel height',
      createdAt: hoursAgo(5),
      hasRealHumanReplyAfter: false,
      staffNote: null,
      nowMs: NOW,
    }),
    false
  );
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'order_cancel',
      aiReasoning: null,
      createdAt: hoursAgo(73),
      hasRealHumanReplyAfter: false,
      staffNote: null,
      nowMs: NOW,
    }),
    false
  );
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'order_cancel',
      aiReasoning: null,
      createdAt: hoursAgo(5),
      hasRealHumanReplyAfter: true,
      staffNote: null,
      nowMs: NOW,
    }),
    false
  );
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'order_cancel',
      aiReasoning: null,
      createdAt: hoursAgo(5),
      hasRealHumanReplyAfter: false,
      staffNote: OWNER_ALERT_NOTE_TAG,
      nowMs: NOW,
    }),
    false
  );
});

// 3. prunePendingHandoff with hasOpenCard
test('prunePendingHandoff: drops at 12h without open card, survives 24h and drops at 72h with open card', () => {
  const pending24h: PendingHandoff = {
    items: [{ question: 'gaano kataas yung 25kg?', reason: 'spec missing', passedAt: hoursAgo(24) }],
    cardId: 'card-1',
    holdingSentAt: hoursAgo(24),
    reassuredAt: null,
  };
  assert.equal(prunePendingHandoff(pending24h, { nowMs: NOW, hasOpenCard: false }), null);
  assert.equal(prunePendingHandoff(pending24h, { nowMs: NOW, hasOpenCard: true })?.items.length, 1);

  const pending73h: PendingHandoff = {
    items: [{ question: 'gaano kataas?', reason: 'spec', passedAt: new Date(NOW - PENDING_HANDOFF_OPEN_CARD_TTL_MS - 1000).toISOString() }],
    cardId: 'card-1',
    holdingSentAt: null,
    reassuredAt: null,
  };
  assert.equal(prunePendingHandoff(pending73h, { nowMs: NOW, hasOpenCard: true }), null);

  // Real agent reply clears even with open card
  assert.equal(
    prunePendingHandoff(pending24h, { nowMs: NOW, hasOpenCard: true, latestAgentReplyAt: hoursAgo(1) }),
    null
  );
  assert.equal(PENDING_HANDOFF_TTL_MS < PENDING_HANDOFF_OPEN_CARD_TTL_MS, true);
});

// 4. shouldDeferBurstForChatbot
test('shouldDeferBurstForChatbot: defers fresh bot-owned burst, bypasses human/paused/catchup/expired', () => {
  const base = {
    chatbotActive: true,
    onlyAfterMetaTransfer: false,
    isCatchup: false,
    newestMsgAtIso: minsAgo(2),
    hasUnprocessedChatbotLog: true,
    threadIsHumanOwned: false,
    hasMetaTransfer: false,
    sessionBotPaused: false,
    sessionPausedUntilIso: null as string | null,
    nowMs: NOW,
  };
  assert.equal(shouldDeferBurstForChatbot(base), true);
  assert.equal(shouldDeferBurstForChatbot({ ...base, chatbotActive: false }), false);
  assert.equal(shouldDeferBurstForChatbot({ ...base, isCatchup: true }), false);
  assert.equal(shouldDeferBurstForChatbot({ ...base, hasUnprocessedChatbotLog: false }), false);
  assert.equal(shouldDeferBurstForChatbot({ ...base, threadIsHumanOwned: true }), false);
  assert.equal(shouldDeferBurstForChatbot({ ...base, sessionBotPaused: true }), false);
  assert.equal(shouldDeferBurstForChatbot({ ...base, sessionPausedUntilIso: new Date(NOW + 60_000).toISOString() }), false);
  assert.equal(shouldDeferBurstForChatbot({ ...base, onlyAfterMetaTransfer: true, hasMetaTransfer: false }), false);
  assert.equal(shouldDeferBurstForChatbot({ ...base, onlyAfterMetaTransfer: true, hasMetaTransfer: true }), true);
  assert.equal(
    shouldDeferBurstForChatbot({
      ...base,
      newestMsgAtIso: new Date(NOW - COPILOT_BOT_DEFER_WINDOW_SECONDS * 1000 - 1000).toISOString(),
    }),
    false
  );
});

// 5. buildMergedCardSummary
test('buildMergedCardSummary: merges cleanly, idempotent, capped at 160 chars', () => {
  const merged = buildMergedCardSummary(
    'GCash ₱1,500 on #A12B3C4',
    ['Kailan po dating ng stock?'],
    'Stock ETA'
  );
  assert.ok(merged.startsWith('Needs reply: Kailan po dating ng stock? · GCash'));
  assert.equal(buildMergedCardSummary(merged, ['other'], 'other'), merged);
  const long = buildMergedCardSummary('A'.repeat(180), ['B'.repeat(100)], 'reason');
  assert.ok(long.length <= 160);
});

console.log(`\nPassed ${passed} tests.`);
