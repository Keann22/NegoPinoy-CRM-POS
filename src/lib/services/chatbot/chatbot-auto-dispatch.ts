import type { SupabaseClient } from '@supabase/supabase-js';
import type { BuyerNeedsMemory, ChatbotHandoffMeta, ChatbotSettings, OutboundProductPhoto } from '@/types';
import { sendMessengerReply } from './messenger-send-service';
import { sendChatbotProductPhotos } from './chatbot-photo-sender';
import { syncThreadMessagesLive } from './chatbot-live-sync';
import {
  isActiveAgentKeepsPause,
  isAutoHumanReplyPauseReason,
  isExplicitSessionPause,
  isHumanTakeoverMessage,
  isMetaHandoffMessage,
  isMetaSystemOrNoise,
} from './meta-thread-state';

export async function persistHumanTakeoverPause(
  supabase: SupabaseClient,
  params: {
    psid: string;
    metaThreadState: string;
    assignedAgentName: string | null;
    existingPausedUntil: unknown;
    existingPausedReason?: string | null;
    existingBotPaused?: boolean;
    targetPauseIso: string;
    clearPending?: boolean;
    nowMs?: number;
  }
): Promise<void> {
  const nowMs = params.nowMs ?? Date.now();
  const existingPauseMs = params.existingPausedUntil ? Date.parse(String(params.existingPausedUntil)) : NaN;
  const targetPauseMs = Date.parse(params.targetPauseIso);
  const existingFuture = Number.isFinite(existingPauseMs) && existingPauseMs > nowMs;
  // "I'll keep this chat" must survive the agent's next messages, or the 30-minute take-back would fire.
  const activeKeepsChat = isActiveAgentKeepsPause({
    pausedReason: params.existingPausedReason,
    pausedUntil: params.existingPausedUntil,
    nowMs,
  });
  const preserveExplicitPause =
    Boolean(params.existingBotPaused) ||
    (!activeKeepsChat && existingFuture && !isAutoHumanReplyPauseReason(params.existingPausedReason));

  if (preserveExplicitPause) {
    await supabase.from('chatbot_sessions').upsert({
      psid: params.psid,
      meta_thread_state: params.metaThreadState,
      assigned_agent_name: params.assignedAgentName,
      ...(params.clearPending ? { pending_handoff_json: null } : {}),
      updated_at: new Date(nowMs).toISOString(),
    });
    return;
  }

  const effectivePauseIso =
    activeKeepsChat && Number.isFinite(existingPauseMs) && existingPauseMs > targetPauseMs
      ? new Date(existingPauseMs).toISOString()
      : params.targetPauseIso;
  await supabase.from('chatbot_sessions').upsert({
    psid: params.psid,
    meta_thread_state: params.metaThreadState,
    assigned_agent_name: params.assignedAgentName,
    paused_until: effectivePauseIso,
    paused_reason: activeKeepsChat ? params.existingPausedReason : 'Human agent replied',
    ...(params.clearPending ? { pending_handoff_json: null } : {}),
    updated_at: new Date(nowMs).toISOString(),
  });
}

export async function markLogsProcessed(supabase: SupabaseClient, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const now = new Date().toISOString();
  for (let i = 0; i < ids.length; i += 200) {
    await supabase.from('conversation_logs').update({ chatbot_processed_at: now }).in('id', ids.slice(i, i + 200));
  }
}

export async function enrichEmptyCustomerFields(
  supabase: SupabaseClient,
  customerId: string | null,
  needs: BuyerNeedsMemory
) {
  if (!customerId) return;
  const { data: curr } = await supabase
    .from('customers')
    .select('stove_type, family_size')
    .eq('id', customerId)
    .maybeSingle();
  if (!curr) return;

  const patch: Record<string, string> = {};
  if (!curr.stove_type && needs.stoveType) patch.stove_type = needs.stoveType;
  if (!curr.family_size && needs.householdSize) patch.family_size = needs.householdSize;
  if (Object.keys(patch).length > 0) {
    await supabase.from('customers').update(patch).eq('id', customerId);
    await supabase
      .from('customer_profiles')
      .update({ needs_refresh: true, needs_refresh_reason: 'chatbot_probing', needs_refresh_at: new Date().toISOString() })
      .eq('customer_id', customerId);
  }
}

