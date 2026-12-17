import type { SupabaseClient } from '@supabase/supabase-js';
import type { BuyerNeedsMemory, ChatbotSession } from '@/types';
import { startOfTodayPhtIso } from './chatbot-dashboard-service';
import { ChatbotError } from './chatbot-knowledge-service';
import { generateChatbotReply } from './chatbot-reply-engine';
import { persistChatbotLifeNotes } from './chatbot-life-notes';
import { retrieveChatbotContext } from './chatbot-retrieval-service';
import {
  enrichEmptyCustomerFields,
  markLogsProcessed,
  maybeDispatchAutoReply,
  persistHumanTakeoverPause,
} from './chatbot-auto-dispatch';
import {
  dispatchEscalationHandoff,
  hasHighVisibilityCopilotCard,
  shouldTriggerEscalationHandoff,
} from './chatbot-escalation-handoff';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';
import { botMayAnswerThread, logIdsToMarkWhilePaused, runHandBackStep } from './chatbot-handback';
import {
  findOpenShopOrderForThread,
  formatPendingShopOrderContext,
  maybeAppendSignedShopLink,
  tryVerifyShopOrderOnBypassedThread,
} from './chatbot-shop-verifier';
import { handleChatbotCopilotHandoff } from '@/lib/services/messenger-ai/messenger-chatbot-bridge';
import {
  chatContextForSearch,
  classifyMetaThread,
  computeActiveHumanPause,
  earlierTranscriptText,
  isMetaSystemOrNoise,
  isStickerImageUrl,
  pickRecentCustomerImageUrl,
  pickUnansweredCustomerLogs,
  isTransferTriggerMessage,
  isTrivialCustomerMessage,
  type ThreadLogRow,
} from './meta-thread-state';

