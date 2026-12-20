/**
 * Bot-first hand-back rules (owner, 2026-12-17): zero DB, zero network, zero LLM.
 * Run: npx tsx scripts/tests/chatbot-handback.test.ts
 */
import assert from 'node:assert/strict';
import {
  botMayAnswerThread,
  firstCustomerMessageAfter,
  formatAgentKeepsReason,
  formatHandBackReason,
  handBackTiming,
  isAgentKeepsReason,
  isBotEscalationPauseReason,
  isCooldownTakeBackDue,
  isSensitiveCardBlockingBot,
  isSensitiveEscalationReason,
  logIdsToMarkWhilePaused,
  shouldAutoResumeAfterSensitiveCard,
} from '@/lib/services/chatbot/chatbot-handback';
import {
  classifyMetaThread,
  computeActiveHumanPause,
  isAutoHumanReplyPauseReason,
  isExplicitSessionPause,
  isMetaSystemOrNoise,
  parseManualResumeAtMs,
} from '@/lib/services/chatbot/meta-thread-state';

const base = Date.parse('2026-12-17T02:00:00.000Z'); // 10:00 AM PHT
const at = (min: number) => new Date(base + min * 60_000).toISOString();

const TRANSFER = 'Your AI agent transferred this chat to you because the customer is ready to buy.';
const logs = [
  { id: 'l1', sender_type: 'customer', message_text: 'Magkano po yung 50L kaldero?', created_at: at(0) },
  { id: 'l2', sender_type: 'customer', message_text: TRANSFER, created_at: at(1) },
  { id: 'l3', sender_type: 'agent', message_text: 'Sandali lang po', created_at: at(2), metadata: { sent_by_bot: true } },
  { id: 'l4', sender_type: 'agent', message_text: 'Meron po, ₱2,500', created_at: at(10), metadata: { sent_by_staff: 'Joan' } },
  { id: 'l5', sender_type: 'customer', message_text: 'COD po ba sa Cavite?', created_at: at(20) },
  { id: 'l6', sender_type: 'customer', message_text: 'Hello po?', created_at: at(35) },
];
const cls = classifyMetaThread(logs);

// 1. An agent's reply after a Meta transfer = the agent has the chat; the bot's own message doesn't count.
assert.equal(cls.state, 'human_taken_over');
assert.equal(cls.latestHumanReplyAt, at(10));
assert.ok(cls.transferAt);
const pause = computeActiveHumanPause({ cls, humanPauseHours: 12, nowMs: base + 25 * 60_000 });
assert.equal(pause.active, true);
assert.equal(pause.lastHumanAtIso, at(10));
assert.equal(
  computeActiveHumanPause({ cls, humanPauseHours: 12, nowMs: base + 41 * 60_000 }).active,
  false,
  'routine human reply cools down after 30 min (no 12h lockout)'
);
assert.equal(
  computeActiveHumanPause({
    cls,
    humanPauseHours: 12,
    manualResumeReason: formatAgentKeepsReason('Joan'),
    sessionPausedUntil: new Date(base + 12 * 3_600_000).toISOString(),
    nowMs: base + 4 * 3_600_000,
  }).active,
  true,
  'explicit Agent keeps chat honors humanPauseHours when sessionPausedUntil is active'
);
assert.equal(
  computeActiveHumanPause({
    cls,
    humanPauseHours: 12,
    manualResumeReason: formatAgentKeepsReason('Joan'),
    sessionPausedUntil: new Date(base - 60_000).toISOString(),
    nowMs: base + 41 * 60_000,
  }).active,
  false,
  'expired Agent keeps chat falls back to 30 min cooldown instead of re-arming 12h'
);

// 2. The customer has waited since their first message after the agent's reply (not the newest one).
assert.equal(firstCustomerMessageAfter(cls.cleanTranscript, at(10)), at(20));
assert.equal(firstCustomerMessageAfter(cls.cleanTranscript, at(40)), null);