function hasHumanAgentRow(
  rows: Array<{ id?: unknown; message_text?: unknown; metadata?: unknown }> | null | undefined,
  seenIds: Set<string> | null
): boolean {
  return (rows || []).some((row) => {
    if (seenIds?.has(String(row.id))) return false;
    const text = row.message_text as string | null;
    if (isHumanTakeoverMessage(text)) return true;
    const meta = (row.metadata as Record<string, unknown> | null) ?? null;
    if (meta?.sent_by_bot === true || meta?.delivery === 'failed') return false;
    return !isMetaSystemOrNoise(text) && !isMetaHandoffMessage(text);
  });
}

export async function hasHumanInterventionDuringGeneration(
  supabase: SupabaseClient,
  psid: string,
  sinceIso: string,
  classifiedLogIds?: string[],
  opts?: {
    skipLiveSync?: boolean;
    liveSyncOpts?: Parameters<typeof syncThreadMessagesLive>[2];
  }
): Promise<boolean> {
  const { data: sess } = await supabase
    .from('chatbot_sessions')
    .select('bot_paused, paused_until, paused_reason')
    .eq('psid', psid)
    .maybeSingle();

  const existingPausedReason = typeof sess?.paused_reason === 'string' ? sess.paused_reason : null;
  if (
    isExplicitSessionPause({
      botPaused: sess?.bot_paused,
      pausedUntil: sess?.paused_until,
      pausedReason: existingPausedReason,
    })
  ) {
    return true;
  }

  const queryRecentAgents = async () => {
    const baseQuery = supabase
      .from('conversation_logs')
      .select('id, message_text, metadata')
      .eq('customer_psid', psid)
      .eq('sender_type', 'agent');
    const rangedQuery = classifiedLogIds?.length
      ? baseQuery.gte('created_at', sinceIso)
      : baseQuery.gt('created_at', sinceIso);
    const { data } = await rangedQuery.limit(10);
    return data;
  };

  const seenIds = classifiedLogIds?.length ? new Set(classifiedLogIds) : null;
  if (hasHumanAgentRow(await queryRecentAgents(), seenIds)) {
    return true;
  }

  if (!opts?.skipLiveSync) {
    const syncRes = await syncThreadMessagesLive(supabase, psid, opts?.liveSyncOpts);
    if (syncRes.insertedAgentCount > 0 || (syncRes.source === 'meta' && syncRes.insertedCount > 0)) {
      return hasHumanAgentRow(await queryRecentAgents(), seenIds);
    }
  }

  return false;
}

/**
 * Logs a bot-sent reply into `conversation_logs` with echo-safe merging so neither
 * Pancake nor Meta webhooks duplicate it or mistake it for a human takeover.
 */
