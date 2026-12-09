import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BuyerNeedsMemory,
  ChatbotSession,
  ChatbotSettings,
} from '@/types';
import { startOfTodayPhtIso } from './chatbot-dashboard-service';
import { ChatbotError } from './chatbot-knowledge-service';
import { generateChatbotReply } from './chatbot-reply-engine';
import { persistChatbotLifeNotes } from './chatbot-life-notes';
import { retrieveChatbotContext } from './chatbot-retrieval-service';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';
import { handleChatbotCopilotHandoff } from '@/lib/services/messenger-ai/messenger-chatbot-bridge';
import {
  chatContextForSearch,
  classifyMetaThread,
  earlierTranscriptText,
  isMetaSystemOrNoise,
  pickRecentCustomerImageUrl,
  pickUnansweredCustomerLogs,
  isTransferTriggerMessage,
  isTrivialCustomerMessage,
  type ThreadLogRow,
} from './meta-thread-state';

async function markLogsProcessed(supabase: SupabaseClient, ids: string[]) {
  if (ids.length === 0) return;
  const now = new Date().toISOString();
  for (let i = 0; i < ids.length; i += 200) {
    await supabase.from('conversation_logs').update({ chatbot_processed_at: now }).in('id', ids.slice(i, i + 200));
  }
}

