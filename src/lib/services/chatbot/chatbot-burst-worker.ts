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
  persistHumanTakeoverPause,
} from './chatbot-auto-dispatch';
import { dispatchBurstReplyAndHandoff } from './chatbot-burst-dispatch';
import { resolveOutboundProductPhotos } from './chatbot-photo-sender';
import { checkChatbotAnswer, countTodayCheckerAiCalls } from './chatbot-answer-checker';
import {
  isNudgeAboutPending,
} from './chatbot-pending-handoff';
import { prepareThreadWithLiveSync, type ThreadLogWithCustomerName } from './chatbot-live-sync';
import { getStaffScheduleFromSettings } from '@/lib/chatbot/staff-schedule';
import { loadOrderedCandidatePsids } from './chatbot-candidate-queue';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';
import {
  buildCheckerContextHints,
  buildFastRoutePaymentGeneratedReply,
  isFastRoutePaymentReceiptBurst,
  loadFastRouteCustomerContext,
  normalizeBurstClosingTopic,
  pairShadowStaffReply,
  shouldSkipAiAnswerChecker,
  skipPureCourtesyClosingIfNeeded,
  upsertChatbotSessionAfterBurst,
} from './chatbot-burst-shortcuts';
import {
  botMayAnswerThread,
  classifyEscalationKind,
  hasSensitiveOpenCard,
  logIdsToMarkWhilePaused,
} from './chatbot-handback';
import {
  findOpenShopOrderForThread,
  formatPendingShopOrderContext,
  maybeAppendSignedShopLink,
  tryVerifyShopOrderOnBypassedThread,
} from './chatbot-shop-verifier';
import {
  chatContextForSearchWithMeta,
  earlierTranscriptText,
  isAgentKeepsReason,
  isAutoHumanReplyPauseReason,
  isBotEscalationPauseReason,
  isExplicitSessionPause,
  pickRecentCustomerImageUrl,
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

  const maxCandidates = opts.maxCandidates ?? maxThreads * 3;
  const candidatePsids = opts.targetPsid
    ? [opts.targetPsid]
    : await loadOrderedCandidatePsids(supabase, {
        lookbackIso,
        maxCandidates,
        prioritizePsid: opts.prioritizePsid,
        bypassPause: opts.bypassPause,
      });

  const { count: todayCount } = await supabase
    .from('chatbot_replies')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', startOfTodayPhtIso());
  let remainingBudget = Math.max(0, settings.maxDailyAiCalls - Number(todayCount || 0));
  let todayCheckerAiCalls =
    settings.answerCheckerMode === 'off' ? 0 : await countTodayCheckerAiCalls(supabase).catch(() => 0);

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

    const initialLogsChron = ((rawLogs || []) as ThreadLogWithCustomerName[]).reverse();
    if (initialLogsChron.length === 0) continue;

    const { data: existingSess } = await supabase
      .from('chatbot_sessions')
      .select('*')
      .eq('psid', psid)
      .maybeSingle();

    const {
      logsChron,
      cls,
      unprocLogs,
      unprocIds,
      activePending,
      pendingCleared,
      handBack,
      humanPause,
      sessionPausedUntil: sessPausedUntil,
      customerLines,
    } = await prepareThreadWithLiveSync(supabase, {
      psid,
      initialLogsChron,
      existingSess: (existingSess as Record<string, unknown> | null) ?? null,
      settings,
      quietSec,
      quietGraceSeconds: opts.quietGraceSeconds,
      targetPsid: opts.targetPsid,
      bypassPause: opts.bypassPause,
    });

    // Shadow Mode pairing: if a human replied after our latest un-paired draft, record actual_staff_reply.
    shadowPaired += await pairShadowStaffReply(
      supabase,
      psid,
      cls.latestHumanReply,
      cls.latestHumanReplyAt
    );

    const existingPausedReason = typeof existingSess?.paused_reason === 'string' ? existingSess.paused_reason : null;
    const isManualPaused = isExplicitSessionPause({
      botPaused: existingSess?.bot_paused,
      pausedUntil: sessPausedUntil,
      pausedReason: existingPausedReason,
    });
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
        existingPausedReason,
        existingBotPaused: Boolean(existingSess?.bot_paused),
        targetPauseIso: humanPause.pauseUntilIso,
        clearPending: pendingCleared,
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

    if (!opts.bypassPause && (await hasSensitiveOpenCard(supabase, psid, { latestHumanReplyAt: cls.latestHumanReplyAt }))) {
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

    // What to answer (already computed and live-verified in prepareThreadWithLiveSync).
    if (customerLines.length === 0) {
      await markLogsProcessed(supabase, unprocIds);
      continue;
    }

    const latestCustomerText = customerLines.map((l) => l.message_text).filter(Boolean).join('\n');
    const attachmentUrl = pickRecentCustomerImageUrl(logsChron, customerLines);
    const prevNeeds = (existingSess?.buyer_needs_json as BuyerNeedsMemory) || {};
    const prevDraft = (existingSess?.order_draft_json as ChatbotSession['orderDraft']) ?? null;

    // #4: Skip Chatbot LLM + Copilot on pure thank-you / sticker / emoji-only closings.
    if (
      await skipPureCourtesyClosingIfNeeded(supabase, {
        targetPsid: opts.targetPsid,
        unprocIds,
        customerLines,
        attachmentUrl,
        cleanTranscript: cls.cleanTranscript,
        hasActiveOrderDraft: Boolean(prevDraft && prevDraft.items?.length > 0),
        markProcessedFn: markLogsProcessed,
      })
    ) {
      continue;
    }

    const fastRoutePayment = isFastRoutePaymentReceiptBurst({
      latestCustomerText,
      attachmentUrl,
      transferReason: cls.transferReason,
    });

    scannedThreads++;
    if (!fastRoutePayment) remainingBudget--;

    try {
      let ctx: Awaited<ReturnType<typeof retrieveChatbotContext>>;
      let generated: Awaited<ReturnType<typeof generateChatbotReply>>;
      let outboundPhotos: ReturnType<typeof resolveOutboundProductPhotos> = [];

      if (fastRoutePayment) {
        // #1: Fast-route obvious payment receipt photos straight to AI Copilot.
        ctx = await loadFastRouteCustomerContext(
          supabase,
          psid,
          existingSess?.customer_id ? String(existingSess.customer_id) : null
        );
        generated = buildFastRoutePaymentGeneratedReply({ prevNeeds, prevDraft, staffSchedule: getStaffScheduleFromSettings(settings) });
      } else {
        const transcriptText = earlierTranscriptText(cls.cleanTranscript, customerLines[0]?.created_at ?? null);
        const openShopOrder = await findOpenShopOrderForThread(supabase, psid, latestCustomerText);
        const pendingShopOrderSummary = openShopOrder ? formatPendingShopOrderContext(openShopOrder) : null;

        const searchCtx = chatContextForSearchWithMeta(cls.cleanTranscript, latestCustomerText, {
          referenceAt: customerLines[customerLines.length - 1]?.created_at ?? null,
        });
        ctx = await retrieveChatbotContext(supabase, {
          psid,
          searchText: latestCustomerText,
          attachmentUrl,
          contextText: searchCtx.text,
          contextLatestAt: searchCtx.latestAt,
        });

        generated = await generateChatbotReply({
          supabase, settings, enabledTopics, context: ctx, prevBuyerNeeds: prevNeeds, prevOrderDraft: prevDraft,
          transferReason: cls.transferReason, transcriptText, latestCustomerText, attachmentUrl,
          pendingShopOrderSummary, pendingHandoff: activePending,
        });
        normalizeBurstClosingTopic({ generated, latestCustomerText, ruleMap, attachmentUrl, prevDraft, cleanTranscript: cls.cleanTranscript, customerLines });
        const preEscalationKind = classifyEscalationKind({
          escalationReason: generated.escalationReason, transferReason: cls.transferReason,
          copilotHandoffIntent: generated.copilotHandoff.intent, customerText: latestCustomerText,
          hasImage: Boolean(attachmentUrl),
        });
        const initialPhotos = resolveOutboundProductPhotos({
          requestedProductIds: generated.sendPhotoProductIds, matchedProducts: ctx.matchedProducts,
          latestCustomerText, customerQuestions: generated.customerQuestions,
          hasOverdueLayaway: ctx.customer?.hasOverdueLayaway, shouldEscalate: generated.shouldEscalate,
          allowWithSoftEscalation: true,
        });
        const isPendingNudge =
          preEscalationKind !== 'hard' &&
          Boolean(activePending) &&
          isNudgeAboutPending({
            aboutPending: generated.aboutPending, latestCustomerText, pending: activePending,
            hasImage: Boolean(attachmentUrl), hasOutboundPhotos: initialPhotos.length > 0,
          });

        const checkerThreadLines = earlierTranscriptText(
          cls.cleanTranscript,
          customerLines[0]?.created_at ?? null,
          { maxLines: 10, maxChars: 1800 }
        );
        const { adReferralText, buyerNeedsSummary, staffScheduleFact } = buildCheckerContextHints(ctx, generated.buyerNeeds, prevNeeds, settings);
        const topicRule = ruleMap.get(generated.topic);
        const checkerGate = shouldSkipAiAnswerChecker({
          preEscalationKind,
          ruleMode: topicRule?.mode ?? 'draft_only',
          confidence: generated.confidence,
          ruleMinConfidence: topicRule?.minConfidence ?? 0.85,
          aiFailed: generated.aiFailed,
          photoDraftReplaced: generated.photoDraftReplaced,
          isPendingNudge,
          topic: generated.topic, draftReply: generated.draftReply,
          matchedProducts: ctx.matchedProducts, outboundPhotosCount: initialPhotos.length, shouldEscalate: generated.shouldEscalate,
        });

        const checkRes = await checkChatbotAnswer({
          supabase,
          mode: settings.answerCheckerMode,
          dailyCap: settings.answerCheckerDailyCap,
          skipFixedText: checkerGate.skipAll,
          skipAiCall: checkerGate.skipAiOnly,
          todayAiCallsUsed: todayCheckerAiCalls,
          draftReply: generated.draftReply,
          latestCustomerText,
          recentThreadLines: checkerThreadLines,
          matchedProducts: ctx.matchedProducts,
          matchedFaqs: ctx.matchedFaqs,
          recommendedPicks: generated.recommendedPicks,
          customer: ctx.customer,
          customerQuestions: generated.customerQuestions,
          pendingShopOrderSummary,
          adReferralText,
          buyerNeedsSummary,
          customerSentImage: Boolean(attachmentUrl),
          preorderLeadTimeNote: settings.preorderLeadTimeNote, outboundPhotos: initialPhotos, staffScheduleFact,
        });
        if (checkRes.answerCheck.source === 'rules+ai' || checkRes.answerCheck.source === 'ai_error') {
          todayCheckerAiCalls++;
        }
        generated.answerCheck = checkRes.answerCheck;
        generated.checkerBlocked = checkRes.checkerBlocked && settings.autoSendEnabled;
        outboundPhotos = generated.checkerBlocked ? [] : initialPhotos;

        generated.draftReply = maybeAppendSignedShopLink(generated.draftReply, {
          settings,
          attachShopProductId: generated.attachShopProductId,
          matchedProducts: ctx.matchedProducts,
          psid,
          customerId: ctx.customer?.id ?? null,
          hasOverdueInstallment: ctx.customer?.hasOverdueLayaway,
          shouldEscalate: generated.shouldEscalate || generated.checkerBlocked,
        });
      }

      const clearExpiredPause =
        !isManualPaused &&
        (isAutoHumanReplyPauseReason(existingPausedReason) ||
          isAgentKeepsReason(existingPausedReason) ||
          isBotEscalationPauseReason(existingPausedReason));
      await upsertChatbotSessionAfterBurst(supabase, {
        psid, customerId: ctx.customer?.id ?? null, metaThreadState: cls.state,
        lastTransferAt: cls.transferAt, lastTransferReason: cls.transferReason,
        assignedAgentName: cls.assignedAgentName, buyerNeeds: generated.buyerNeeds,
        orderDraft: generated.orderDraft, pendingCleared, clearExpiredPause,
        lastCustomerMsgAt: cls.latestCustomerMessageAt,
      });

      if (!fastRoutePayment) {
        await enrichEmptyCustomerFields(supabase, ctx.customer?.id ?? null, generated.buyerNeeds);
        await persistChatbotLifeNotes(supabase, ctx.customer?.id ?? null, generated.detectedLifeNotes).catch(
          (lifeErr) => console.warn('[ChatbotLifeNotes] skipped:', lifeErr)
        );
      }

      const custName =
        ctx.customer?.fullName ||
        logsChron.find((l) => l.customer_name && !l.customer_name.startsWith('Customer-'))?.customer_name ||
        null;

      const dispatchRes = await dispatchBurstReplyAndHandoff(supabase, {
        psid,
        customerId: ctx.customer?.id ?? null,
        customerName: custName,
        unprocIds,
        customerLines,
        logsChron,
        latestCustomerText,
        attachmentUrl,
        cls,
        settings,
        ruleMap,
        isManualPaused,
        generated,
        activePending,
        ctx,
        outboundPhotos,
      });
      if (dispatchRes.createdDraft) draftsCreated++;
      await markLogsProcessed(supabase, unprocIds);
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