export async function saveBotSentLogRow(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string | null;
    text: string;
    channel: 'pancake' | 'meta';
    fbMid: string | null;
    sendStartedMs: number;
    replyId?: string | null;
    extraMeta?: Record<string, unknown>;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const botMeta: Record<string, unknown> = {
    sent_by_bot: true,
    delivery: 'sent',
    delivery_channel: params.channel,
    ...(params.replyId ? { chatbot_reply_id: params.replyId } : {}),
    ...(params.fbMid ? { fb_mid: params.fbMid } : {}),
    ...(params.extraMeta ?? {}),
  };

  const recentCut = new Date(params.sendStartedMs - 10_000).toISOString();
  const { data: recentEchoes } = await supabase
    .from('conversation_logs')
    .select('id, message_text, metadata')
    .eq('customer_psid', params.psid)
    .eq('sender_type', 'agent')
    .gte('created_at', recentCut)
    .order('created_at', { ascending: false })
    .limit(10);

  const isUnattributed = (meta: Record<string, unknown> | null) =>
    !meta?.sent_by_bot && !meta?.sent_by_staff && meta?.delivery !== 'failed';

  const echoRow =
    (params.fbMid
      ? (recentEchoes || []).find((row) => {
          const meta = (row.metadata as Record<string, unknown> | null) ?? null;
          return isUnattributed(meta) && meta?.fb_mid === params.fbMid;
        })
      : undefined) ??
    (recentEchoes || []).find((row) => {
      const meta = (row.metadata as Record<string, unknown> | null) ?? null;
      if (!isUnattributed(meta)) return false;
      if (String(row.message_text || '') !== params.text) return false;
      return params.text !== '[Sent a photo]' || !params.fbMid || !meta?.fb_mid;
    });
  const echoMeta = (echoRow?.metadata as Record<string, unknown> | null) ?? null;

  if (echoRow) {
    const mergedMid = echoMeta?.fb_mid ?? params.fbMid;
    const { error: echoUpdErr } = await supabase
      .from('conversation_logs')
      .update({
        metadata: {
          ...echoMeta,
          ...botMeta,
          ...(mergedMid ? { fb_mid: mergedMid } : {}),
        },
        chatbot_processed_at: nowIso,
      })
      .eq('id', echoRow.id);
    if (echoUpdErr) {
      console.warn('[AutoDispatch] echo merge update failed:', echoUpdErr.message);
    }
    return;
  }

  const { error: logErr } = await supabase.from('conversation_logs').insert({
    customer_psid: params.psid,
    customer_name: params.customerName,
    message_text: params.text,
    sender_type: 'agent',
    chatbot_processed_at: nowIso,
    metadata: botMeta,
  });
  if (logErr?.code === '23505' && params.fbMid) {
    // The sync/webhook saved Facebook's echo first (unique fb_mid). Merge bot attribution onto it,
    // or the bot would read its own reply as a human takeover and pause itself.
    const { data: existingRow } = await supabase
      .from('conversation_logs')
      .select('id, metadata')
      .eq('customer_psid', params.psid)
      .eq('metadata->>fb_mid', params.fbMid)
      .maybeSingle();
    const existingMeta = (existingRow?.metadata as Record<string, unknown> | null) ?? null;
    const mergeQuery = supabase
      .from('conversation_logs')
      .update({
        metadata: { ...existingMeta, ...botMeta },
        chatbot_processed_at: nowIso,
      });
    const { error: mergeErr } = existingRow?.id
      ? await mergeQuery.eq('id', existingRow.id)
      : await mergeQuery.eq('customer_psid', params.psid).eq('metadata->>fb_mid', params.fbMid);
    if (mergeErr) {
      console.warn('[AutoDispatch] 23505 attribution merge failed:', mergeErr.message);
    }
  } else if (logErr) {
    console.warn('[AutoDispatch] conversation_logs insert failed:', logErr.message);
  }
}

/**
 * Future 1-switch Messenger Auto-Send dispatcher.
 * `autoSendEnabled` defaults to false, so this ONLY runs when ALL safety gates pass.
 */
