/**
 * Sales Chatbot Escalation Handoff unit tests (zero live network sends, zero DB, zero LLM calls).
 * Run: npx tsx scripts/tests/chatbot-escalation-handoff.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatbotSettings, MessengerAiAction } from '@/types';
import {
  DEFAULT_ESCALATION_HANDOFF_MESSAGE,
  dispatchEscalationHandoff,
  pickEscalationMessage,
  shouldTriggerEscalationHandoff,
} from '@/lib/services/chatbot/chatbot-escalation-handoff';
import { isActionSuperseded } from '@/lib/services/messenger-ai/messenger-action-executor';
import { latestAgentReplyAt, markRepliedEscalationCards } from '@/lib/services/messenger-ai/escalation-card-state';
import { listDueHandoverWatchAlerts, runHandoverWatchScan } from '@/lib/services/chatbot/handover-watch-service';
import { applyUnverifiedPhotoGuard, UNVERIFIED_PHOTO_REPLY } from '@/lib/services/chatbot/chatbot-photo-guard';
import {
  hasHumanInterventionDuringGeneration,
  persistHumanTakeoverPause,
} from '@/lib/services/chatbot/chatbot-auto-dispatch';
import {
  classifyMetaThread,
  computeActiveHumanPause,
  formatManualResumeReason,
} from '@/lib/services/chatbot/meta-thread-state';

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
    answerCheckerMode: 'shadow',
    answerCheckerDailyCap: 300,
    updatedAt: new Date().toISOString(),
    updatedByName: null,
    ...overrides,
  };
}

function makeFakeSupabase(opts: {
  logs?: Array<Record<string, unknown>>;
  existingCards?: Array<Record<string, unknown>>;
  customers?: Array<Record<string, unknown>>;
  openWatchRows?: Array<Record<string, unknown>>;
} = {}) {
  const logs = [...(opts.logs ?? [])];
  const cards = [...(opts.existingCards ?? [])];
  const customers = [...(opts.customers ?? [])];
  const watchRows = [...(opts.openWatchRows ?? [])];
  const sessions: Array<Record<string, unknown>> = [];
  const replyUpdates: Array<{ id: string; patch: Record<string, unknown> }> = [];

  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const gtFilters: Record<string, string> = {};
      const gteFilters: Record<string, string> = {};
      const inFilters: Record<string, unknown[]> = {};
      const isNullFilters: string[] = [];

      const matchRows = () => {
        if (table === 'chatbot_sessions') return sessions;
        if (table === 'chatbot_settings') {
          return [{ id: 1, handover_watch_popups_enabled: false }];
        }
        if (table === 'customers') {
          return customers.filter((c) => {
            if (filters.id && c.id !== filters.id) return false;
            if (filters.psid && c.psid !== filters.psid) return false;
            if (inFilters.psid && !inFilters.psid.includes(c.psid)) return false;
            return true;
          });
        }
        if (table === 'conversation_logs') {
          return logs.filter((l) => {
            if (filters.customer_psid && l.customer_psid !== filters.customer_psid) return false;
            if (filters.sender_type && l.sender_type !== filters.sender_type) return false;
            if (filters.message_text && l.message_text !== filters.message_text) return false;
            if (gtFilters.created_at && String(l.created_at) <= gtFilters.created_at) return false;
            if (gteFilters.created_at && String(l.created_at) < gteFilters.created_at) return false;
            return true;
          });
        }
        if (table === 'messenger_ai_actions') {
          return cards.filter((c) => {
            if (filters.psid && c.psid !== filters.psid) return false;
            if (filters.action_type && c.action_type !== filters.action_type) return false;
            if (filters.status && c.status !== filters.status) return false;
            if (gteFilters.created_at && String(c.created_at) < gteFilters.created_at) return false;
            return true;
          });
        }
        if (table === 'chat_handover_watch') {
          return watchRows.filter((w) => {
            if (filters.psid && w.psid !== filters.psid) return false;
            if (filters.transfer_at && w.transfer_at !== filters.transfer_at) return false;
            if (inFilters.status && !inFilters.status.includes(w.status)) return false;
            if (isNullFilters.includes('order_id') && w.order_id != null) return false;
            return true;
          });
        }
        return [];
      };

      const chain: Record<string, unknown> = {
        select() {
          return chain;
        },
        eq(col: string, val: unknown) {
          filters[col] = val;
          return chain;
        },
        neq() {
          return chain;
        },
        ilike() {
          return chain;
        },
        in(col: string, vals: unknown[]) {
          inFilters[col] = vals;
          return chain;
        },
        is(col: string, val: unknown) {
          if (val === null) isNullFilters.push(col);
          return chain;
        },
        gt(col: string, val: string) {
          gtFilters[col] = val;
          return chain;
        },
        gte(col: string, val: string) {
          gteFilters[col] = val;
          return chain;
        },
        order() {
          return chain;
        },
        limit(n: number) {
          const rows = matchRows().slice(0, n);
          const p = Promise.resolve({ data: rows, error: null }) as Promise<{ data: unknown[]; error: null }> & {
            maybeSingle: () => Promise<{ data: unknown; error: null }>;
          };
          p.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null });
          return p;
        },
        maybeSingle() {
          return Promise.resolve({ data: matchRows()[0] ?? null, error: null });
        },
        upsert(row: Record<string, unknown>) {
          if (table === 'chatbot_sessions') sessions.push(row);
          if (table === 'chat_handover_watch') {
            const idx = watchRows.findIndex(
              (w) => w.psid === row.psid && w.transfer_at === row.transfer_at
            );
            if (idx >= 0) watchRows[idx] = { ...watchRows[idx], ...row };
            else watchRows.push({ id: `watch-${watchRows.length + 1}`, ...row });
          }
          return Promise.resolve({ error: null });
        },
        update(patch: Record<string, unknown>) {
          return {
            eq(col: string, val: unknown) {
              if (table === 'chatbot_replies' && col === 'id') {
                replyUpdates.push({ id: String(val), patch });
              }
              return Promise.resolve({ error: null });
            },
          };
        },
        insert(row: Record<string, unknown>) {
          const created = {
            id: `${table}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            created_at: new Date().toISOString(),
            ...row,
          };
          if (table === 'conversation_logs') logs.push(created);
          if (table === 'messenger_ai_actions') cards.push(created);
          return {
            select() {
              return {
                single() {
                  return Promise.resolve({ data: created, error: null });
                },
              };
            },
            then(resolve: (v: { error: null }) => void) {
              resolve({ error: null });
            },
          };
        },
      };
      return chain;
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    logs,
    cards,
    sessions,
    watchRows,
    replyUpdates,
  };
}

async function run() {
  // 1. shouldTriggerEscalationHandoff decision matrix
  assert.equal(
    shouldTriggerEscalationHandoff({
      settings: makeSettings({ autoSendEnabled: false }),
      ruleMode: 'auto_send',
      ruleMinConfidence: 0.85,
      confidence: 0.4,
      shouldEscalate: true,
      sessionPaused: false,
    }),
    false
  );
  assert.equal(
    shouldTriggerEscalationHandoff({
      settings: makeSettings(),
      ruleMode: 'auto_send',
      ruleMinConfidence: 0.85,
      confidence: 0.4,
      shouldEscalate: true,
      sessionPaused: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerEscalationHandoff({
      settings: makeSettings(),
      ruleMode: 'auto_send',
      ruleMinConfidence: 0.85,
      confidence: 0.95,
      shouldEscalate: true,
      sessionPaused: false,
    }),
    true
  );
  assert.equal(
    shouldTriggerEscalationHandoff({
      settings: makeSettings(),
      ruleMode: 'auto_send',
      ruleMinConfidence: 0.85,
      confidence: 0.72,
      shouldEscalate: false,
      sessionPaused: false,
    }),
    true
  );
  assert.equal(
    shouldTriggerEscalationHandoff({
      settings: makeSettings({ escalateDraftOnlyTopics: true }),
      ruleMode: 'draft_only',
      ruleMinConfidence: 0.85,
      confidence: 0.95,
      shouldEscalate: false,
      sessionPaused: false,
    }),
    true
  );
  assert.equal(
    shouldTriggerEscalationHandoff({
      settings: makeSettings({ escalateDraftOnlyTopics: false }),
      ruleMode: 'draft_only',
      ruleMinConfidence: 0.85,
      confidence: 0.95,
      shouldEscalate: false,
      sessionPaused: false,
    }),
    false
  );

  // 2. pickEscalationMessage & applyUnverifiedPhotoGuard draftReplaced
  const s = makeSettings();
  assert.equal(
    pickEscalationMessage({ settings: s, draftReply: 'Unvetted ₱999 guess', photoGuarded: false }),
    DEFAULT_ESCALATION_HANDOFF_MESSAGE
  );
  assert.equal(
    pickEscalationMessage({
      settings: s,
      draftReply: 'Unvetted ₱999 guess',
      photoGuarded: true,
      photoDraftReplaced: false,
    }),
    DEFAULT_ESCALATION_HANDOFF_MESSAGE
  );
  assert.equal(
    pickEscalationMessage({
      settings: s,
      draftReply: 'Photo prompt po!',
      photoGuarded: true,
      photoDraftReplaced: true,
    }),
    'Photo prompt po!'
  );

  const namedPhotoUnverified = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: 'hm po blender',
    matchedProducts: [],
    photoMatchVerified: false,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.85,
    draftReply: 'Blender po ay ₱1,500',
  });
  assert.equal(namedPhotoUnverified.guarded, true);
  assert.equal(namedPhotoUnverified.draftReplaced, false);

  const unnamedPhotoReplaced = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: 'hm po ito?',
    matchedProducts: [],
    photoMatchVerified: false,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.85,
    draftReply: 'Ito po ay ₱1,500',
  });
  assert.equal(unnamedPhotoReplaced.guarded, true);
  assert.equal(unnamedPhotoReplaced.draftReplaced, true);
  assert.equal(unnamedPhotoReplaced.draftReply, UNVERIFIED_PHOTO_REPLY);

  // 3a. dispatchEscalationHandoff aborts if human replied mid-generation
  const recentCustTime = new Date(Date.now() - 60_000).toISOString();
  const humanIntervenedSb = makeFakeSupabase({
    logs: [
      {
        id: 'l-human',
        customer_psid: 'psid-1',
        sender_type: 'agent',
        message_text: 'Ako na po sasagot maam!',
        created_at: new Date().toISOString(),
        metadata: { sent_by_staff: 'Czary' },
      },
    ],
  });
  let sendCalled = false;
  const abortRes = await dispatchEscalationHandoff(humanIntervenedSb.client, {
    settings: s,
    psid: 'psid-1',
    customerId: null,
    customerName: 'Maria',
    replyId: 'rep-1',
    topic: 'product_inquiry',
    confidence: 0.5,
    escalationReason: 'Unknown product',
    draftReply: 'draft',
    photoGuarded: false,
    chatExcerpt: 'May stock ba kayo ng XYZ?',
    attachmentUrl: null,
    sourceLogIds: ['l1'],
    lastCustomerMsgAt: recentCustTime,
    checkHumanSinceAt: new Date(Date.now() - 120_000).toISOString(),
    copilotAlreadyStaged: false,
    sendReplyFn: async () => {
      sendCalled = true;
      return { ok: true, channel: 'pancake', messageId: 'm1' };
    },
  });
  assert.equal(abortRes.abortedReason, 'human_intervened');
  assert.equal(sendCalled, false);
  assert.equal(humanIntervenedSb.cards.length, 0);

  // 3b. dispatchEscalationHandoff full happy path (pause, holding reply, Copilot card, Watch, Telegram off)
  const sb = makeFakeSupabase({
    customers: [{ id: 'cust-1', psid: 'psid-2', assigned_agent_id: 'sa-1', assigned_agent_name: 'Joan' }],
  });
  let sentPayload: Record<string, unknown> | null = null;
  let tgCalled = false;
  const meta = await dispatchEscalationHandoff(sb.client, {
    settings: s,
    psid: 'psid-2',
    customerId: 'cust-1',
    customerName: 'Ana Santos',
    replyId: 'rep-2',
    topic: 'product_inquiry',
    confidence: 0.55,
    escalationReason: 'Item not in catalog',
    draftReply: 'Unsure draft',
    photoGuarded: false,
    chatExcerpt: 'Meron ba kayong induction rice cooker?',
    attachmentUrl: null,
    sourceLogIds: ['log-1'],
    lastCustomerMsgAt: recentCustTime,
    copilotAlreadyStaged: false,
    sendReplyFn: async (_c, p) => {
      sentPayload = p as unknown as Record<string, unknown>;
      return { ok: true, channel: 'pancake', messageId: 'mid-escal-1' };
    },
    sendTelegramFn: async () => {
      tgCalled = true;
      return { success: true };
    },
  });
  assert.equal(meta.channel, 'pancake');
  assert.equal(meta.messageId, 'mid-escal-1');
  assert.equal(meta.holdingReplySent, true);
  assert.ok(meta.copilotActionId);
  assert.equal(meta.handoverWatchRecorded, true);
  assert.equal(meta.telegramSent, false);
  assert.equal(tgCalled, false);
  assert.equal(sentPayload?.text, DEFAULT_ESCALATION_HANDOFF_MESSAGE);
  assert.equal(sb.sessions.length, 1);
  assert.equal(sb.cards.length, 1);
  assert.equal(sb.cards[0].action_type, 'chatbot_escalation');
  assert.deepEqual(sb.cards[0].assignee_ids, ['sa-1']);
  assert.equal(sb.watchRows.length, 1);
  assert.equal(sb.watchRows[0].source, 'crm_chatbot');
  assert.equal(sb.replyUpdates.length, 1);
  assert.equal(sb.replyUpdates[0].patch.status, 'escalated');

  // 3b-skipPause & null customerId preserves session
  const sbSkip = makeFakeSupabase();
  const skipMeta = await dispatchEscalationHandoff(sbSkip.client, {
    settings: s,
    psid: 'psid-skip',
    customerId: null,
    customerName: 'Owner Test',
    replyId: null,
    topic: 'product_inquiry',
    confidence: 0.4,
    escalationReason: 'Owner test',
    draftReply: '',
    photoGuarded: false,
    chatExcerpt: '[Test]',
    attachmentUrl: null,
    sourceLogIds: [],
    lastCustomerMsgAt: recentCustTime,
    copilotAlreadyStaged: false,
    bypassAutoSendGate: true,
    skipPause: true,
    sendReplyFn: async () => ({ ok: true, channel: 'pancake', messageId: 'mid-skip' }),
  });
  assert.equal(skipMeta.pausedUntil, null);
  assert.equal(skipMeta.holdingReplySent, true);
  assert.equal(sbSkip.sessions.length, 0);

  // 3b-owner-test: the test card goes only to the owner, and no handover-watch row is written
  const sbOwner = makeFakeSupabase();
  const ownerMeta = await dispatchEscalationHandoff(sbOwner.client, {
    settings: s,
    psid: 'psid-owner-test',
    customerId: null,
    customerName: 'Owner Test',
    replyId: null,
    topic: 'product_inquiry',
    confidence: 0.4,
    escalationReason: 'Owner test',
    draftReply: '',
    photoGuarded: false,
    chatExcerpt: '[Test]',
    attachmentUrl: null,
    sourceLogIds: [],
    lastCustomerMsgAt: recentCustTime,
    copilotAlreadyStaged: false,
    bypassAutoSendGate: true,
    skipPause: true,
    skipHandoverWatch: true,
    assigneeOverride: { ids: ['owner-a', 'owner-a2'], name: 'Owner A' },
    sendReplyFn: async () => ({ ok: true, channel: 'pancake', messageId: 'mid-owner' }),
  });
  assert.equal(ownerMeta.handoverWatchRecorded, false);
  assert.equal(sbOwner.watchRows.length, 0);
  assert.deepEqual(sbOwner.cards[0].assignee_ids, ['owner-a', 'owner-a2']);
  assert.equal(sbOwner.cards[0].assignee_name, 'Owner A');

  // 3c. copilotAlreadyStaged=true skips creating duplicate card; Telegram ON sends alert
  const sb2 = makeFakeSupabase();
  let tgText = '';
  const meta2 = await dispatchEscalationHandoff(sb2.client, {
    settings: makeSettings({ escalationTelegramEnabled: true }),
    psid: 'psid-3',
    customerId: null,
    customerName: 'Pedro',
    replyId: 'rep-3',
    topic: 'order_status',
    confidence: 0.9,
    escalationReason: 'Customer reported damaged lid',
    draftReply: 'draft',
    photoGuarded: false,
    chatExcerpt: 'Basag yung takip <test>',
    attachmentUrl: null,
    sourceLogIds: ['log-2'],
    lastCustomerMsgAt: recentCustTime,
    copilotAlreadyStaged: true,
    sendReplyFn: async () => ({ ok: true, channel: 'pancake', messageId: 'mid-2' }),
    sendTelegramFn: async (txt) => {
      tgText = txt;
      return { success: true };
    },
  });
  assert.equal(meta2.copilotActionId, null);
  assert.equal(meta2.telegramSent, true);
  assert.ok(tgText.includes('&lt;test&gt;'));
  assert.equal(sb2.cards.length, 0);

  // 4. Bot first (2026-12-17): a handoff card never auto-closes on the agent's reply; the agent's reply
  //    (not the bot's own messages) is found so the card can ask "Bot can continue?".
  const botOnlySuperseded = await isActionSuperseded(
    sb.client,
    {
      orderId: null,
      psid: 'psid-2',
      actionType: 'chatbot_escalation',
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    },
    new Date(Date.now() - 90_000).toISOString()
  );
  assert.equal(botOnlySuperseded, false);

  sb.logs.push({
    id: 'human-after',
    customer_psid: 'psid-2',
    sender_type: 'agent',
    message_text: 'Hi Maam, checking po!',
    created_at: new Date(Date.now() + 5_000).toISOString(),
    metadata: { sent_by_staff: 'Joan' },
  });
  const humanSuperseded = await isActionSuperseded(
    sb.client,
    {
      orderId: null,
      psid: 'psid-2',
      actionType: 'chatbot_escalation',
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    },
    new Date(Date.now() - 90_000).toISOString()
  );
  assert.equal(humanSuperseded, false);
  const agentReplyAt = await latestAgentReplyAt(sb.client, 'psid-2', new Date(Date.now() - 90_000).toISOString());
  assert.equal(agentReplyAt, sb.logs.find((l) => l.id === 'human-after')?.created_at);

  // 5. Handover Watch preserves crm_chatbot transfer_at over older Meta AI transfer
  const chatbotTransferAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const olderMetaTransferAt = new Date(Date.now() - 3600_000).toISOString();
  const watchSb = makeFakeSupabase({
    openWatchRows: [
      {
        id: 'w1',
        psid: 'psid-watch',
        transfer_at: chatbotTransferAt,
        first_human_reply_at: null,
        owner_alerted_at: null,
        agent_alerted_at: null,
        status: 'watching',
        order_id: null,
        source: 'crm_chatbot',
        escalation_reason: 'Unknown price',
      },
    ],
    logs: [
      {
        id: 'meta-old',
        customer_psid: 'psid-watch',
        sender_type: 'customer',
        message_text: '[System] Your AI agent transferred this chat to you.',
        created_at: olderMetaTransferAt,
        metadata: null,
      },
      {
        id: 'bot-hold',
        customer_psid: 'psid-watch',
        sender_type: 'agent',
        message_text: DEFAULT_ESCALATION_HANDOFF_MESSAGE,
        created_at: chatbotTransferAt,
        metadata: { sent_by_bot: true },
      },
    ],
  });
  await runHandoverWatchScan(watchSb.client);
  assert.equal(watchSb.watchRows[0].transfer_at, chatbotTransferAt);
  assert.equal(watchSb.watchRows[0].first_human_reply_at, null);
  assert.equal(watchSb.watchRows[0].status, 'watching');

  // 6. Handover Watch updates BOTH older meta_ai row AND newer crm_chatbot row when Sales replies
  const replyAfterBoth = new Date(Date.now() - 2 * 60_000).toISOString();
  const multiWatchSb = makeFakeSupabase({
    openWatchRows: [
      {
        id: 'w-chatbot',
        psid: 'psid-multi',
        transfer_at: chatbotTransferAt,
        first_human_reply_at: null,
        owner_alerted_at: null,
        agent_alerted_at: null,
        status: 'watching',
        order_id: null,
        source: 'crm_chatbot',
        escalation_reason: 'Unknown price',
      },
      {
        id: 'w-meta',
        psid: 'psid-multi',
        transfer_at: olderMetaTransferAt,
        first_human_reply_at: null,
        owner_alerted_at: null,
        agent_alerted_at: null,
        status: 'watching',
        order_id: null,
        source: 'meta_ai',
        escalation_reason: null,
      },
    ],
    logs: [
      {
        id: 'meta-old-2',
        customer_psid: 'psid-multi',
        sender_type: 'customer',
        message_text: '[System] Your AI agent transferred this chat to you.',
        created_at: olderMetaTransferAt,
        metadata: null,
      },
      {
        id: 'human-reply-2',
        customer_psid: 'psid-multi',
        sender_type: 'agent',
        message_text: 'Hi maam, ₱1,200 po!',
        created_at: replyAfterBoth,
        metadata: { sent_by_staff: 'Czary' },
      },
    ],
  });
  await runHandoverWatchScan(multiWatchSb.client);
  assert.equal(multiWatchSb.watchRows[0].status, 'replied_no_order');
  assert.equal(multiWatchSb.watchRows[0].first_human_reply_at, replyAfterBoth);
  assert.equal(multiWatchSb.watchRows[1].status, 'replied_no_order');
  assert.equal(multiWatchSb.watchRows[1].first_human_reply_at, replyAfterBoth);

  // 7. One alert per chat: a Meta handover row + a chatbot escalation row for the same PSID, both
  // overdue with no reply, show as one owner alert (the newest row).
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3_600_000).toISOString();
  const threeDaysAgoLater = new Date(Date.now() - 3 * 24 * 3_600_000 + 10 * 60_000).toISOString();
  const dupSb = makeFakeSupabase({
    openWatchRows: [
      { id: 'd-chatbot', psid: 'psid-dup', transfer_at: threeDaysAgoLater, transfer_reason: 'chatbot_escalation', source: 'crm_chatbot', first_human_reply_at: null, status: 'watching', order_id: null },
      { id: 'd-meta', psid: 'psid-dup', transfer_at: threeDaysAgo, transfer_reason: 'ready_to_buy', source: 'meta_ai', first_human_reply_at: null, status: 'watching', order_id: null },
      { id: 'd-other', psid: 'psid-other', transfer_at: threeDaysAgo, transfer_reason: 'ready_to_buy', source: 'meta_ai', first_human_reply_at: null, status: 'watching', order_id: null },
    ],
  });
  const dupRes = await listDueHandoverWatchAlerts(
    dupSb.client,
    { id: 'owner-a', isManagement: true },
    { dryRunPreview: true }
  );
  assert.deepEqual(dupRes.alerts.map((a) => a.id), ['d-chatbot', 'd-other']);

  // 8. Returning-customer human_taken_over pause expires, anchors to human reply, and respects manual Resume
  const baseMs = Date.parse('2026-12-17T08:00:00.000Z');
  const humanReplyAt = new Date(baseMs).toISOString();
  const recentLogs = [
    { id: 'c1', sender_type: 'customer', message_text: 'Magkano po?', created_at: new Date(baseMs - 60_000).toISOString() },
    { id: 'a1', sender_type: 'agent', message_text: '₱1,200 po', created_at: humanReplyAt, metadata: { sent_by_staff: 'Joan' } },
  ];
  const clsRecent = classifyMetaThread(recentLogs);
  assert.equal(clsRecent.state, 'human_taken_over');
  const expectedCooldownUntil = new Date(baseMs + 30 * 60_000).toISOString();
  const expectedKeepUntil = new Date(baseMs + 4 * 3_600_000).toISOString();

  // 8a. 10m and 25m after routine human reply -> active, anchored to humanReplyAt + 30m
  const pauseAt10m = computeActiveHumanPause({
    cls: clsRecent,
    humanPauseHours: 4,
    nowMs: baseMs + 10 * 60_000,
  });
  assert.equal(pauseAt10m.active, true);
  assert.equal(pauseAt10m.pauseUntilIso, expectedCooldownUntil);

  const pauseAt25m = computeActiveHumanPause({
    cls: clsRecent,
    humanPauseHours: 4,
    nowMs: baseMs + 25 * 60_000,
  });
  assert.equal(pauseAt25m.active, true);
  assert.equal(pauseAt25m.pauseUntilIso, expectedCooldownUntil);

  // 8b. 31m after routine human reply -> expired (no 12h lockout)
  const pauseAt31m = computeActiveHumanPause({
    cls: clsRecent,
    humanPauseHours: 12,
    nowMs: baseMs + 31 * 60_000,
  });
  assert.equal(pauseAt31m.active, false);
  assert.equal(pauseAt31m.pauseUntilIso, null);

  // 8c. Explicit "Agent keeps chat" honors humanPauseHours while sessionPausedUntil is active
  const pauseKeep1h = computeActiveHumanPause({
    cls: clsRecent,
    humanPauseHours: 4,
    manualResumeReason: 'Agent keeps chat: Joan',
    sessionPausedUntil: expectedKeepUntil,
    nowMs: baseMs + 1 * 3_600_000,
  });
  assert.equal(pauseKeep1h.active, true);
  assert.equal(pauseKeep1h.pauseUntilIso, expectedKeepUntil);

  const pauseKeep3h = computeActiveHumanPause({
    cls: clsRecent,
    humanPauseHours: 4,
    manualResumeReason: 'Agent keeps chat: Joan',
    sessionPausedUntil: expectedKeepUntil,
    nowMs: baseMs + 3 * 3_600_000,
  });
  assert.equal(pauseKeep3h.active, true);
  assert.equal(pauseKeep3h.pauseUntilIso, expectedKeepUntil);

  const pauseKeep5h = computeActiveHumanPause({
    cls: clsRecent,
    humanPauseHours: 4,
    manualResumeReason: 'Agent keeps chat: Joan',
    sessionPausedUntil: expectedKeepUntil,
    nowMs: baseMs + 5 * 3_600_000,
  });
  assert.equal(pauseKeep5h.active, false);

  // Expired "Agent keeps chat" + new routine human reply cools down in 30m, not 4h
  const clsAfterExpiredKeep = classifyMetaThread([
    ...recentLogs,
    { id: 'a_late', sender_type: 'agent', message_text: 'Checking po', created_at: new Date(baseMs + 5 * 3_600_000).toISOString(), metadata: { sent_by_staff: 'Joan' } },
  ]);
  assert.equal(
    computeActiveHumanPause({
      cls: clsAfterExpiredKeep,
      humanPauseHours: 4,
      manualResumeReason: 'Agent keeps chat: Joan',
      sessionPausedUntil: expectedKeepUntil,
      nowMs: baseMs + 5 * 3_600_000 + 35 * 60_000,
    }).active,
    false
  );

  // 8d. Meta system takeover with no agent text reply -> sets latestHumanTakeoverAt and cools down after 30m
  const metaTakeoverAt = new Date(baseMs).toISOString();
  const clsTakeover = classifyMetaThread([
    { id: 't1', sender_type: 'customer', message_text: '[System] You took over this chat from your AI agent.', created_at: metaTakeoverAt },
  ]);
  assert.equal(clsTakeover.state, 'human_taken_over');
  assert.equal(clsTakeover.latestHumanTakeoverAt, metaTakeoverAt);
  assert.equal(
    computeActiveHumanPause({ cls: clsTakeover, humanPauseHours: 4, nowMs: baseMs + 15 * 60_000 }).active,
    true
  );
  assert.equal(
    computeActiveHumanPause({ cls: clsTakeover, humanPauseHours: 4, nowMs: baseMs + 35 * 60_000 }).active,
    false
  );

  // 8e. Manual Resume overrides earlier human reply; newer human reply after Resume pauses again
  const resumeReason = formatManualResumeReason(new Date(baseMs + 10 * 60_000).toISOString(), 'Keneth');
  assert.equal(
    computeActiveHumanPause({
      cls: clsRecent,
      humanPauseHours: 4,
      manualResumeReason: resumeReason,
      nowMs: baseMs + 20 * 60_000,
    }).active,
    false
  );
  const clsNewHumanAfterResume = classifyMetaThread([
    ...recentLogs,
    { id: 'a2', sender_type: 'agent', message_text: 'Follow up po', created_at: new Date(baseMs + 15 * 60_000).toISOString(), metadata: { sent_by_staff: 'Joan' } },
  ]);
  assert.equal(
    computeActiveHumanPause({
      cls: clsNewHumanAfterResume,
      humanPauseHours: 4,
      manualResumeReason: resumeReason,
      nowMs: baseMs + 25 * 60_000,
    }).active,
    true
  );

  // 8f. sent_by_bot reply after an expired human reply does not re-trigger human pause
  const clsBotAfterExpired = classifyMetaThread([
    ...recentLogs,
    { id: 'b1', sender_type: 'agent', message_text: 'Bot reply po', created_at: new Date(baseMs + 6 * 3_600_000).toISOString(), metadata: { sent_by_bot: true } },
  ]);
  assert.equal(
    computeActiveHumanPause({
      cls: clsBotAfterExpired,
      humanPauseHours: 4,
      nowMs: baseMs + 7 * 3_600_000,
    }).active,
    false
  );

  // 9. persistHumanTakeoverPause & hasHumanInterventionDuringGeneration protect explicit & Tier-2 pauses
  {
    const sessRows: Record<string, Record<string, unknown>> = {};
    const stubDb = {
      from(table: string) {
        let eqPsid: string | null = null;
        let eqSender: string | null = null;
        const b: Record<string, unknown> = {
          select() { return b; },
          eq(col: string, val: string) {
            if (col === 'psid' || col === 'customer_psid') eqPsid = val;
            if (col === 'sender_type') eqSender = val;
            return b;
          },
          gte() { return b; },
          gt() { return b; },
          limit() { return b; },
          maybeSingle() {
            return Promise.resolve({ data: table === 'chatbot_sessions' && eqPsid ? (sessRows[eqPsid] ?? null) : null, error: null });
          },
          upsert(payload: Record<string, unknown>) {
            const p = String(payload.psid);
            sessRows[p] = { ...(sessRows[p] ?? {}), ...payload };
            return Promise.resolve({ data: sessRows[p], error: null });
          },
          then(onFulfilled: (v: unknown) => unknown) {
            return Promise.resolve({ data: eqSender === 'agent' ? [] : [], error: null }).then(onFulfilled);
          },
        };
        return b;
      },
    } as unknown as SupabaseClient;

    const nowMs = Date.now();
    const target30m = new Date(nowMs + 30 * 60_000).toISOString();
    const esc12h = new Date(nowMs + 12 * 3_600_000).toISOString();

    // 9a. Active Bot escalated to sales (12h) is NOT shrunk to 30m or overwritten
    await persistHumanTakeoverPause(stubDb, {
      psid: 'psid_esc',
      metaThreadState: 'human_taken_over',
      assignedAgentName: null,
      existingPausedUntil: esc12h,
      existingPausedReason: 'Bot escalated to sales: refund',
      targetPauseIso: target30m,
      nowMs,
    });
    assert.equal(sessRows.psid_esc.paused_until, undefined);
    assert.equal(sessRows.psid_esc.paused_reason, undefined);

    // 9b. bot_paused = true is NOT overwritten
    await persistHumanTakeoverPause(stubDb, {
      psid: 'psid_manual',
      metaThreadState: 'human_taken_over',
      assignedAgentName: null,
      existingPausedUntil: null,
      existingPausedReason: 'Manually paused by Keneth',
      existingBotPaused: true,
      targetPauseIso: target30m,
      nowMs,
    });
    assert.equal(sessRows.psid_manual.paused_until, undefined);

    // 9c. Active Agent keeps chat is preserved with existing longer paused_until
    await persistHumanTakeoverPause(stubDb, {
      psid: 'psid_keep',
      metaThreadState: 'human_taken_over',
      assignedAgentName: null,
      existingPausedUntil: esc12h,
      existingPausedReason: 'Agent keeps chat: Joan',
      targetPauseIso: target30m,
      nowMs,
    });
    assert.equal(sessRows.psid_keep.paused_until, esc12h);
    assert.equal(sessRows.psid_keep.paused_reason, 'Agent keeps chat: Joan');

    // 9d. Expired Agent keeps chat falls back to 'Human agent replied' + 30m
    await persistHumanTakeoverPause(stubDb, {
      psid: 'psid_keep_exp',
      metaThreadState: 'human_taken_over',
      assignedAgentName: null,
      existingPausedUntil: new Date(nowMs - 60_000).toISOString(),
      existingPausedReason: 'Agent keeps chat: Joan',
      targetPauseIso: target30m,
      nowMs,
    });
    assert.equal(sessRows.psid_keep_exp.paused_until, target30m);
    assert.equal(sessRows.psid_keep_exp.paused_reason, 'Human agent replied');

    // 9e. hasHumanInterventionDuringGeneration ignores stale 'Human agent replied' future paused_until
    sessRows.psid_stale = { bot_paused: false, paused_until: esc12h, paused_reason: 'Human agent replied' };
    assert.equal(
      await hasHumanInterventionDuringGeneration(stubDb, 'psid_stale', new Date(nowMs).toISOString(), undefined, { skipLiveSync: true }),
      false
    );
    sessRows.psid_active_esc = { bot_paused: false, paused_until: esc12h, paused_reason: 'Bot escalated to sales: refund' };
    assert.equal(
      await hasHumanInterventionDuringGeneration(stubDb, 'psid_active_esc', new Date(nowMs).toISOString(), undefined, { skipLiveSync: true }),
      true
    );
  }

  // 10. markRepliedEscalationCards batches all escalation PSIDs into 1 conversation_logs query
  {
    const baseMs = Date.now();
    const iso = (offsetMs: number) => new Date(baseMs + offsetMs).toISOString();
    const makeEscCard = (id: string, psid: string, createdAt: string): MessengerAiAction => ({
      id,
      psid,
      customerId: null,
      customerName: null,
      actionType: 'chatbot_escalation',
      status: 'pending_confirm',
      confidence: 0.9,
      summaryTaglish: 'Need staff reply',
      aiReasoning: 'test',
      chatExcerpt: 'test',
      proposedPayload: null,
      appliedSnapshot: null,
      targetOrderId: null,
      targetPaymentId: null,
      targetCustomerId: null,
      assigneeIds: [],
      notMineIds: [],
      verdict: null,
      verdictByName: null,
      verdictAt: null,
      staffNote: null,
      sourceMessageAt: createdAt,
      createdAt,
      reviewedAt: null,
    });

    const card1 = makeEscCard('c1', 'psid-b1', iso(-60 * 60_000)); // since -60m: real reply at -20m (+ newer bot reply at -10m ignored)
    const card2 = makeEscCard('c2', 'psid-b2', iso(-15 * 60_000)); // since -15m: real reply at -30m is older than sinceIso -> ignored
    const card3 = makeEscCard('c3', 'psid-b3', iso(-14 * 3_600_000)); // since -14h: real reply at -13h -> stale (>12h), closed
    const convRows = [
      { customer_psid: 'psid-b1', sender_type: 'agent', message_text: 'Bot auto reply', created_at: iso(-10 * 60_000), metadata: { sent_by_bot: true } },
      { customer_psid: 'psid-b1', sender_type: 'agent', message_text: 'Hi maam checking', created_at: iso(-20 * 60_000), metadata: { sent_by_staff: 'Joan' } },
      { customer_psid: 'psid-b2', sender_type: 'agent', message_text: 'Old reply before card', created_at: iso(-30 * 60_000), metadata: { sent_by_staff: 'Joan' } },
      { customer_psid: 'psid-b3', sender_type: 'agent', message_text: 'Replied 13h ago', created_at: iso(-13 * 3_600_000), metadata: { sent_by_staff: 'Joan' } },
    ];
    let convLogQueryCount = 0;
    const batchSb = {
      from(table: string) {
        if (table !== 'conversation_logs') throw new Error(`Unexpected table: ${table}`);
        convLogQueryCount++;
        const psidFilter = new Set<string>();
        let gtIso = '';
        const b = {
          select() { return b; },
          in(_col: string, vals: string[]) { for (const v of vals) psidFilter.add(v); return b; },
          eq() { return b; },
          gt(_col: string, val: string) { gtIso = val; return b; },
          order() { return b; },
          limit() {
            const data = convRows.filter((r) => psidFilter.has(r.customer_psid) && r.created_at > gtIso);
            return Promise.resolve({ data, error: null });
          },
        };
        return b;
      },
    } as unknown as SupabaseClient;

    const toClose = await markRepliedEscalationCards(batchSb, [card1, card2, card3], (c) => c.sourceMessageAt);
    assert.equal(convLogQueryCount, 1);
    assert.equal(card1.agentRepliedAt, iso(-20 * 60_000));
    assert.equal(card2.agentRepliedAt, undefined);
    assert.equal(card3.agentRepliedAt, undefined);
    assert.equal(toClose.has('c3'), true);
    assert.equal(toClose.size, 1);
  }

  console.log('CHATBOT_ESCALATION_HANDOFF_TESTS_PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
