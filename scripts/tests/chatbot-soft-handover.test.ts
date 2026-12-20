/**
 * Chatbot soft handover unit tests (zero DB, zero network, zero LLM calls).
 * Run: npx tsx scripts/tests/chatbot-soft-handover.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatbotSettings, PendingHandoff } from '@/types';
import {
  SENSITIVE_CARD_TYPES,
  applyAgentHandBackChoice,
  classifyEscalationKind,
  decideEscalationPath,
  isSensitiveCardType,
  isSensitiveEscalationReason,
} from '@/lib/services/chatbot/chatbot-handback';
import {
  canReassureNudge,
  extractPendingQuestionLabels,
  formatPendingBlockForPrompt,
  isNudgeAboutPending,
  markPendingReassured,
  parsePendingHandoff,
  prunePendingHandoff,
  shouldClearPendingHandoff,
  shouldMentionPendingOnOtherAnswer,
  upsertPendingHandoff,
} from '@/lib/services/chatbot/chatbot-pending-handoff';
import {
  assuranceLineForCopilotAction,
  buildPendingReassuranceLine,
  buildPendingReminderLine,
  buildSoftEscalationAssuranceLine,
  pickHardEscalationMessage,
  pickSoftEscalationMessage,
} from '@/lib/services/chatbot/chatbot-assurance-lines';
import {
  DEFAULT_ESCALATION_HANDOFF_MESSAGE,
  dispatchEscalationHandoff,
} from '@/lib/services/chatbot/chatbot-escalation-handoff';

function makeSettings(overrides: Partial<ChatbotSettings> = {}): ChatbotSettings {
  return {
    id: 1,
    autoSendEnabled: true,
    shadowScanEnabled: true,
    onlyAfterMetaTransfer: false,
    quietWindowSeconds: 30,
    humanPauseHours: 12,
    maxDailyAiCalls: 300,
    lastAutoScanAt: null,
    preorderLeadTimeNote: 'Available po!',
    storePolicyPrompt: '',
    personaName: 'Negosyanteng Pinoy',
    defaultHonorific: "Ma'am/Sir",
    personaVoicePrompt: '',
    probingStyle: 'smart_hybrid',
    maxQuestionsPerTurn: 2,
    probingPlaybooks: [],
    exampleDialogues: [],
    escalationHandoffSendEnabled: true,
    escalationHandoffMessage: DEFAULT_ESCALATION_HANDOFF_MESSAGE,
    escalationTelegramEnabled: false,
    escalateDraftOnlyTopics: true,
    commentAiEnabled: false,
    commentAutoReplyPublic: false,
    commentAutoSendPm: false,
    commentMinConfidence: 0.8,
    followupAutoSendEnabled: false,
    followupStage3Enabled: true,
    followupIncludeProductPhoto: true,
    shopLinksEnabled: true,
    shopAutoCreateSukiCod: false,
    shopBaseUrl: null,
    answerCheckerMode: 'shadow',
    answerCheckerDailyCap: 300,
    updatedAt: new Date().toISOString(),
    updatedByName: null,
    ...overrides,
  };
}

function makeFakeSupabase() {
  const sessions: Array<Record<string, unknown>> = [];
  const cards: Array<Record<string, unknown>> = [];
  const logs: Array<Record<string, unknown>> = [];
  const watchRows: Array<Record<string, unknown>> = [];
  const replyUpdates: Array<{ id: string; patch: Record<string, unknown> }> = [];

  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const gteFilters: Record<string, string> = {};
      const matchRows = () => {
        if (table === 'chatbot_sessions') return sessions;
        if (table === 'messenger_ai_actions') {
          return cards.filter((c) => {
            if (filters.psid && c.psid !== filters.psid) return false;
            if (filters.action_type && c.action_type !== filters.action_type) return false;
            if (filters.status && c.status !== filters.status) return false;
            if (gteFilters.created_at && String(c.created_at) < gteFilters.created_at) return false;
            return true;
          });
        }
        return [];
      };
      const chain: Record<string, unknown> = {
        select() { return chain; },
        eq(col: string, val: unknown) { filters[col] = val; return chain; },
        gte(col: string, val: string) { gteFilters[col] = val; return chain; },
        gt() { return chain; },
        order() { return chain; },
        limit(n: number) {
          const rows = matchRows().slice(0, n);
          const p = Promise.resolve({ data: rows, error: null }) as Promise<{ data: unknown[]; error: null }> & {
            maybeSingle: () => Promise<{ data: unknown; error: null }>;
          };
          p.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null });
          return p;
        },
        maybeSingle() { return Promise.resolve({ data: matchRows()[0] ?? null, error: null }); },
        upsert(row: Record<string, unknown>) {
          if (table === 'chatbot_sessions') sessions.push(row);
          if (table === 'chat_handover_watch') watchRows.push(row);
          return Promise.resolve({ error: null });
        },
        update(patch: Record<string, unknown>) {
          return {
            eq(col: string, val: unknown) {
              if (table === 'chatbot_replies' && col === 'id') replyUpdates.push({ id: String(val), patch });
              if (table === 'messenger_ai_actions' && col === 'id') {
                const idx = cards.findIndex((c) => c.id === val);
                if (idx >= 0) cards[idx] = { ...cards[idx], ...patch };
              }
              return chain;
            },
          };
        },
        insert(row: Record<string, unknown>) {
          const created = { id: `${table}-${cards.length + logs.length + 1}`, created_at: new Date().toISOString(), ...row };
          if (table === 'messenger_ai_actions') cards.push(created);
          if (table === 'conversation_logs') logs.push(created);
          return {
            select() { return { single() { return Promise.resolve({ data: created, error: null }); } }; },
            then(resolve: (v: { error: null }) => void) { resolve({ error: null }); },
          };
        },
      };
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, sessions, cards, logs, watchRows, replyUpdates };
}

async function run() {
  // 1. Hard vs Soft classification (deterministic, single sensitive list)
  assert.deepEqual([...SENSITIVE_CARD_TYPES], ['damage_or_complaint', 'order_cancel', 'payment_proof']);
  assert.equal(isSensitiveCardType('damage_or_complaint'), true);
  assert.equal(isSensitiveCardType('order_cancel'), true);
  assert.equal(isSensitiveCardType('payment_proof'), true);
  assert.equal(isSensitiveCardType('order_create'), false);

  assert.equal(classifyEscalationKind({ escalationReason: 'Basag yung takip pagdating' }), 'hard');
  assert.equal(classifyEscalationKind({ escalationReason: 'Customer wants a refund' }), 'hard');
  assert.equal(classifyEscalationKind({ escalationReason: 'Payment dispute on GCash' }), 'hard');
  assert.equal(classifyEscalationKind({ escalationReason: 'Customer angry at delay' }), 'hard');
  assert.equal(classifyEscalationKind({ transferReason: 'community_standards' }), 'hard');
  // "Payment completed" is the chat's last transfer, so it stays on later messages: hard only for the photo
  assert.equal(classifyEscalationKind({ transferReason: 'payment_completed', hasImage: true }), 'hard');
  assert.equal(
    classifyEscalationKind({ transferReason: 'payment_completed', customerText: 'Magkano po yung 30kg rice barrel?' }),
    'soft'
  );
  // A trust question before buying is not an accusation
  assert.equal(classifyEscalationKind({ customerText: 'Legit po ba kayo? baka scam' }), 'soft');
  assert.equal(classifyEscalationKind({ escalationReason: 'Customer asks if the store is legit or a scam' }), 'soft');
  assert.equal(classifyEscalationKind({ customerText: 'Na-scam ako sa inyo, walang dumating' }), 'hard');
  assert.equal(classifyEscalationKind({ customerText: 'Scammer kayo!' }), 'hard');
  assert.equal(classifyEscalationKind({ escalationReason: 'Customer says they were scammed' }), 'hard');
  assert.equal(classifyEscalationKind({ stagedActionType: 'damage_or_complaint' }), 'hard');
  assert.equal(classifyEscalationKind({ stagedActionType: 'order_cancel' }), 'hard');
  assert.equal(classifyEscalationKind({ stagedActionType: 'payment_proof' }), 'hard');
  assert.equal(classifyEscalationKind({ customerText: 'Pa-cancel ko na lang po order ko' }), 'hard');

  assert.equal(classifyEscalationKind({ escalationReason: 'Exact height of 50L kaldero not in catalog' }), 'soft');
  assert.equal(classifyEscalationKind({ escalationReason: 'Customer asked about installment payment terms' }), 'soft');
  assert.equal(isSensitiveEscalationReason('Customer asked about installment payment terms'), false);
  assert.equal(classifyEscalationKind({ escalationReason: 'Unverified product photo' }), 'soft');
  assert.equal(classifyEscalationKind({ stagedActionType: 'order_create' }), 'soft');
  assert.equal(classifyEscalationKind({ stagedActionType: 'order_edit_items' }), 'soft');
  assert.equal(classifyEscalationKind({ stagedActionType: 'order_hold_or_reschedule' }), 'soft');
  assert.equal(classifyEscalationKind({ customerText: 'May warranty ba kung basag pagdating?' }), 'soft');

  // 2. Pending set / extend / clear (agent reply after passedAt, hand-back, 24h TTL)
  const baseMs = Date.parse('2026-12-18T02:00:00.000Z'); // 10:00 AM PHT
  const t0 = new Date(baseMs).toISOString();
  const t1 = new Date(baseMs + 30 * 60_000).toISOString();

  const labels = extractPendingQuestionLabels({
    customerQuestions: ['Magkano po 25kg rice barrel?', 'Ano po exact sukat ng kapal ng steel?'],
    escalationReason: 'Exact thickness/kapal not in product specs',
  });
  assert.deepEqual(labels, ['Ano po exact sukat ng kapal ng steel']);

  const firstSet = upsertPendingHandoff(null, {
    questions: labels,
    reason: 'Exact thickness not in specs',
    cardId: 'card-1',
    nowIso: t0,
    holdingSent: true,
  });
  assert.equal(firstSet.addedNewItem, true);
  assert.equal(firstSet.pending.items.length, 1);
  assert.equal(firstSet.pending.holdingSentAt, t0);
  assert.equal(firstSet.pending.cardId, 'card-1');

  const reassuredOnce = markPendingReassured(firstSet.pending, t1);
  assert.equal(canReassureNudge(reassuredOnce), false);

  // Extending with a 2nd unknown keeps holdingSentAt & cardId, adds item, resets reassuredAt
  const extended = upsertPendingHandoff(reassuredOnce, {
    questions: ['Pwede ba wholesale 20 pcs?'],
    reason: 'Wholesale pricing needs sales',
    cardId: 'card-2',
    nowIso: t1,
    holdingSent: true,
  });
  assert.equal(extended.addedNewItem, true);
  assert.equal(extended.pending.items.length, 2);
  assert.equal(extended.pending.holdingSentAt, t0);
  assert.equal(extended.pending.cardId, 'card-1');
  assert.equal(extended.pending.reassuredAt, null);

  // Duplicate question is not added twice
  const deduped = upsertPendingHandoff(extended.pending, {
    questions: ['Pwede ba wholesale 20 pcs?'],
    reason: 'Wholesale',
    nowIso: t1,
  });
  assert.equal(deduped.addedNewItem, false);
  assert.equal(deduped.pending.items.length, 2);

  // Agent reply BEFORE passedAt does NOT clear; agent reply AFTER passedAt DOES clear
  assert.ok(prunePendingHandoff(firstSet.pending, { latestAgentReplyAt: new Date(baseMs - 60_000).toISOString(), nowMs: baseMs + 60_000 }));
  assert.equal(prunePendingHandoff(firstSet.pending, { latestAgentReplyAt: t1, nowMs: baseMs + 40 * 60_000 }), null);
  assert.equal(shouldClearPendingHandoff(firstSet.pending, { latestAgentReplyAt: t1, nowMs: baseMs + 40 * 60_000 }), true);

  // 12h expiry clears pending; asking the same question again after 12h starts a fresh handoff
  assert.ok(prunePendingHandoff(firstSet.pending, { nowMs: baseMs + 11 * 3_600_000 + 59 * 60_000 }));
  assert.equal(prunePendingHandoff(firstSet.pending, { nowMs: baseMs + 12 * 3_600_000 }), null);
  const reAskedAfter12h = upsertPendingHandoff(
    prunePendingHandoff(firstSet.pending, { nowMs: baseMs + 12 * 3_600_000 }),
    {
      questions: labels,
      reason: 'Exact thickness not in specs',
      cardId: 'card-new',
      nowIso: new Date(baseMs + 12 * 3_600_000).toISOString(),
      holdingSent: true,
    }
  );
  assert.equal(reAskedAfter12h.addedNewItem, true);
  assert.equal(reAskedAfter12h.pending.cardId, 'card-new');
  assert.equal(reAskedAfter12h.pending.items.length, 1);

  // parsePendingHandoff validates shape
  assert.equal(parsePendingHandoff(null), null);
  assert.equal(parsePendingHandoff({ items: [] }), null);
  assert.equal(parsePendingHandoff(firstSet.pending)?.items.length, 1);

  // Prompt block formats Philippine time
  const promptBlock = formatPendingBlockForPrompt(firstSet.pending, baseMs + 15 * 60_000);
  assert.ok(promptBlock && promptBlock.includes('10:00 AM PHT') && promptBlock.includes('15m ago'));

  // applyAgentHandBackChoice clears pending_handoff_json
  const handbackSb = makeFakeSupabase();
  await applyAgentHandBackChoice(handbackSb.client, {
    psid: 'psid-hb',
    choice: 'handed_back_to_bot',
    caller: { id: 'sa-1', name: 'Joan' },
    humanPauseHours: 12,
  });
  assert.equal(handbackSb.sessions[0]?.pending_handoff_json, null);

  // 3. Soft escalation message rules & no-pause dispatch
  const settings = makeSettings();
  // auto_send + confident -> sends draft + adds hand-off line if missing
  const autoSoft = pickSoftEscalationMessage({
    settings,
    ruleMode: 'auto_send',
    ruleMinConfidence: 0.8,
    confidence: 0.9,
    draftReply: 'Ang 25kg rice barrel po ay ₱1,640.',
    photoGuarded: false,
    existingPending: null,
    itemLabel: 'kapal ng steel',
  });
  assert.equal(autoSoft.sentDraft, true);
  assert.equal(autoSoft.usedHoldingMessage, false);
  assert.ok(autoSoft.text.includes('₱1,640'));
  assert.ok(autoSoft.text.includes('Naipasa ko na po sa aming sales team'));

  // draft_only first unknown -> fixed holding message
  const draftFirst = pickSoftEscalationMessage({
    settings,
    ruleMode: 'draft_only',
    ruleMinConfidence: 0.8,
    confidence: 0.9,
    draftReply: 'Ang 25kg po ay ₱1,640.',
    photoGuarded: false,
    existingPending: null,
    itemLabel: 'kapal ng steel',
  });
  assert.equal(draftFirst.sentDraft, false);
  assert.equal(draftFirst.usedHoldingMessage, true);
  assert.equal(draftFirst.text, DEFAULT_ESCALATION_HANDOFF_MESSAGE);

  // 2nd unknown while holding already sent -> short line, NOT full holding message
  const draftSecond = pickSoftEscalationMessage({
    settings,
    ruleMode: 'draft_only',
    ruleMinConfidence: 0.8,
    confidence: 0.9,
    draftReply: 'Draft',
    photoGuarded: false,
    existingPending: firstSet.pending,
    itemLabel: 'wholesale',
  });
  assert.equal(draftSecond.usedHoldingMessage, false);
  assert.equal(draftSecond.text, 'Ipapasa ko rin po ito sa aming sales team para masagot kayo.');
  assert.notEqual(draftSecond.text, DEFAULT_ESCALATION_HANDOFF_MESSAGE);

  // Soft dispatch does NOT pause session and extends existing escalation card
  const softSb = makeFakeSupabase();
  let sentText = '';
  const softMeta = await dispatchEscalationHandoff(softSb.client, {
    settings,
    psid: 'psid-soft',
    customerId: null,
    customerName: 'Maria',
    replyId: 'rep-soft-1',
    topic: 'product_inquiry',
    confidence: 0.9,
    escalationReason: 'Exact thickness not in specs',
    draftReply: 'Ang 25kg po ay ₱1,640.',
    photoGuarded: false,
    chatExcerpt: 'Magkano 25kg at gaano kakapal?',
    attachmentUrl: null,
    sourceLogIds: ['l1'],
    lastCustomerMsgAt: t0,
    copilotAlreadyStaged: false,
    escalationKind: 'soft',
    overrideMessage: autoSoft.text,
    assuranceLines: autoSoft.assuranceLines,
    sentDraft: true,
    pendingItemsCount: 1,
    sendReplyFn: async (_c, p) => {
      sentText = p.text;
      return { ok: true, channel: 'pancake', messageId: 'm-soft-1' };
    },
  });
  assert.equal(softMeta.pausedUntil, null);
  assert.equal(softMeta.escalationKind, 'soft');
  assert.equal(softSb.sessions.length, 0);
  assert.ok(sentText.includes('₱1,640'));
  assert.equal(softSb.cards.length, 1);

  // Second soft escalation extends existing card's excerpt & reasoning
  await dispatchEscalationHandoff(softSb.client, {
    settings,
    psid: 'psid-soft',
    customerId: null,
    customerName: 'Maria',
    replyId: 'rep-soft-2',
    topic: 'product_inquiry',
    confidence: 0.9,
    escalationReason: 'Wholesale 20 pcs pricing',
    draftReply: 'Draft 2',
    photoGuarded: false,
    chatExcerpt: 'Pwede ba wholesale 20 pcs?',
    attachmentUrl: null,
    sourceLogIds: ['l2'],
    lastCustomerMsgAt: t1,
    copilotAlreadyStaged: false,
    escalationKind: 'soft',
    overrideMessage: draftSecond.text,
    sendReplyFn: async () => ({ ok: true, channel: 'pancake', messageId: 'm-soft-2' }),
  });
  assert.equal(softSb.cards.length, 1);
  assert.ok(String(softSb.cards[0].chat_excerpt).includes('Pwede ba wholesale 20 pcs?'));
  assert.ok(String(softSb.cards[0].ai_reasoning).includes('Wholesale 20 pcs pricing'));

  // 4. While pending: nudge -> one reassurance then silence; other answer reminder (~2h throttle)
  assert.equal(isNudgeAboutPending({ aboutPending: true, latestCustomerText: 'update po?', pending: firstSet.pending }), true);
  assert.equal(isNudgeAboutPending({ aboutPending: false, latestCustomerText: 'nandyan na ba si sales?', pending: firstSet.pending }), true);
  assert.equal(isNudgeAboutPending({ aboutPending: false, latestCustomerText: 'Magkano po yung 34cm wok?', pending: firstSet.pending }), false);

  assert.equal(canReassureNudge(firstSet.pending), true);
  const nudgeLine = buildPendingReassuranceLine(firstSet.pending);
  assert.ok(nudgeLine.includes('Hinihintay pa po namin'));
  assert.equal(canReassureNudge(reassuredOnce), false);

  assert.equal(shouldMentionPendingOnOtherAnswer(firstSet.pending, baseMs + 10 * 60_000), true);
  assert.equal(shouldMentionPendingOnOtherAnswer(reassuredOnce, baseMs + 45 * 60_000), false);
  assert.equal(shouldMentionPendingOnOtherAnswer(reassuredOnce, baseMs + 155 * 60_000), true);
  const reminderLine = buildPendingReminderLine(firstSet.pending);
  assert.ok(reminderLine.includes('hinihintay pa namin sa sales team'));

  // 5. Assurance lines per Copilot staged action + forbidden wording check
  const payLine = assuranceLineForCopilotAction('payment_proof');
  const orderLine = assuranceLineForCopilotAction('order_create');
  const editLine = assuranceLineForCopilotAction('order_edit_items');
  const holdLine = assuranceLineForCopilotAction('order_hold_or_reschedule');
  const cancelLine = assuranceLineForCopilotAction('order_cancel');
  const damageLine = assuranceLineForCopilotAction('damage_or_complaint');

  assert.equal(payLine, 'Natanggap ko po ang screenshot. Iche-check po ito ng team bago ma-confirm.');
  assert.equal(orderLine, 'Naipasa ko na po sa team ang order ninyo; sila po ang magko-confirm.');
  assert.equal(editLine, 'Naipasa ko na po sa team ang order ninyo; sila po ang magko-confirm.');
  assert.equal(holdLine, 'Naipasa ko na po sa team ang request ninyo sa delivery date.');
  assert.equal(cancelLine, null);
  assert.equal(damageLine, null);

  const hardPay = pickHardEscalationMessage({
    settings,
    draftReply: 'Draft',
    photoGuarded: false,
    stagedActionType: 'payment_proof',
  });
  assert.equal(hardPay.text, payLine);

  const softHandOffLine = buildSoftEscalationAssuranceLine('kapal ng steel');
  const allCustomerLines = [
    payLine!,
    orderLine!,
    holdLine!,
    softHandOffLine,
    nudgeLine,
    reminderLine,
    autoSoft.text,
    draftSecond.text,
  ];
  const FORBIDDEN_RE = /\b(done|confirmed|processed|cancelled|payment received|copilot|inventory|crm|ai agent|chatbot)\b/i;
  for (const line of allCustomerLines) {
    assert.equal(FORBIDDEN_RE.test(line), false, `Forbidden wording found in: ${line}`);
  }

  // 6. Review fixes (2026-12-18)
  // 6a. Draft-only topic in Shadow Mode is a normal draft; with Auto-Send ON it hands off.
  const pathBase = {
    shouldEscalate: false,
    aiFailed: false,
    confidence: 0.9,
    ruleMode: 'draft_only' as const,
    ruleMinConfidence: 0.85,
    escalateDraftOnlyTopics: true,
    sensitiveStaged: false,
    escalationKind: 'soft' as const,
  };
  assert.deepEqual(decideEscalationPath({ ...pathBase, autoSendEnabled: false }), {
    needsEscalation: false,
    cannotAnswer: false,
    draftOnlyOnly: false,
  });
  assert.deepEqual(decideEscalationPath({ ...pathBase, autoSendEnabled: true }), {
    needsEscalation: true,
    cannotAnswer: false,
    draftOnlyOnly: true,
  });
  // Can't answer still hands off in Shadow Mode (that question really is pending)
  assert.equal(decideEscalationPath({ ...pathBase, autoSendEnabled: false, shouldEscalate: true }).needsEscalation, true);
  assert.equal(decideEscalationPath({ ...pathBase, autoSendEnabled: false, confidence: 0.5 }).needsEscalation, true);
  assert.equal(decideEscalationPath({ ...pathBase, autoSendEnabled: false, aiFailed: true }).needsEscalation, true);
  assert.equal(decideEscalationPath({ ...pathBase, autoSendEnabled: true, shouldEscalate: true }).draftOnlyOnly, false);
  // Auto-send topic answering fine: no hand-off
  assert.equal(
    decideEscalationPath({ ...pathBase, ruleMode: 'auto_send', autoSendEnabled: true }).needsEscalation,
    false
  );

  // 6b. Draft-only after the holding reply: stay quiet (no "Ipapasa ko rin po ito" on every message)
  const draftOnlyQuiet = pickSoftEscalationMessage({
    settings,
    ruleMode: 'draft_only',
    ruleMinConfidence: 0.8,
    confidence: 0.9,
    draftReply: 'Salamat din po!',
    photoGuarded: false,
    existingPending: firstSet.pending,
    itemLabel: 'salamat po',
    draftOnlyOnly: true,
  });
  assert.equal(draftOnlyQuiet.silent, true);
  assert.equal(draftOnlyQuiet.text, '');
  const draftOnlyWithCopilot = pickSoftEscalationMessage({
    settings,
    ruleMode: 'draft_only',
    ruleMinConfidence: 0.8,
    confidence: 0.9,
    draftReply: 'Sige po',
    photoGuarded: false,
    existingPending: firstSet.pending,
    itemLabel: 'order',
    stagedActionType: 'order_create',
    draftOnlyOnly: true,
  });
  assert.equal(draftOnlyWithCopilot.silent, false);
  assert.equal(draftOnlyWithCopilot.text, orderLine);
  // First draft-only message still gets the holding reply
  const draftOnlyFirst = pickSoftEscalationMessage({
    settings,
    ruleMode: 'draft_only',
    ruleMinConfidence: 0.8,
    confidence: 0.9,
    draftReply: 'Ang 25kg po ay ₱1,640.',
    photoGuarded: false,
    existingPending: null,
    itemLabel: 'presyo',
    draftOnlyOnly: true,
  });
  assert.equal(draftOnlyFirst.usedHoldingMessage, true);
  assert.equal(draftOnlyFirst.silent, false);

  // Silent dispatch: nothing sent, no Telegram ping, card still extended
  const quietSb = makeFakeSupabase();
  let quietSends = 0;
  let quietPings = 0;
  const quietMeta = await dispatchEscalationHandoff(quietSb.client, {
    settings: makeSettings({ escalationTelegramEnabled: true }),
    psid: 'psid-quiet',
    customerId: null,
    customerName: 'Maria',
    replyId: 'rep-quiet',
    topic: 'general_greeting',
    confidence: 0.9,
    escalationReason: null,
    draftReply: 'Salamat din po!',
    photoGuarded: false,
    chatExcerpt: 'salamat po',
    attachmentUrl: null,
    sourceLogIds: ['q1'],
    lastCustomerMsgAt: t0,
    copilotAlreadyStaged: false,
    escalationKind: 'soft',
    overrideMessage: draftOnlyQuiet.text,
    skipCustomerMessage: draftOnlyQuiet.silent,
    skipTelegram: true,
    skipHandoverWatch: true,
    sendReplyFn: async () => {
      quietSends++;
      return { ok: true, channel: 'pancake', messageId: 'm-q' };
    },
    sendTelegramFn: async () => {
      quietPings++;
      return { success: true };
    },
  });
  assert.equal(quietSends, 0);
  assert.equal(quietPings, 0);
  assert.equal(quietMeta.holdingReplySent, false);
  assert.equal(quietMeta.pausedUntil, null);
  assert.equal(quietSb.cards.length, 1);

  // 6c. A nudge that also asks something new is not a nudge (even if the model says about_pending)
  const steelPending = upsertPendingHandoff(null, {
    questions: ['gaano po kakapal yung stainless steel niya'],
    reason: 'Thickness not in specs',
    nowIso: t0,
    holdingSent: true,
  }).pending;
  const nudge = (text: string, aboutPending = true) =>
    isNudgeAboutPending({ aboutPending, latestCustomerText: text, pending: steelPending });
  assert.equal(nudge('update po? and magkano po yung 30kg?'), false);
  assert.equal(nudge('hello?? may 30kg po ba kayo'), false);
  assert.equal(nudge('update po magkano yung 30kg'), false);
  assert.equal(nudge('any update?'), true);
  assert.equal(nudge('May update na po ba sa kapal ng steel?'), true);
  assert.equal(nudge('nandyan na po ba yung sagot ni sales?'), true);
  assert.equal(nudge('hello??', false), true);

  // 6d. The staff-facing escalation reason never becomes the customer-facing label
  const reasonOnly = extractPendingQuestionLabels({
    customerQuestions: [],
    escalationReason: 'Customer wants exact wall thickness; spec missing from description',
    customerText: 'Gaano po kakapal yung 50L?',
  });
  assert.deepEqual(reasonOnly, ['Gaano po kakapal yung 50L']);
  const noQuestion = extractPendingQuestionLabels({
    customerQuestions: [],
    escalationReason: 'Customer wants exact wall thickness; spec missing from description',
    customerText: 'Juan Dela Cruz 09171234567 Brgy San Roque, Antipolo City, Rizal. Paki ship na po.',
  });
  assert.deepEqual(noQuestion, ['unang tanong ninyo']);
  const reasonPending = upsertPendingHandoff(null, { questions: noQuestion, reason: 'x', nowIso: t0 }).pending;
  assert.equal(/wall thickness|description/i.test(buildPendingReassuranceLine(reasonPending)), false);
  for (const line of [draftOnlyWithCopilot.text, buildPendingReassuranceLine(reasonPending)]) {
    assert.equal(FORBIDDEN_RE.test(line), false, `Forbidden wording found in: ${line}`);
  }

  // 6e. Price/catalog hold on a multi-line burst prefers the product/price question over "Where are you located?"
  const vickyLabels = extractPendingQuestionLabels({
    customerQuestions: [
      'Where are you located?',
      'Can you check the price of a product?',
      'mag kano ang pinakamalaking kawale maam',
    ],
    escalationReason: 'Answer checker: Draft quotes ₱2,305 not found in matched catalog/FAQs.',
    customerText: 'Where are you located?\nCan you check the price of a product?\nmag kano ang pinakamalaking kawale maam',
  });
  assert.equal(vickyLabels.includes('Where are you located'), false);
  assert.equal(vickyLabels.some((l) => /kawale/i.test(l)), true);

  console.log('CHATBOT_SOFT_HANDOVER_TESTS_PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
