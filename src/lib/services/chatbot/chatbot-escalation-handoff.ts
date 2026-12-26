import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ChatbotHandoffMeta,
  ChatbotSettings,
  ChatbotTopic,
  EscalationKind,
  OutboundProductPhoto,
} from '@/types';
import { buildOffDayEscalationHoldingMessage, getStaffScheduleFromSettings } from '@/lib/chatbot/staff-schedule';
import { sendTelegramMessage } from '@/lib/services/inventory/inventory-guardian-telegram-service';
import { hasHumanInterventionDuringGeneration, saveBotSentLogRow } from './chatbot-auto-dispatch';
import { createOrExtendEscalationCard } from './chatbot-escalation-card';
import { sendChatbotProductPhotos } from './chatbot-photo-sender';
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
  return (
    buildOffDayEscalationHoldingMessage(getStaffScheduleFromSettings(params.settings)) ||
    params.settings.escalationHandoffMessage.trim() ||
    DEFAULT_ESCALATION_HANDOFF_MESSAGE
  );
}

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Handles Chatbot -> Sales escalation handoff when Auto-Send is ON:
 * 1. Re-checks for human intervention during generation
 * 2. On hard escalation, auto-pauses the bot; on soft escalation, keeps the session active
 * 3. Sends the chosen reply/holding message via Pancake/Meta (if enabled & within 23.5h window)
 * 4. Stages/extends a `chatbot_escalation` card in AI Copilot (unless a specific Copilot card was already staged)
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
    escalationKind?: EscalationKind;
    overrideMessage?: string | null;
    assuranceLines?: string[];
    sentDraft?: boolean;
    pendingItemsCount?: number;
    bypassAutoSendGate?: boolean;
    skipPause?: boolean;
    /** Owner test: no handover-watch row (it would raise a real "no reply" alert later). */
    skipHandoverWatch?: boolean;
    /** A team ping was already sent for this pending set. */
    skipTelegram?: boolean;
    /** Nothing goes to the customer (the holding reply was already sent for this pending set). */
    skipCustomerMessage?: boolean;
    outboundPhotos?: OutboundProductPhoto[];
    assigneeOverride?: { ids: string[]; name: string | null };
    sendReplyFn?: typeof sendMessengerReply;
    sendTelegramFn?: typeof sendTelegramMessage;
  }
): Promise<ChatbotHandoffMeta & { abortedReason?: string }> {
  const reason = (params.escalationReason || '').trim() || `Topic "${params.topic}" needs sales review`;
  const escalationKind: EscalationKind = params.escalationKind ?? 'hard';
  const isSoft = escalationKind === 'soft';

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
  const shouldPause = !params.skipPause && !isSoft;
  const pausedUntil = shouldPause
    ? new Date(nowMs + Math.max(1, params.settings.humanPauseHours) * 3_600_000).toISOString()
    : null;

  if (shouldPause && pausedUntil) {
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
  let sentPhotos: OutboundProductPhoto[] = [];
  let photoDeliveryError: string | null = null;

  if (params.settings.escalationHandoffSendEnabled && !params.skipCustomerMessage) {
    if (params.sentDraft === true && params.outboundPhotos?.length) {
      const photoRes = await sendChatbotProductPhotos(supabase, {
        psid: params.psid,
        customerName: params.customerName,
        replyId: params.replyId,
        photos: params.outboundPhotos,
        lastCustomerMsgAt: params.lastCustomerMsgAt,
        isAutomated: !params.bypassAutoSendGate,
        logSentRowFn: saveBotSentLogRow,
      });
      sentPhotos = photoRes.sentPhotos;
      if (photoRes.errors.length > 0) {
        photoDeliveryError = photoRes.errors.join('; ').slice(0, 240);
      }
    }
    const holdingText =
      params.overrideMessage?.trim() ||
      pickEscalationMessage({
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
        extraMeta: { is_escalation_handoff: true, escalation_kind: escalationKind },
      });
    } else {
      sendError = sendRes.error || 'Holding reply delivery failed';
    }
  }

  let copilotActionId: string | null = null;
  if (!params.copilotAlreadyStaged) {
    copilotActionId = await createOrExtendEscalationCard(supabase, {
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
  if (params.settings.escalationTelegramEnabled && !params.skipTelegram) {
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
    escalationKind,
    ...(params.assuranceLines?.length ? { assuranceLines: params.assuranceLines } : {}),
    ...(typeof params.sentDraft === 'boolean' ? { sentDraft: params.sentDraft } : {}),
    ...(typeof params.pendingItemsCount === 'number' ? { pendingItemsCount: params.pendingItemsCount } : {}),
    ...(sentPhotos.length > 0 ? { sentPhotos, sentPhotoCount: sentPhotos.length } : {}),
    ...(photoDeliveryError ? { photoDeliveryError } : {}),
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
