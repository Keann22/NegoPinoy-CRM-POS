import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ChatbotEscalationPayload,
  ChatbotHandoffMeta,
  ChatbotSettings,
  ChatbotTopic,
} from '@/types';
import { sendTelegramMessage } from '@/lib/services/inventory/inventory-guardian-telegram-service';
import { loadCustomerOpenOrdersForCopilot } from '@/lib/services/messenger-ai/messenger-card-helpers';
import { people } from '@/lib/services/staff-tasks/task-people';
import { hasHumanInterventionDuringGeneration, saveBotSentLogRow } from './chatbot-auto-dispatch';
import { recordChatbotEscalationWatch } from './handover-watch-service';
import { sendMessengerReply } from './messenger-send-service';

export const DEFAULT_ESCALATION_HANDOFF_MESSAGE =
  'Hello po! Sandali lang po, ipinasa ko na po ang inyong tanong sa aming sales team para masagot kayo nang tama at kumpleto. Salamat po sa pasensya!';

const CRM_BASE_URL =
  (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '') || 'https://nego-pinoy-crm-pos.vercel.app';

export const HIGH_VISIBILITY_COPILOT_TYPES = new Set([
  'payment_proof',
  'order_create',
  'order_edit_items',
  'order_cancel',
  'order_hold_or_reschedule',
  'damage_or_complaint',
]);

export function hasHighVisibilityCopilotCard(handoffResult: {
  outcome: string;
  stagedActionType?: string;
}): boolean {
  return (
    (handoffResult.outcome === 'staged_direct' || handoffResult.outcome === 'staged_via_analyzer') &&
    Boolean(handoffResult.stagedActionType && HIGH_VISIBILITY_COPILOT_TYPES.has(handoffResult.stagedActionType))
  );
}

export function shouldTriggerEscalationHandoff(params: {
  settings: ChatbotSettings;
  ruleMode: 'draft_only' | 'auto_send';
  ruleMinConfidence: number;
  confidence: number;
  shouldEscalate: boolean;
  sessionPaused: boolean;
}): boolean {
  if (!params.settings.autoSendEnabled) return false;
  if (params.sessionPaused) return false;
  if (params.shouldEscalate) return true;
  if (params.confidence < params.ruleMinConfidence) return true;
  if (params.settings.escalateDraftOnlyTopics && params.ruleMode === 'draft_only') return true;
  return false;
}