async function enrichEmptyCustomerFields(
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

/**
 * Future 1-switch Meta Send dispatcher.
 * Meta Send permission is currently pending (`autoSendEnabled` defaults to false),
 * so this ONLY runs when ALL 5 safety gates pass.
 */
async function maybeDispatchAutoReply(
  supabase: SupabaseClient,
  params: {
    settings: ChatbotSettings;
    ruleMode: 'draft_only' | 'auto_send';
    ruleMinConfidence: number;
    confidence: number;
    shouldEscalate: boolean;
    sessionPaused: boolean;
    lastCustomerMsgAt: string | null;
    psid: string;
    customerName: string | null;
    replyId: string;
    text: string;
  }
): Promise<void> {
  if (!params.settings.autoSendEnabled) return;
  if (params.ruleMode !== 'auto_send') return;
  if (params.shouldEscalate || params.confidence < params.ruleMinConfidence) return;
  if (params.sessionPaused) return;
  if (!params.lastCustomerMsgAt) return;

  const ageMs = Date.now() - new Date(params.lastCustomerMsgAt).getTime();
  if (ageMs > 23.5 * 60 * 60 * 1000) return;

  const { data, error } = await supabase.functions.invoke('facebook-webhook', {
    body: { action: 'send_reply', psid: params.psid, text: params.text },
  });

  if (error) {
    await supabase.from('chatbot_replies').update({ delivery_error: error.message }).eq('id', params.replyId);
    return;
  }

  const fbMid = (data as { fbData?: { message_id?: string } } | null)?.fbData?.message_id ?? null;
  const botMeta = { sent_by_bot: true, chatbot_reply_id: params.replyId, delivery: 'sent', fb_mid: fbMid };
  const { error: logErr } = await supabase.from('conversation_logs').insert({
    customer_psid: params.psid,
    customer_name: params.customerName,
    message_text: params.text,
    sender_type: 'agent',
    chatbot_processed_at: new Date().toISOString(),
    metadata: botMeta,
  });
  if (logErr?.code === '23505' && fbMid) {
    // The sync saved Facebook's echo first (unique fb_mid). Mark that row as the bot's,
    // or the bot would read its own reply as a human takeover and pause itself.
    await supabase
      .from('conversation_logs')
      .update({ metadata: botMeta, chatbot_processed_at: new Date().toISOString() })
      .eq('metadata->>fb_mid', fbMid);
  }
  await supabase.from('chatbot_replies').update({ status: 'auto_sent', fb_mid: fbMid }).eq('id', params.replyId);
}

/**
 * Scans unprocessed Messenger activity, detects Meta AI transfers vs human takeovers,
 * pairs Shadow Mode staff replies, and generates Wais na Nanay draft replies.
 */
export async function scanTransferredInquiries(
  supabase: SupabaseClient,
  opts: {
    maxThreads?: number;
    /** Chats to look at; most are skipped cheaply (Meta's AI or sales own them). Default 3 × maxThreads. */
    maxCandidates?: number;
    /** Stop starting new chats after this long (a serverless call is cut off at 60 s). */
    timeBudgetMs?: number;
    quietSeconds?: number;
    lookbackHours?: number;
    targetPsid?: string;
    bypassPause?: boolean;
  } = {}
): Promise<{
  scannedThreads: number;
  draftsCreated: number;
  skippedMetaOwned: number;
  skippedHumanOwned: number;
  shadowPaired: number;
  creditError?: string;
}> {
  const { settings, rules } = await loadChatbotSettingsAndRules(supabase);
  const ruleMap = new Map(rules.map((r) => [r.topic, r]));
  const enabledTopics = rules.filter((r) => r.enabled).map((r) => r.topic);

  const lookbackIso = new Date(Date.now() - (opts.lookbackHours ?? 48) * 3600_000).toISOString();
  const quietSec = opts.quietSeconds ?? settings.quietWindowSeconds;
  const maxThreads = opts.maxThreads ?? 8;

  let candidatePsids: string[] = [];
  if (opts.targetPsid) {
    candidatePsids = [opts.targetPsid];
  } else {
    const { data: unproc, error } = await supabase
      .from('conversation_logs')
      .select('customer_psid')
      .is('chatbot_processed_at', null)
      .gte('created_at', lookbackIso)
      .order('created_at', { ascending: false })
      .limit(1000);
    if (error) throw error;
    candidatePsids = Array.from(new Set((unproc || []).map((r) => String(r.customer_psid)))).slice(
      0,
      opts.maxCandidates ?? maxThreads * 3
    );
  }

  const { count: todayCount } = await supabase
    .from('chatbot_replies')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', startOfTodayPhtIso());
  let remainingBudget = Math.max(0, settings.maxDailyAiCalls - Number(todayCount || 0));

  let scannedThreads = 0;
  let draftsCreated = 0;
  let skippedMetaOwned = 0;
  let skippedHumanOwned = 0;
  let shadowPaired = 0;
  let creditError: string | undefined;

  const startedAt = Date.now();
  for (const psid of candidatePsids) {
    if (scannedThreads >= maxThreads || remainingBudget <= 0) break;
    if (opts.timeBudgetMs && Date.now() - startedAt > opts.timeBudgetMs) break;

    const { data: rawLogs } = await supabase
      .from('conversation_logs')
      .select('id, sender_type, message_text, created_at, metadata, chatbot_processed_at, customer_name')
      .eq('customer_psid', psid)
      .order('created_at', { ascending: false })
      .limit(45); // room for the 30-line earlier transcript (noise rows are skipped)

    const logsChron = ((rawLogs || []) as Array<ThreadLogRow & { customer_name?: string | null }>).reverse();
    if (logsChron.length === 0) continue;

    const cls = classifyMetaThread(logsChron);
    const unprocLogs = logsChron.filter((l) => !l.chatbot_processed_at);
    const unprocIds = unprocLogs.map((l) => l.id);

    // Shadow Mode pairing: if a human replied after our latest un-paired draft, record actual_staff_reply.
    if (cls.latestHumanReply && cls.latestHumanReplyAt) {
      const { data: unpaired } = await supabase
        .from('chatbot_replies')
        .select('id, created_at')
        .eq('psid', psid)
        .is('actual_staff_reply', null)
        .lt('created_at', cls.latestHumanReplyAt)
        .order('created_at', { ascending: false })
        .limit(1);
      if (unpaired?.[0]) {
        await supabase
          .from('chatbot_replies')
          .update({ actual_staff_reply: cls.latestHumanReply, actual_staff_reply_at: cls.latestHumanReplyAt })
          .eq('id', unpaired[0].id);
        shadowPaired++;
      }
    }

    const { data: existingSess } = await supabase
      .from('chatbot_sessions')
      .select('*')
      .eq('psid', psid)
      .maybeSingle();

    // If Meta AI owns the thread (and no unprocessed transfer event exists), stay silent.
    if (settings.onlyAfterMetaTransfer && cls.state === 'meta_ai' && !opts.targetPsid) {
      await markLogsProcessed(supabase, unprocIds);
      skippedMetaOwned++;
      continue;
    }

    // If human took over recently, pause bot & mark logs processed.
    if (cls.state === 'human_taken_over' && !opts.bypassPause) {
      const pauseUntil = new Date(Date.now() + settings.humanPauseHours * 3600_000).toISOString();
      await supabase.from('chatbot_sessions').upsert({
        psid,
        meta_thread_state: cls.state,
        assigned_agent_name: cls.assignedAgentName,
        paused_until: pauseUntil,
        paused_reason: 'Human agent replied',
        updated_at: new Date().toISOString(),
      });
      await markLogsProcessed(supabase, unprocIds);
      skippedHumanOwned++;
      continue;
    }

    const isManualPaused = Boolean(
      existingSess?.bot_paused ||
        (existingSess?.paused_until && new Date(String(existingSess.paused_until)).getTime() > Date.now())
    );
    if (isManualPaused && !opts.bypassPause) {
      await markLogsProcessed(supabase, unprocIds);
      skippedHumanOwned++;
      continue;
    }

    if (settings.onlyAfterMetaTransfer && cls.state !== 'transferred_to_us' && !opts.targetPsid) {
      await markLogsProcessed(supabase, unprocIds);
      continue;
    }

    // Check quiet window on the latest relevant event (customer message or Meta transfer)
    const latestEventAt = unprocLogs[unprocLogs.length - 1]?.created_at ?? cls.latestCustomerMessageAt;
    if (!opts.targetPsid && latestEventAt && quietSec > 0) {
      const elapsedSec = (Date.now() - new Date(latestEventAt).getTime()) / 1000;
      if (elapsedSec < quietSec) continue;
    }

    // What to answer: on a transfer, the customer's messages our page hasn't answered yet
    // (incl. ones before Meta handed over); otherwise the new unprocessed ones.
    const hasTransferInUnproc = unprocLogs.some((l) => isTransferTriggerMessage(l.message_text));
    const customerLines =
      hasTransferInUnproc || opts.targetPsid
        ? pickUnansweredCustomerLogs(logsChron)
        : unprocLogs
            .filter((l) => l.sender_type === 'customer' && !isMetaSystemOrNoise(l.message_text) && !isTrivialCustomerMessage(l.message_text))
            .slice(-6);

    if (customerLines.length === 0) {
      await markLogsProcessed(supabase, unprocIds);
      continue;
    }

    const latestCustomerText = customerLines.map((l) => l.message_text).filter(Boolean).join('\n');
    const attachmentUrl = pickRecentCustomerImageUrl(logsChron, customerLines);

    const transcriptText = earlierTranscriptText(cls.cleanTranscript, customerLines[0]?.created_at ?? null);

    scannedThreads++;
    remainingBudget--;

    try {
      const ctx = await retrieveChatbotContext(supabase, {
        psid,
        searchText: latestCustomerText,
        attachmentUrl,
        contextText: chatContextForSearch(cls.cleanTranscript, latestCustomerText, {
          referenceAt: customerLines[customerLines.length - 1]?.created_at ?? null,
        }),
      });
      const prevNeeds = (existingSess?.buyer_needs_json as BuyerNeedsMemory) || {};
      const prevDraft = (existingSess?.order_draft_json as ChatbotSession['orderDraft']) ?? null;

      const generated = await generateChatbotReply({
        settings,
        enabledTopics,
        context: ctx,
        prevBuyerNeeds: prevNeeds,
        prevOrderDraft: prevDraft,
        transferReason: cls.transferReason,
        transcriptText,
        latestCustomerText,
        attachmentUrl,
      });

      const nowIso = new Date().toISOString();
      await supabase.from('chatbot_sessions').upsert({
        psid,
        customer_id: ctx.customer?.id ?? null,
        meta_thread_state: cls.state,
        last_transfer_at: cls.transferAt,
        last_transfer_reason: cls.transferReason,
        assigned_agent_name: cls.assignedAgentName,
        buyer_needs_json: generated.buyerNeeds,
        order_draft_json: generated.orderDraft,
        last_customer_msg_at: cls.latestCustomerMessageAt,
        last_bot_draft_at: nowIso,
        updated_at: nowIso,
      });

      await enrichEmptyCustomerFields(supabase, ctx.customer?.id ?? null, generated.buyerNeeds);
      await persistChatbotLifeNotes(supabase, ctx.customer?.id ?? null, generated.detectedLifeNotes).catch(
        (lifeErr) => console.warn('[ChatbotLifeNotes] skipped:', lifeErr)
      );

      const custName =
        ctx.customer?.fullName ||
        logsChron.find((l) => l.customer_name && !l.customer_name.startsWith('Customer-'))?.customer_name ||
        null;

      const { data: insertedReply, error: insErr } = await supabase
        .from('chatbot_replies')
        .insert({
          psid,
          customer_id: ctx.customer?.id ?? null,
          customer_name: custName,
          source_log_ids: unprocIds,
          meta_transfer_reason: cls.transferReason,
          assigned_agent_name: cls.assignedAgentName,
          customer_message_excerpt: latestCustomerText.slice(0, 600),
          attachment_url: attachmentUrl,
          topic: generated.topic,
          confidence: generated.confidence,
          should_escalate: generated.shouldEscalate,
          escalation_reason: generated.escalationReason,
          ai_reasoning: generated.aiReasoning,
          draft_reply: generated.draftReply,
          matched_products_json: ctx.matchedProducts.slice(0, 8),
          matched_faqs_json: ctx.matchedFaqs,
          recommended_picks_json: generated.recommendedPicks,
          buyer_needs_snapshot: generated.buyerNeeds,
          order_draft_json: generated.orderDraft,
          status: generated.shouldEscalate ? 'escalated' : 'draft',
        })
        .select('*')
        .single();
      if (insErr) throw insErr;

      draftsCreated++;
      await markLogsProcessed(supabase, unprocIds);
      await handleChatbotCopilotHandoff(supabase, {
        psid,
        customerId: ctx.customer?.id ?? null,
        customerName: custName,
        customerMessages: customerLines.map((l) => ({
          id: l.id,
          text: String(l.message_text || ''),
          createdAt: l.created_at,
          imageUrl: l.metadata?.image_url ? String(l.metadata.image_url) : null,
        })),
        chatExcerpt: latestCustomerText,
        attachmentUrl,
        generated,
        transferReason: cls.transferReason,
      }).catch((handoffErr) => console.warn('[ChatbotHandoff] skipped:', handoffErr));

      const rule = ruleMap.get(generated.topic);
      await maybeDispatchAutoReply(supabase, {
        settings,
        ruleMode: rule?.mode ?? 'draft_only',
        ruleMinConfidence: rule?.minConfidence ?? 0.85,
        confidence: generated.confidence,
        shouldEscalate: generated.shouldEscalate,
        sessionPaused: isManualPaused,
        lastCustomerMsgAt: cls.latestCustomerMessageAt,
        psid,
        customerName: custName,
        replyId: String(insertedReply.id),
        text: generated.draftReply,
      });
    } catch (err) {
      if (err instanceof ChatbotError && err.status === 402) {
        creditError = err.message;
        break;
      }
      console.warn(`[ChatbotWorker] Skipped PSID ${psid}:`, err);
      // Don't retry the same messages on every scan; the customer's next message brings it back.
      await markLogsProcessed(supabase, unprocIds).catch(() => undefined);
    }
  }

  return { scannedThreads, draftsCreated, skippedMetaOwned, skippedHumanOwned, shadowPaired, creditError };
}
