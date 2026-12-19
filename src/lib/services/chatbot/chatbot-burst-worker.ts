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
import { checkChatbotAnswer, countTodayCheckerAiCalls } from './chatbot-answer-checker';
import {
  isNudgeAboutPending,
  parsePendingHandoff,
} from './chatbot-pending-handoff';
import { prunePendingForOpenCard } from './chatbot-tier2-safety';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';
import {
  botMayAnswerThread,
  classifyEscalationKind,
  hasSensitiveOpenCard,
  logIdsToMarkWhilePaused,
  runHandBackStep,
} from './chatbot-handback';
import {
  findOpenShopOrderForThread,
  formatPendingShopOrderContext,
  maybeAppendSignedShopLink,
  tryVerifyShopOrderOnBypassedThread,
} from './chatbot-shop-verifier';
import {
  chatContextForSearch,
  classifyMetaThread,
  computeActiveHumanPause,
  earlierTranscriptText,
  isMetaSystemOrNoise,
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

    const rawPending = parsePendingHandoff(existingSess?.pending_handoff_json);
    const { activePending, pendingCleared } = await prunePendingForOpenCard(
      supabase,
      psid,
      rawPending,
      cls.latestHumanReplyAt
    );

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
        pendingHandoff: activePending,
      });
      const preEscalationKind = classifyEscalationKind({
        escalationReason: generated.escalationReason,
        transferReason: cls.transferReason,
        copilotHandoffIntent: generated.copilotHandoff.intent,
        customerText: latestCustomerText,
        hasImage: Boolean(attachmentUrl),
      });
      const isPendingNudge =
        preEscalationKind !== 'hard' &&
        Boolean(activePending) &&
        isNudgeAboutPending({
          aboutPending: generated.aboutPending,
          latestCustomerText,
          pending: activePending,
          hasImage: Boolean(attachmentUrl),
        });

      const checkerThreadLines = earlierTranscriptText(
        cls.cleanTranscript,
        customerLines[0]?.created_at ?? null,
        { maxLines: 10, maxChars: 1800 }
      );
      const adReferralText = [
        ctx.adReferral?.adTitle ? `Ad: ${ctx.adReferral.adTitle}` : null,
        ctx.adReferral?.postCaption ? ctx.adReferral.postCaption.slice(0, 120) : null,
        ctx.recentPostComment?.commentText ? `Comment: ${ctx.recentPostComment.commentText.slice(0, 120)}` : null,
      ]
        .filter(Boolean)
        .join(' | ');
      const buyerNeedsSummary = Object.entries(generated.buyerNeeds || prevNeeds || {})
        .filter(([k, v]) => k !== 'lifeNotes' && k !== 'notes' && Boolean(v))
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(', ');

      const checkRes = await checkChatbotAnswer({
        supabase,
        mode: settings.answerCheckerMode,
        dailyCap: settings.answerCheckerDailyCap,
        skipFixedText: generated.aiFailed || generated.photoDraftReplaced || isPendingNudge,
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
        adReferralText: adReferralText || null,
        buyerNeedsSummary: buyerNeedsSummary || null,
        customerSentImage: Boolean(attachmentUrl),
        preorderLeadTimeNote: settings.preorderLeadTimeNote,
      });
      if (checkRes.answerCheck.source === 'rules+ai' || checkRes.answerCheck.source === 'ai_error') {
        todayCheckerAiCalls++;
      }
      generated.answerCheck = checkRes.answerCheck;
      generated.checkerBlocked = checkRes.checkerBlocked && settings.autoSendEnabled;

      generated.draftReply = maybeAppendSignedShopLink(generated.draftReply, {
        settings,
        attachShopProductId: generated.attachShopProductId,
        matchedProducts: ctx.matchedProducts,
        psid,
        customerId: ctx.customer?.id ?? null,
        hasOverdueInstallment: ctx.customer?.hasOverdueLayaway,
        shouldEscalate: generated.shouldEscalate || generated.checkerBlocked,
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
        ...(pendingCleared ? { pending_handoff_json: null } : {}),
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