export async function scanTransferredInquiries(
  supabase: SupabaseClient,
  opts: {
    maxThreads?: number;
    /** Chats to look at; most are skipped cheaply (Meta's AI or sales own them). Default 3 × maxThreads. */
    maxCandidates?: number;
    /** Stop starting new chats after this long (a serverless call is cut off at 60 s). */
    timeBudgetMs?: number;
    quietSeconds?: number;
    quietGraceSeconds?: number;
    lookbackHours?: number;
    targetPsid?: string;
    prioritizePsid?: string;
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
    if (opts.prioritizePsid) {
      candidatePsids = [
        opts.prioritizePsid,
        ...candidatePsids.filter((p) => p !== opts.prioritizePsid),
      ].slice(0, opts.maxCandidates ?? maxThreads * 3);
    }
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

    // Bot first (owner, 2026-12-17): an agent who stepped in and forgot to hand back gets 30 minutes.
    const { decision: handBack, humanPause, sessionPausedUntil: sessPausedUntil } = await runHandBackStep(supabase, {
      psid,
      cls,
      humanPause: computeActiveHumanPause({
        cls,
        humanPauseHours: settings.humanPauseHours,
        manualResumeReason: typeof existingSess?.paused_reason === 'string' ? existingSess.paused_reason : null,
      }),
      session: existingSess,
      onlyAfterMetaTransfer: settings.onlyAfterMetaTransfer,
      bypassPause: opts.bypassPause,
    });
    const isManualPaused = Boolean(
      existingSess?.bot_paused || (sessPausedUntil && new Date(String(sessPausedUntil)).getTime() > Date.now())
    );
    const bypassMeta = settings.onlyAfterMetaTransfer && !botMayAnswerThread(cls, humanPause.active) && !opts.targetPsid;
    const bypassHuman = !opts.bypassPause && (humanPause.active || isManualPaused);

    if (unprocLogs.some((l) => l.sender_type === 'customer')) {
      const verifiedShop = await tryVerifyShopOrderOnBypassedThread(supabase, {
        psid,
        logsChron,
        unprocLogs,
        unprocIds,
        lastCustomerMsgAt: cls.latestCustomerMessageAt,
        settings,
        suppressAutoSend: bypassMeta || bypassHuman,
      }).catch(() => false);
      if (verifiedShop) {
        draftsCreated++;
        await markLogsProcessed(supabase, unprocIds);
        continue;
      }
    }

    // If Meta AI owns the thread (and no unprocessed transfer event exists), stay silent.
    if (settings.onlyAfterMetaTransfer && cls.state === 'meta_ai' && !opts.targetPsid) {
      await markLogsProcessed(supabase, unprocIds);
      skippedMetaOwned++;
      continue;
    }

    // If human took over recently, pause bot (anchored to human reply time) & mark logs processed.
    if (humanPause.active && humanPause.pauseUntilIso && !opts.bypassPause) {
      await persistHumanTakeoverPause(supabase, {
        psid,
        metaThreadState: cls.state,
        assignedAgentName: cls.assignedAgentName,
        existingPausedUntil: existingSess?.paused_until,
        existingPausedReason: typeof existingSess?.paused_reason === 'string' ? existingSess.paused_reason : null,
        targetPauseIso: humanPause.pauseUntilIso,
      });
      await markLogsProcessed(supabase, logIdsToMarkWhilePaused(unprocLogs, handBack));
      skippedHumanOwned++;
      continue;
    }

    if (isManualPaused && !opts.bypassPause) {
      await markLogsProcessed(supabase, unprocIds);
      skippedHumanOwned++;
      continue;
    }

    if (settings.onlyAfterMetaTransfer && !botMayAnswerThread(cls, humanPause.active) && !opts.targetPsid) {
      await markLogsProcessed(supabase, unprocIds);
      continue;
    }

    // Check quiet window on the latest relevant event (customer message or Meta transfer)
    const latestEventAt = unprocLogs[unprocLogs.length - 1]?.created_at ?? cls.latestCustomerMessageAt;
    if (!opts.targetPsid && latestEventAt && quietSec > 0) {
      const elapsedSec = (Date.now() - new Date(latestEventAt).getTime()) / 1000;
      if (elapsedSec + (opts.quietGraceSeconds ?? 0) < quietSec) continue;
    }

    // What to answer: on a transfer, the customer's messages our page hasn't answered yet
    // (incl. ones before Meta handed over); otherwise the new unprocessed ones.
    const hasTransferInUnproc = unprocLogs.some((l) => isTransferTriggerMessage(l.message_text));
    const customerLines =
      hasTransferInUnproc || opts.targetPsid
        ? pickUnansweredCustomerLogs(logsChron)
        : unprocLogs
            .filter((l) => {
              const imgUrl = typeof l.metadata?.image_url === 'string' ? l.metadata.image_url : null;
              return (
                l.sender_type === 'customer' &&
                !isMetaSystemOrNoise(l.message_text) &&
                !isTrivialCustomerMessage(l.message_text, imgUrl)
              );
            })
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
      const openShopOrder = await findOpenShopOrderForThread(supabase, psid, latestCustomerText);
      const pendingShopOrderSummary = openShopOrder ? formatPendingShopOrderContext(openShopOrder) : null;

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
        pendingShopOrderSummary,
      });
      generated.draftReply = maybeAppendSignedShopLink(generated.draftReply, {
        settings,
        attachShopProductId: generated.attachShopProductId,
        matchedProducts: ctx.matchedProducts,
        psid,
        customerId: ctx.customer?.id ?? null,
        hasOverdueInstallment: ctx.customer?.hasOverdueLayaway,
        shouldEscalate: generated.shouldEscalate,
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
      const handoffResult: Awaited<ReturnType<typeof handleChatbotCopilotHandoff>> = await handleChatbotCopilotHandoff(supabase, {
        psid,
        customerId: ctx.customer?.id ?? null,
        customerName: custName,
        customerMessages: customerLines.map((l) => {
          const rawImg = l.metadata?.image_url ? String(l.metadata.image_url) : null;
          return {
            id: l.id,
            text: String(l.message_text || ''),
            createdAt: l.created_at,
            imageUrl: rawImg && !isStickerImageUrl(rawImg) ? rawImg : null,
          };
        }),
        chatExcerpt: latestCustomerText,
        attachmentUrl,
        generated,
        transferReason: cls.transferReason,
      }).catch((handoffErr) => {
        console.warn('[ChatbotHandoff] skipped:', handoffErr);
        return { outcome: 'none' as const };
      });

      const rule = ruleMap.get(generated.topic);
      const ruleMode = rule?.mode ?? 'draft_only';
      const ruleMinConf = rule?.minConfidence ?? 0.85;
      const canNormalAutoReply =
        settings.autoSendEnabled &&
        ruleMode === 'auto_send' &&
        !generated.shouldEscalate &&
        generated.confidence >= ruleMinConf &&
        !isManualPaused;

      if (canNormalAutoReply) {
        await maybeDispatchAutoReply(supabase, {
          settings,
          ruleMode,
          ruleMinConfidence: ruleMinConf,
          confidence: generated.confidence,
          shouldEscalate: generated.shouldEscalate,
          sessionPaused: isManualPaused,
          lastCustomerMsgAt: cls.latestCustomerMessageAt,
          checkHumanSinceAt: logsChron[logsChron.length - 1]?.created_at ?? cls.latestCustomerMessageAt,
          classifiedLogIds: logsChron.map((l) => l.id),
          psid,
          customerName: custName,
          replyId: String(insertedReply.id),
          text: generated.draftReply,
        });
      } else if (
        shouldTriggerEscalationHandoff({
          settings,
          ruleMode,
          ruleMinConfidence: ruleMinConf,
          confidence: generated.confidence,
          shouldEscalate: generated.shouldEscalate,
          sessionPaused: isManualPaused,
        })
      ) {
        await dispatchEscalationHandoff(supabase, {
          settings,
          psid,
          customerId: ctx.customer?.id ?? null,
          customerName: custName,
          replyId: String(insertedReply.id),
          topic: generated.topic,
          confidence: generated.confidence,
          escalationReason: generated.escalationReason,
          draftReply: generated.draftReply,
          photoGuarded: generated.photoGuarded,
          photoDraftReplaced: generated.photoDraftReplaced,
          chatExcerpt: latestCustomerText,
          attachmentUrl,
          sourceLogIds: unprocIds,
          lastCustomerMsgAt: cls.latestCustomerMessageAt,
          checkHumanSinceAt: logsChron[logsChron.length - 1]?.created_at ?? cls.latestCustomerMessageAt,
          classifiedLogIds: logsChron.map((l) => l.id),
          copilotAlreadyStaged: hasHighVisibilityCopilotCard(handoffResult),
        });
      }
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