const timing = (nowMin: number, over: Partial<Parameters<typeof handBackTiming>[0]> = {}) =>
  handBackTiming({
    humanPauseActive: true,
    lastHumanAtIso: at(10),
    firstWaitingCustomerAtIso: at(20),
    agentKeeps: false,
    manuallyPaused: false,
    botMayOwnChat: true,
    nowMs: base + nowMin * 60_000,
    ...over,
  });

// 3. 30 minutes after the customer's first waiting message, the bot takes the chat back.
assert.equal(timing(30), 'wait');
assert.equal(timing(49), 'wait');
assert.equal(timing(50), 'due');

// 4. Never: agent tapped "I'll keep this chat", bot paused by hand, nothing waiting, no Meta transfer ever.
assert.equal(timing(90, { agentKeeps: true }), 'not_eligible');
assert.equal(timing(90, { manuallyPaused: true }), 'not_eligible');
assert.equal(timing(90, { firstWaitingCustomerAtIso: null }), 'not_eligible');
assert.equal(timing(90, { botMayOwnChat: false }), 'not_eligible');
assert.equal(timing(90, { humanPauseActive: false }), 'not_eligible');
// A customer message before the agent's last reply isn't "waiting".
assert.equal(timing(90, { firstWaitingCustomerAtIso: at(5) }), 'not_eligible');

// 5. Hand-back markers end the human pause; a later agent message starts it again.
const handed = formatHandBackReason('agent', at(15), 'Joan');
assert.equal(parseManualResumeAtMs(handed), Date.parse(at(15)));
const takenBack = formatHandBackReason('fallback', at(50));
assert.equal(parseManualResumeAtMs(takenBack), Date.parse(at(50)));
assert.equal(parseManualResumeAtMs('Manually resumed at 2026-12-17T02:00:00.000Z by Keneth'), base);
assert.equal(parseManualResumeAtMs('Human agent replied'), null);
assert.equal(
  computeActiveHumanPause({ cls, humanPauseHours: 12, manualResumeReason: handed, nowMs: base + 25 * 60_000 }).active,
  false
);
assert.equal(
  computeActiveHumanPause({
    cls,
    humanPauseHours: 12,
    manualResumeReason: formatHandBackReason('agent', at(5), 'Joan'),
    nowMs: base + 25 * 60_000,
  }).active,
  true,
  'an agent message after the hand-back pauses the bot again'
);

// 6. After a hand-back the bot may answer the chat again; while the agent has it, it may not.
assert.equal(botMayAnswerThread(cls, false), true);
assert.equal(botMayAnswerThread(cls, true), false);
assert.equal(botMayAnswerThread({ state: 'human_taken_over', transferAt: null }, false), false);
assert.equal(botMayAnswerThread({ state: 'meta_ai', transferAt: at(1) }, false), false);
assert.equal(botMayAnswerThread({ state: 'transferred_to_us', transferAt: at(1) }, false), true);

// 7. While waiting, the customer's messages since the agent's reply stay unprocessed (the bot may still answer them).
const unproc = logs.slice(3).map((l) => ({ id: l.id, sender_type: l.sender_type, created_at: l.created_at }));
assert.deepEqual(logIdsToMarkWhilePaused(unproc, { action: 'hold', waitingSinceIso: at(20) }), ['l4']);
assert.deepEqual(logIdsToMarkWhilePaused(unproc, { action: 'none', waitingSinceIso: null }), ['l4', 'l5', 'l6']);

// 8. "Keep this chat" marker and sensitive escalations.
assert.equal(isAgentKeepsReason(formatAgentKeepsReason('Joan')), true);
assert.equal(isAgentKeepsReason('Human agent replied'), false);
assert.equal(isAgentKeepsReason(null), false);
assert.equal(isSensitiveEscalationReason('Customer says the rice cooker arrived broken'), true);
assert.equal(isSensitiveEscalationReason('Customer wants a refund'), true);
assert.equal(isSensitiveEscalationReason('Payment completed transfer — route to payment verification'), true);
assert.equal(isSensitiveEscalationReason('Customer wants to cancel the order'), true);
assert.equal(isSensitiveEscalationReason('Exact height of the 50L kaldero is not in the catalog'), false);
assert.equal(isSensitiveEscalationReason('Customer asked about installment payment terms'), false);