export async function maybeDispatchAutoReply(
  supabase: SupabaseClient,
  params: {
    settings: ChatbotSettings;
    ruleMode: 'draft_only' | 'auto_send';
    ruleMinConfidence: number;
    confidence: number;
    shouldEscalate: boolean;
    sessionPaused: boolean;
    lastCustomerMsgAt: string | null;
    checkHumanSinceAt?: string | null;
    classifiedLogIds?: string[];
    psid: string;
    customerName: string | null;
    replyId: string;
    text: string;
    outboundPhotos?: OutboundProductPhoto[];
    existingHandoffMeta?: ChatbotHandoffMeta | null;
  }
): Promise<{ sent: boolean; allPhotosFailed?: boolean; photoError?: string; sentPhotoCount?: number }> {
  if (!params.settings.autoSendEnabled) return { sent: false };
  if (params.ruleMode !== 'auto_send') return { sent: false };
  if (params.shouldEscalate || params.confidence < params.ruleMinConfidence) return { sent: false };
  if (params.sessionPaused) return { sent: false };
  if (!params.lastCustomerMsgAt) return { sent: false };

  const cleanText = params.text.trim();
  if (!cleanText) return { sent: false };

  const ageMs = Date.now() - new Date(params.lastCustomerMsgAt).getTime();
  if (ageMs > 23.5 * 60 * 60 * 1000) return { sent: false };

  if (
    await hasHumanInterventionDuringGeneration(
      supabase,
      params.psid,
      params.checkHumanSinceAt || params.lastCustomerMsgAt,
      params.classifiedLogIds
    )
  ) {
    return { sent: false };
  }

  let sentPhotos: OutboundProductPhoto[] = [];
  let partialPhotoErr: string | null = null;
  if (params.outboundPhotos?.length) {
    const photoRes = await sendChatbotProductPhotos(supabase, {
      psid: params.psid,
      customerName: params.customerName,
      replyId: params.replyId,
      photos: params.outboundPhotos,
      lastCustomerMsgAt: params.lastCustomerMsgAt,
      logSentRowFn: saveBotSentLogRow,
    });
    sentPhotos = photoRes.sentPhotos;
    if (sentPhotos.length === 0) {
      const errMsg = photoRes.errors[0] || 'Product photo delivery failed.';
      await supabase
        .from('chatbot_replies')
        .update({
          delivery_error: errMsg,
          handoff_meta: { ...(params.existingHandoffMeta ?? {}), photoDeliveryError: errMsg },
        })
        .eq('id', params.replyId);
      return { sent: false, allPhotosFailed: true, photoError: errMsg, sentPhotoCount: 0 };
    }
    if (photoRes.errors.length > 0) {
      partialPhotoErr = photoRes.errors.join('; ').slice(0, 240);
    }
  }

  const sendStartedMs = Date.now();
  const sendRes = await sendMessengerReply(supabase, {
    psid: params.psid,
    text: cleanText,
    isAutomated: true,
    lastCustomerMsgAt: params.lastCustomerMsgAt,
  });

  if (!sendRes.ok) {
    await supabase
      .from('chatbot_replies')
      .update({
        delivery_error: sendRes.error || 'Auto-send failed',
        ...(sentPhotos.length > 0
          ? {
              handoff_meta: {
                ...(params.existingHandoffMeta ?? {}),
                sentPhotos,
                sentPhotoCount: sentPhotos.length,
                ...(partialPhotoErr ? { photoDeliveryError: partialPhotoErr } : {}),
              },
            }
          : {}),
      })
      .eq('id', params.replyId);
    return { sent: false, sentPhotoCount: sentPhotos.length };
  }

  const fbMid = sendRes.messageId;
  await saveBotSentLogRow(supabase, {
    psid: params.psid,
    customerName: params.customerName,
    text: cleanText,
    channel: sendRes.channel,
    fbMid,
    sendStartedMs,
    replyId: params.replyId,
  });

  const nextHandoffMeta: ChatbotHandoffMeta | undefined =
    sentPhotos.length > 0
      ? {
          ...(params.existingHandoffMeta ?? {}),
          sentPhotos,
          sentPhotoCount: sentPhotos.length,
          ...(partialPhotoErr ? { photoDeliveryError: partialPhotoErr } : {}),
        }
      : undefined;

  await supabase
    .from('chatbot_replies')
    .update({
      status: 'auto_sent',
      ...(fbMid ? { fb_mid: fbMid } : {}),
      ...(nextHandoffMeta ? { handoff_meta: nextHandoffMeta } : {}),
    })
    .eq('id', params.replyId);

  return { sent: true, sentPhotoCount: sentPhotos.length };
}