export function pickEscalationMessage(params: {
  settings: ChatbotSettings;
  draftReply: string;
  photoGuarded: boolean;
  photoDraftReplaced?: boolean;
}): string {
  if (params.photoGuarded && params.photoDraftReplaced === true && params.draftReply.trim()) {
    return params.draftReply.trim();
  }
  return params.settings.escalationHandoffMessage.trim() || DEFAULT_ESCALATION_HANDOFF_MESSAGE;
}

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function createEscalationCopilotCard(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerId: string | null;
    customerName: string | null;
    replyId: string | null;
    topic: ChatbotTopic;
    confidence: number;
    escalationReason: string;
    draftReply: string;
    chatExcerpt: string;
    attachmentUrl: string | null;
    sourceLogIds: string[];
    holdingReplySent: boolean;
    /** Owner test: the card goes only to the owner who ran it (never to the whole Sales team). */
    assigneeOverride?: { ids: string[]; name: string | null };
  }
): Promise<string | null> {
  const cutoffIso = new Date(Date.now() - 12 * 3_600_000).toISOString();
  const { data: existingCard } = await supabase
    .from('messenger_ai_actions')
    .select('id')
    .eq('psid', params.psid)
    .eq('action_type', 'chatbot_escalation')
    .eq('status', 'pending_confirm')
    .gte('created_at', cutoffIso)
    .limit(1)
    .maybeSingle();

  if (existingCard?.id) {
    return String(existingCard.id);
  }

  const custQuery = params.customerId
    ? supabase.from('customers').select('id, assigned_agent_id, assigned_agent_name').eq('id', params.customerId).maybeSingle()
    : supabase.from('customers').select('id, assigned_agent_id, assigned_agent_name').eq('psid', params.psid).maybeSingle();
  const { data: cust } = await custQuery;

  const resolvedCustomerId = params.customerId ?? (cust?.id ? String(cust.id) : null);
  const assigneeId = cust?.assigned_agent_id ? String(cust.assigned_agent_id) : null;
  const assigneeName = cust?.assigned_agent_name ? String(cust.assigned_agent_name) : null;

  const [staffPeople, ordersRes] = await Promise.all([
    assigneeId ? people(supabase).catch(() => []) : Promise.resolve([]),
    resolvedCustomerId
      ? loadCustomerOpenOrdersForCopilot(supabase, resolvedCustomerId).catch(() => ({ openOrders: [], salesNames: [] }))
      : Promise.resolve({ openOrders: [], salesNames: [] }),
  ]);
  const person = assigneeId ? staffPeople.find((p) => p.ids.includes(assigneeId)) : undefined;
  const assigneeIds = params.assigneeOverride?.ids.length
    ? params.assigneeOverride.ids
    : assigneeId
      ? (person?.ids?.length ? person.ids : [assigneeId])
      : [];
  const resolvedAssigneeName = params.assigneeOverride?.ids.length
    ? params.assigneeOverride.name
    : person?.name || assigneeName;

  const payload: ChatbotEscalationPayload = {
    kind: 'chatbot_escalation',
    orderId: null,
    chatbotReplyId: params.replyId,
    topic: params.topic,
    escalationReason: params.escalationReason,
    holdingReplySent: params.holdingReplySent,
    suggestedReply: params.draftReply.trim() || null,
  };

  const { data: inserted, error } = await supabase
    .from('messenger_ai_actions')
    .insert({
      psid: params.psid,
      customer_id: resolvedCustomerId,
      customer_name: params.customerName,
      order_id: null,
      source_log_ids: params.sourceLogIds,
      chat_excerpt: params.chatExcerpt.slice(0, 1200) || '[Customer message]',
      attachment_url: params.attachmentUrl,
      action_type: 'chatbot_escalation',
      execution_mode: 'stage_confirm',
      confidence: params.confidence,
      ambiguous_order: false,
      ai_reasoning: params.escalationReason.slice(0, 500),
      summary_taglish: `Needs Sales Reply: ${params.escalationReason}`.slice(0, 160),
      draft_reply: params.draftReply.trim() || null,
      before_snapshot: {},
      proposed_payload: payload,
      open_orders_snapshot: ordersRes.openOrders,
      status: 'pending_confirm',
      assignee_ids: assigneeIds,
      assignee_name: resolvedAssigneeName,
    })
    .select('id')
    .single();

  if (error) {
    console.warn('[EscalationHandoff] Copilot card insert failed:', error.message);
    return null;
  }
  return inserted?.id ? String(inserted.id) : null;
}

/**
 * Handles Chatbot -> Sales escalation handoff when Auto-Send is ON:
 * 1. Re-checks for human intervention during generation
 * 2. Auto-pauses the bot on this thread so follow-ups don't repeat holding replies
 * 3. Sends a polite holding reply via Pancake/Meta (if enabled & within 23.5h window)
 * 4. Stages a `chatbot_escalation` card in AI Copilot (unless a specific Copilot card was already staged)
 * 5. Records the thread in `chat_handover_watch` and optionally pings Telegram
 */