// Post-Copilot-card auto-resume rules
assert.equal(isBotEscalationPauseReason('Bot escalated to sales: Payment proof'), true);
assert.equal(isBotEscalationPauseReason('Human agent replied at ...'), false);
assert.equal(
  shouldAutoResumeAfterSensitiveCard({
    botPaused: false,
    pausedReason: 'Bot escalated to sales: Payment proof',
    pausedUntil: at(720),
    hasOtherSensitiveCard: false,
    hasOpenEscalationCard: false,
    nowMs: base,
  }),
  true
);
assert.equal(
  shouldAutoResumeAfterSensitiveCard({
    botPaused: true,
    pausedReason: 'Bot escalated to sales: Payment proof',
    pausedUntil: at(720),
    hasOtherSensitiveCard: false,
    hasOpenEscalationCard: false,
    nowMs: base,
  }),
  false
);
assert.equal(
  shouldAutoResumeAfterSensitiveCard({
    botPaused: false,
    pausedReason: formatAgentKeepsReason('Czary'),
    pausedUntil: at(720),
    hasOtherSensitiveCard: false,
    hasOpenEscalationCard: false,
    nowMs: base,
  }),
  false
);
assert.equal(
  shouldAutoResumeAfterSensitiveCard({
    botPaused: false,
    pausedReason: 'Bot escalated to sales: Payment proof',
    pausedUntil: at(720),
    hasOtherSensitiveCard: true,
    hasOpenEscalationCard: false,
    nowMs: base,
  }),
  false
);
assert.equal(
  shouldAutoResumeAfterSensitiveCard({
    botPaused: false,
    pausedReason: 'Bot escalated to sales: Payment proof',
    pausedUntil: at(720),
    hasOtherSensitiveCard: false,
    hasOpenEscalationCard: true,
    nowMs: base,
  }),
  false
);

// Option A: untouched payment_proof stops muting bot once a human replied after card.created_at
const payCard = { id: 'p1', action_type: 'payment_proof', ai_reasoning: 'GCash', created_at: at(10) };
assert.equal(isSensitiveCardBlockingBot(payCard, { latestHumanReplyAt: null }), true);
assert.equal(isSensitiveCardBlockingBot(payCard, { latestHumanReplyAt: at(5) }), true);
assert.equal(isSensitiveCardBlockingBot(payCard, { latestHumanReplyAt: at(10) }), true);
assert.equal(isSensitiveCardBlockingBot(payCard, { latestHumanReplyAt: at(11) }), false);
assert.equal(
  isSensitiveCardBlockingBot({ id: 'c1', action_type: 'order_cancel', ai_reasoning: null, created_at: at(10) }, { latestHumanReplyAt: at(20) }),
  true
);
assert.equal(
  isSensitiveCardBlockingBot({ id: 'd1', action_type: 'damage_or_complaint', ai_reasoning: null, created_at: at(10) }, { latestHumanReplyAt: at(20) }),
  true
);
assert.equal(
  isSensitiveCardBlockingBot({ id: 'e1', action_type: 'chatbot_escalation', ai_reasoning: 'Customer wants a refund', created_at: at(10) }, { latestHumanReplyAt: at(20) }),
  true
);
assert.equal(
  isSensitiveCardBlockingBot({ id: 'e2', action_type: 'chatbot_escalation', ai_reasoning: 'Unknown spec; Answer checker: GCash note', created_at: at(10) }, { latestHumanReplyAt: at(20) }),
  false
);
assert.equal(isSensitiveCardBlockingBot(payCard, { excludeId: 'p1', latestHumanReplyAt: null }), false);

// 9. Meta AI replies after "Your AI agent will respond." stay meta_ai (no false 12h human pause).
const metaAiOnlyLogs = [
  { id: 'm1', sender_type: 'customer', message_text: 'Magkano po?', created_at: at(0) },
  { id: 'm2', sender_type: 'agent', message_text: 'Your AI agent will respond.', created_at: at(1) },
  { id: 'm3', sender_type: 'agent', message_text: 'Hello po! ₱1,640 po ang 25kg.', created_at: at(2) },
];
const clsMetaAiOnly = classifyMetaThread(metaAiOnlyLogs);
assert.equal(clsMetaAiOnly.state, 'meta_ai');
assert.equal(clsMetaAiOnly.latestHumanReplyAt, null);
assert.equal(computeActiveHumanPause({ cls: clsMetaAiOnly, humanPauseHours: 12, nowMs: base + 10 * 60_000 }).active, false);
assert.equal(clsMetaAiOnly.cleanTranscript[1]?.sender, 'bot');

// 9b. Second customer turn + unlabeled Meta AI reply within 24h stays meta_ai with no human pause.
const metaAiMultiTurn = classifyMetaThread([
  ...metaAiOnlyLogs,
  { id: 'm4', sender_type: 'customer', message_text: 'May 15kg po?', created_at: at(120) },
  { id: 'm5', sender_type: 'agent', message_text: 'Opo, ₱1,350 ang 15kg.', created_at: at(121) },
]);
assert.equal(metaAiMultiTurn.state, 'meta_ai');
assert.equal(metaAiMultiTurn.latestHumanReplyAt, null);
assert.equal(computeActiveHumanPause({ cls: metaAiMultiTurn, humanPauseHours: 12, nowMs: base + 130 * 60_000 }).active, false);

// 9c. Takeover or transfer followed by unlabeled agent reply flips to human_taken_over and activates pause.
for (const marker of [
  'You took over this chat from your AI agent.',
  'Your AI agent transferred this chat to you.',
]) {
  const clsTaken = classifyMetaThread([
    ...metaAiOnlyLogs,
    { id: 'm4', sender_type: 'customer', message_text: marker, created_at: at(5) },
    { id: 'm5', sender_type: 'agent', message_text: 'Hello maam, available po.', created_at: at(6) },
  ]);
  assert.equal(clsTaken.state, 'human_taken_over');
  assert.equal(clsTaken.latestHumanReplyAt, at(6));
  assert.equal(computeActiveHumanPause({ cls: clsTaken, humanPauseHours: 12, nowMs: base + 10 * 60_000 }).active, true);
}

// 9d. CRM Live Chat staff reply (sent_by_staff) during meta_ai flips to human_taken_over and activates pause.
const clsStaffInMetaAi = classifyMetaThread([
  ...metaAiOnlyLogs,
  { id: 'm4', sender_type: 'agent', message_text: 'Confirm ko lang po maam', created_at: at(10), metadata: { sent_by_staff: 'Czarina' } },
]);
assert.equal(clsStaffInMetaAi.state, 'human_taken_over');
assert.equal(clsStaffInMetaAi.latestHumanReplyAt, at(10));
assert.equal(computeActiveHumanPause({ cls: clsStaffInMetaAi, humanPauseHours: 12, nowMs: base + 20 * 60_000 }).active, true);

// 9e. Our own bot replying (sent_by_bot) transitions meta_ai -> idle so a later unlabeled human reply pauses.
const clsOurBotThenHuman = classifyMetaThread([
  ...metaAiOnlyLogs,
  { id: 'm4', sender_type: 'customer', message_text: 'COD po ba?', created_at: at(15) },
  { id: 'm5', sender_type: 'agent', message_text: 'Opo, pwede COD!', created_at: at(16), metadata: { sent_by_bot: true } },
  { id: 'm6', sender_type: 'agent', message_text: 'Paki-send address maam', created_at: at(20) },
]);
assert.equal(clsOurBotThenHuman.state, 'human_taken_over');
assert.equal(clsOurBotThenHuman.latestHumanReplyAt, at(20));
assert.equal(computeActiveHumanPause({ cls: clsOurBotThenHuman, humanPauseHours: 12, nowMs: base + 30 * 60_000 }).active, true);