export async function dispatchEscalationHandoff(
  supabase: SupabaseClient,
  params: {
    settings: ChatbotSettings;
    psid: string;
    customerId: string | null;
    customerName: string | null;
    replyId: string | null;
    topic: ChatbotTopic;
    confidence: number;
    escalationReason: string | null;
    draftReply: string;
    photoGuarded: boolean;
    photoDraftReplaced?: boolean;
    chatExcerpt: string;
    attachmentUrl: string | null;
    sourceLogIds: string[];
    lastCustomerMsgAt: string | null;
    checkHumanSinceAt?: string | null;
    classifiedLogIds?: string[];
    copilotAlreadyStaged: boolean;
    bypassAutoSendGate?: boolean;
    skipPause?: boolean;
    /** Owner test: no handover-watch row (it would raise a real "no reply" alert later). */
    skipHandoverWatch?: boolean;
    assigneeOverride?: { ids: string[]; name: string | null };
    sendReplyFn?: typeof sendMessengerReply;
    sendTelegramFn?: typeof sendTelegramMessage;
  }
): Promise<ChatbotHandoffMeta & { abortedReason?: string }> {
  const reason = (params.escalationReason || '').trim() || `Topic "${params.topic}" needs sales review`;

  if (!params.bypassAutoSendGate) {
    if (!params.settings.autoSendEnabled) {
      return { abortedReason: 'auto_send_off' };
    }
    const humanIntervened = await hasHumanInterventionDuringGeneration(
      supabase,
      params.psid,
      params.checkHumanSinceAt || params.lastCustomerMsgAt || new Date(0).toISOString(),
      params.classifiedLogIds
    );
    if (humanIntervened) {
      return { abortedReason: 'human_intervened' };
    }
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const pausedUntil = params.skipPause
    ? null
    : new Date(nowMs + Math.max(1, params.settings.humanPauseHours) * 3_600_000).toISOString();

  if (!params.skipPause && pausedUntil) {
    const { error: sessErr } = await supabase.from('chatbot_sessions').upsert({
      psid: params.psid,
      ...(params.customerId ? { customer_id: params.customerId } : {}),
      paused_until: pausedUntil,
      paused_reason: `Bot escalated to sales: ${reason}`.slice(0, 200),
      updated_at: nowIso,
    });
    if (sessErr) {
      console.warn('[EscalationHandoff] chatbot_sessions pause upsert failed:', sessErr.message);
    }
  }

  let channel: 'pancake' | 'meta' | null = null;
  let messageId: string | null = null;
  let sendError: string | null = null;
  let holdingReplySent = false;

  if (params.settings.escalationHandoffSendEnabled) {
    const holdingText = pickEscalationMessage({
      settings: params.settings,
      draftReply: params.draftReply,
      photoGuarded: params.photoGuarded,
      photoDraftReplaced: params.photoDraftReplaced,
    });
    const sendStartedMs = Date.now();
    const sender = params.sendReplyFn ?? sendMessengerReply;
    const sendRes = await sender(supabase, {
      psid: params.psid,
      text: holdingText,
      isAutomated: !params.bypassAutoSendGate,
      lastCustomerMsgAt: params.lastCustomerMsgAt,
    });
    channel = sendRes.channel;
    messageId = sendRes.messageId;
    if (sendRes.ok) {
      holdingReplySent = true;
      await saveBotSentLogRow(supabase, {
        psid: params.psid,
        customerName: params.customerName,
        text: holdingText,
        channel: sendRes.channel,
        fbMid: sendRes.messageId,
        sendStartedMs,
        replyId: params.replyId,
        extraMeta: { is_escalation_handoff: true },
      });
    } else {
      sendError = sendRes.error || 'Holding reply delivery failed';
    }
  }

  let copilotActionId: string | null = null;
  if (!params.copilotAlreadyStaged) {
    copilotActionId = await createEscalationCopilotCard(supabase, {
      psid: params.psid,
      customerId: params.customerId,
      customerName: params.customerName,
      replyId: params.replyId,
      topic: params.topic,
      confidence: params.confidence,
      escalationReason: reason,
      draftReply: params.draftReply,
      chatExcerpt: params.chatExcerpt,
      attachmentUrl: params.attachmentUrl,
      sourceLogIds: params.sourceLogIds,
      holdingReplySent,
      assigneeOverride: params.assigneeOverride,
    });
  }

  const handoverWatchRecorded = params.skipHandoverWatch
    ? false
    : await recordChatbotEscalationWatch(supabase, {
        psid: params.psid,
        customerId: params.customerId,
        customerName: params.customerName,
        escalationReason: reason,
        transferAtIso: nowIso,
      });

  let telegramSent = false;
  if (params.settings.escalationTelegramEnabled) {
    const tg = params.sendTelegramFn ?? sendTelegramMessage;
    const msg = [
      `💬 <b>Chatbot Escalation — Needs Sales Reply</b>`,
      `<b>Customer:</b> ${escapeHtml(params.customerName || `Chat ${params.psid.slice(-4)}`)}`,
      `<b>Reason:</b> ${escapeHtml(reason)}`,
      `<b>Message:</b> ${escapeHtml(params.chatExcerpt.slice(0, 260) || '(no text)')}`,
      `👉 <a href="${CRM_BASE_URL}/dashboard/chat?psid=${encodeURIComponent(params.psid)}">Open Chat in CRM</a>`,
    ].join('\n');
    const tgRes = await tg(msg).catch(() => ({ success: false }));
    telegramSent = Boolean(tgRes.success);
  }

  const handoffMeta: ChatbotHandoffMeta = {
    channel,
    messageId,
    holdingReplySent,
    copilotActionId,
    handoverWatchRecorded,
    telegramSent,
    pausedUntil,
    ...(sendError ? { error: sendError } : {}),
  };

  if (params.replyId) {
    await supabase
      .from('chatbot_replies')
      .update({
        status: 'escalated',
        handoff_sent_at: nowIso,
        handoff_meta: handoffMeta,
        ...(sendError ? { delivery_error: sendError } : {}),
      })
      .eq('id', params.replyId);
  }

  return handoffMeta;
}