// 9f. Unlabeled agent reply >24h after last Meta AI activity is treated as a real human reply.
const clsStaleMetaAi = classifyMetaThread([
  ...metaAiOnlyLogs,
  { id: 'm4', sender_type: 'customer', message_text: 'Available pa?', created_at: at(25 * 60) },
  { id: 'm5', sender_type: 'agent', message_text: 'Yes po available', created_at: at(25 * 60 + 2) },
]);
assert.equal(clsStaleMetaAi.state, 'human_taken_over');
assert.equal(clsStaleMetaAi.latestHumanReplyAt, at(25 * 60 + 2));
assert.equal(computeActiveHumanPause({ cls: clsStaleMetaAi, humanPauseHours: 12, nowMs: base + (25 * 60 + 10) * 60_000 }).active, true);

// 10. Automated Page welcome greetings never register as human replies or pause the bot.
const welcomeGreetings = [
  'Hi, \n\nMagandang Buhay!\n\nSalamat po sa pagmessage. Dito po sa Negosyanteng Pinoy, kami po ay nag-ooffer ng ibat-ibang products.',
  'Hi Maria, Magandang Buhay! Salamat po sa pag-message.',
  'Hi! Mabuhay! Thank you for your interest in our products!',
  'Hi Sky, Mabuhay! Thank you for your interest in our 2-in-1 Stainless Steamer & Casserole!',
  'Hi Sky! \n\nMabuhay! Thank you for your interest in our 2-in-1 Stainless Steamer & Casserole!',
];
for (const greeting of welcomeGreetings) {
  assert.equal(isMetaSystemOrNoise(greeting), true);
  const clsGreeting = classifyMetaThread([
    { id: 'g1', sender_type: 'customer', message_text: 'Magkano po?', created_at: at(0) },
    { id: 'g2', sender_type: 'agent', message_text: greeting, created_at: at(1) },
  ]);
  assert.equal(clsGreeting.state, 'idle');
  assert.equal(clsGreeting.latestHumanReplyAt, null);
  assert.equal(computeActiveHumanPause({ cls: clsGreeting, humanPauseHours: 12, nowMs: base + 5 * 60_000 }).active, false);
}
assert.equal(isMetaSystemOrNoise('Hi! Magandang buhay po maam, ₱1,640 po ang 25kg'), false);

// 11. Shared explicit-pause & expired-cooldown take-back helpers.
assert.equal(isAutoHumanReplyPauseReason('Human agent replied'), true);
assert.equal(isAutoHumanReplyPauseReason('Agent keeps chat: Joan'), false);
assert.equal(
  isExplicitSessionPause({ botPaused: false, pausedUntil: at(60), pausedReason: 'Human agent replied', nowMs: base }),
  false
);
assert.equal(
  isExplicitSessionPause({ botPaused: false, pausedUntil: at(60), pausedReason: 'Bot escalated to sales: refund', nowMs: base }),
  true
);
assert.equal(
  isExplicitSessionPause({ botPaused: true, pausedUntil: null, pausedReason: null, nowMs: base }),
  true
);
assert.equal(
  isCooldownTakeBackDue({
    clsState: 'human_taken_over',
    humanPauseActive: false,
    lastHumanAtIso: at(10),
    firstWaitingCustomerAtIso: at(20),
    manualResumeReason: 'Human agent replied',
    explicitPaused: false,
    botMayOwnChat: true,
  }),
  true
);
assert.equal(
  isCooldownTakeBackDue({
    clsState: 'human_taken_over',
    humanPauseActive: false,
    lastHumanAtIso: at(10),
    firstWaitingCustomerAtIso: at(20),
    manualResumeReason: formatHandBackReason('fallback', at(50)),
    explicitPaused: false,
    botMayOwnChat: true,
  }),
  false,
  'already taken back after last human reply'
);
assert.equal(
  isCooldownTakeBackDue({
    clsState: 'human_taken_over',
    humanPauseActive: false,
    lastHumanAtIso: at(10),
    firstWaitingCustomerAtIso: at(20),
    manualResumeReason: 'Bot escalated to sales: refund',
    explicitPaused: true,
    botMayOwnChat: true,
  }),
  false,
  'explicit pause blocks take-back'
);

console.log('CHATBOT_HANDBACK_TESTS_PASSED');
