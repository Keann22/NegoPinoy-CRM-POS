import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ChatbotSettings,
  ChatbotTopicRule,
  OutboundProductPhoto,
  PendingHandoff,
} from '@/types';
import { getStaffScheduleFromSettings } from '@/lib/chatbot/staff-schedule';
import { handleChatbotCopilotHandoff } from '@/lib/services/messenger-ai/messenger-chatbot-bridge';
import { maybeDispatchAutoReply } from './chatbot-auto-dispatch';
import { escalateFailedPhotoDelivery } from './chatbot-photo-sender';
import { formatCheckerEscalationReason } from './chatbot-answer-checker';
import {
  appendUniqueLine,
  assuranceLineForCopilotAction,
  buildPendingReassuranceLine,
  buildPendingReminderLine,
  buildSoftEscalationAssuranceLine,
  hasSalesTeamHandoffLine,
  pickHardEscalationMessage,
  pickSoftEscalationMessage,
} from './chatbot-assurance-lines';
import { insertBurstReplyRow, savePendingHandoffSession } from './chatbot-escalation-card';
import { attachEscalationNoteToCopilotCard } from './chatbot-tier2-safety';
import {
  dispatchEscalationHandoff,
  hasHighVisibilityCopilotCard,
  shouldTriggerEscalationHandoff,
} from './chatbot-escalation-handoff';
import { classifyEscalationKind, decideEscalationPath, isSensitiveCardType } from './chatbot-handback';
import {
  canReassureNudge,
  extractPendingQuestionLabels,
  isNudgeAboutPending,
  markPendingReassured,
  shouldMentionPendingOnOtherAnswer,
  upsertPendingHandoff,
} from './chatbot-pending-handoff';
import type { GeneratedChatbotReply } from './chatbot-reply-engine';
import type { RetrievedChatbotContext } from './chatbot-retrieval-service';
import { sanitizeCustomerFacingText } from './chatbot-text-guards';
import { isStickerImageUrl, type MetaThreadClassification, type ThreadLogRow } from './meta-thread-state';

export async function dispatchBurstReplyAndHandoff(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerId: string | null;
    customerName: string | null;
    unprocIds: string[];
    customerLines: ThreadLogRow[];
    logsChron: ThreadLogRow[];
    latestCustomerText: string;
    attachmentUrl: string | null;
    cls: MetaThreadClassification;
    settings: ChatbotSettings;
    ruleMap: Map<string, ChatbotTopicRule>;
    isManualPaused: boolean;
    generated: GeneratedChatbotReply;
    activePending: PendingHandoff | null;
    ctx: RetrievedChatbotContext;
    outboundPhotos?: OutboundProductPhoto[];
  }
): Promise<{ createdDraft: boolean }> {
  const {
    psid, customerId, customerName, unprocIds, customerLines, logsChron, latestCustomerText,
    attachmentUrl, cls, settings, ruleMap, isManualPaused, generated, activePending, ctx,
  } = params;
  const outboundPhotos = params.outboundPhotos ?? [];
  const staffSchedule = getStaffScheduleFromSettings(settings);
  const nowIso = new Date().toISOString();

  const handoffResult: Awaited<ReturnType<typeof handleChatbotCopilotHandoff>> =
    await handleChatbotCopilotHandoff(supabase, {
      psid,
      customerId,
      customerName,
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

  const stagedActionType =
    handoffResult.outcome === 'staged_direct' || handoffResult.outcome === 'staged_via_analyzer'
      ? (handoffResult.stagedActionType ?? null)
      : null;
  const sensitiveStaged = isSensitiveCardType(stagedActionType);
  const escalationKind = classifyEscalationKind({
    escalationReason: generated.escalationReason,
    transferReason: cls.transferReason,
    stagedActionType,
    copilotHandoffIntent: generated.copilotHandoff.intent,
    customerText: latestCustomerText,
    hasImage: Boolean(attachmentUrl),
  });

  const rule = ruleMap.get(generated.topic);
  const ruleMode = rule?.mode ?? 'draft_only';
  const ruleMinConf = rule?.minConfidence ?? 0.85;
  const checkHumanSinceAt = logsChron[logsChron.length - 1]?.created_at ?? cls.latestCustomerMessageAt;
  const classifiedLogIds = logsChron.map((l) => l.id);
  const baseRow = { psid, customerId, customerName, unprocIds, cls, latestCustomerText, attachmentUrl, generated, ctx };

  // 1. Customer nudged about a pending question ("update po?", "nandyan na ba si sales?")
  const isNudge =
    escalationKind !== 'hard' &&
    Boolean(activePending) &&
    isNudgeAboutPending({
      aboutPending: generated.aboutPending,
      latestCustomerText,
      pending: activePending,
      hasImage: Boolean(attachmentUrl),
      hasOutboundPhotos: outboundPhotos.length > 0,
    });

  if (isNudge && activePending) {
    if (canReassureNudge(activePending)) {
      const reassuranceText = sanitizeCustomerFacingText(buildPendingReassuranceLine(activePending, staffSchedule));
      const nextPending = markPendingReassured(activePending, nowIso);
      await savePendingHandoffSession(supabase, psid, nextPending, nowIso);

      const replyId = await insertBurstReplyRow(supabase, {
        ...baseRow,
        draftReply: reassuranceText,
        status: 'draft',
        shouldEscalate: false,
        escalationReason: null,
        aiReasoning: generated.aiReasoning,
        handoffMeta: { assuranceLines: [reassuranceText], pendingItemsCount: nextPending.items.length },
      });

      if (settings.autoSendEnabled && !isManualPaused) {
        await maybeDispatchAutoReply(supabase, {
          settings,
          ruleMode: 'auto_send',
          ruleMinConfidence: 0,
          confidence: 1,
          shouldEscalate: false,
          sessionPaused: isManualPaused,
          lastCustomerMsgAt: cls.latestCustomerMessageAt,
          checkHumanSinceAt,
          classifiedLogIds,
          psid,
          customerName,
          replyId,
          text: reassuranceText,
        });
      }
      return { createdDraft: true };
    }

    await insertBurstReplyRow(supabase, {
      ...baseRow,
      draftReply: '',
      status: 'dismissed',
      shouldEscalate: false,
      escalationReason: null,
      aiReasoning: 'Silent: already reassured customer about pending sales team question.',
      handoffMeta: { silentNudge: true, pendingItemsCount: activePending.items.length },
    });
    return { createdDraft: false };
  }

  // 2. Escalation path (Hard vs Soft)
  // Draft-only topics hand off only with Auto-Send ON (see decideEscalationPath).
  const checkerBlocked = Boolean(generated.checkerBlocked) && settings.autoSendEnabled;
  const effectiveShouldEscalate = generated.shouldEscalate || checkerBlocked;
  const effectiveEscalationReason = checkerBlocked
    ? formatCheckerEscalationReason(generated.answerCheck)
    : generated.escalationReason;
  const hardEscalationReason =
    [generated.escalationReason, checkerBlocked ? formatCheckerEscalationReason(generated.answerCheck) : null]
      .filter(Boolean)
      .join('; ') || null;

  const { needsEscalation, draftOnlyOnly } = decideEscalationPath({
    shouldEscalate: generated.shouldEscalate,
    aiFailed: generated.aiFailed,
    confidence: generated.confidence,
    ruleMode,
    ruleMinConfidence: ruleMinConf,
    escalateDraftOnlyTopics: settings.escalateDraftOnlyTopics,
    autoSendEnabled: settings.autoSendEnabled,
    sensitiveStaged,
    escalationKind,
    checkerBlocked,
  });

  if (needsEscalation && escalationKind === 'hard') {
    const hardMsg = pickHardEscalationMessage({
      settings,
      draftReply: generated.draftReply,
      photoGuarded: generated.photoGuarded,
      photoDraftReplaced: generated.photoDraftReplaced,
      stagedActionType,
    });
    const replyId = await insertBurstReplyRow(supabase, {
      ...baseRow,
      draftReply: stagedActionType === 'payment_proof' ? hardMsg.text : generated.draftReply,
      status: 'escalated',
      shouldEscalate: true,
      escalationReason: hardEscalationReason,
      aiReasoning: generated.aiReasoning,
      handoffMeta: {
        escalationKind: 'hard',
        ...(hardMsg.assuranceLines.length ? { assuranceLines: hardMsg.assuranceLines } : {}),
      },
    });

    if (
      shouldTriggerEscalationHandoff({
        settings,
        ruleMode,
        ruleMinConfidence: ruleMinConf,
        confidence: generated.confidence,
        shouldEscalate: true,
        sessionPaused: isManualPaused,
      })
    ) {
      const hasCopilotCard = hasHighVisibilityCopilotCard(handoffResult);
      if (hasCopilotCard && handoffResult.stagedActionId) {
        await attachEscalationNoteToCopilotCard(supabase, {
          actionId: handoffResult.stagedActionId,
          escalationReason: hardEscalationReason || `Topic "${generated.topic}" needs sales review`,
          pendingQuestions: generated.customerQuestions,
        }).catch(() => false);
      }
      await dispatchEscalationHandoff(supabase, {
        settings, psid, customerId, customerName, replyId,
        topic: generated.topic, confidence: generated.confidence,
        escalationReason: hardEscalationReason, draftReply: generated.draftReply,
        photoGuarded: generated.photoGuarded, photoDraftReplaced: generated.photoDraftReplaced,
        chatExcerpt: latestCustomerText, attachmentUrl, sourceLogIds: unprocIds,
        lastCustomerMsgAt: cls.latestCustomerMessageAt, checkHumanSinceAt, classifiedLogIds,
        copilotAlreadyStaged: hasCopilotCard, escalationKind: 'hard',
        overrideMessage: hardMsg.text, assuranceLines: hardMsg.assuranceLines,
      });
    }
    return { createdDraft: true };
  }

  if (needsEscalation) {
    // draftOnlyOnly: answerable, but the topic may not be sent by the bot; the agent sends the draft.
    const pendingQuestions = extractPendingQuestionLabels({
      customerQuestions: generated.customerQuestions,
      escalationReason: generated.escalationReason,
      customerText: latestCustomerText,
    });
    const itemLabel = pendingQuestions[0] || 'unang tanong ninyo';
    const softMsg = pickSoftEscalationMessage({
      settings,
      ruleMode,
      ruleMinConfidence: ruleMinConf,
      confidence: generated.confidence,
      draftReply: generated.draftReply,
      aiFailed: generated.aiFailed,
      photoGuarded: generated.photoGuarded,
      photoDraftReplaced: generated.photoDraftReplaced,
      existingPending: activePending,
      itemLabel,
      stagedActionType,
      draftOnlyOnly,
      checkerBlocked,
    });

    const copilotLine = assuranceLineForCopilotAction(stagedActionType, staffSchedule);
    const shadowHandoffLine = !draftOnlyOnly && !hasSalesTeamHandoffLine(generated.draftReply)
      ? buildSoftEscalationAssuranceLine(itemLabel, {
          isFollowupUnknown: Boolean(activePending?.holdingSentAt),
          schedule: staffSchedule,
        })
      : null;
    const shadowDraft = softMsg.sentDraft
      ? softMsg.text
      : sanitizeCustomerFacingText(
          appendUniqueLine(appendUniqueLine(generated.draftReply, shadowHandoffLine), copilotLine)
        );
    const shadowAssurance = Array.from(
      new Set([
        ...softMsg.assuranceLines,
        ...(shadowHandoffLine ? [shadowHandoffLine] : []),
        ...(copilotLine ? [copilotLine] : []),
      ])
    );

    const replyId = await insertBurstReplyRow(supabase, {
      ...baseRow,
      draftReply: shadowDraft,
      status: 'escalated',
      shouldEscalate: effectiveShouldEscalate,
      escalationReason: effectiveEscalationReason,
      aiReasoning: generated.aiReasoning,
      handoffMeta: {
        escalationKind: 'soft',
        assuranceLines: shadowAssurance,
        sentDraft: softMsg.sentDraft,
        pendingItemsCount: (activePending?.items.length ?? 0) + pendingQuestions.length,
        ...(softMsg.sentDraft && !checkerBlocked && outboundPhotos.length ? { plannedPhotos: outboundPhotos } : {}),
      },
    });

    let handoffMeta: Awaited<ReturnType<typeof dispatchEscalationHandoff>> | null = null;
    if (
      shouldTriggerEscalationHandoff({
        settings,
        ruleMode,
        ruleMinConfidence: ruleMinConf,
        confidence: generated.confidence,
        shouldEscalate: effectiveShouldEscalate,
        sessionPaused: isManualPaused,
      })
    ) {
      const softCopilotStaged = !checkerBlocked && hasHighVisibilityCopilotCard(handoffResult);
      if (softCopilotStaged && handoffResult.stagedActionId) {
        await attachEscalationNoteToCopilotCard(supabase, {
          actionId: handoffResult.stagedActionId,
          escalationReason: effectiveEscalationReason || `Topic "${generated.topic}" needs sales review`,
          pendingQuestions,
        }).catch(() => false);
      }
      handoffMeta = await dispatchEscalationHandoff(supabase, {
        settings, psid, customerId, customerName, replyId,
        topic: generated.topic, confidence: generated.confidence,
        escalationReason: effectiveEscalationReason, draftReply: generated.draftReply,
        photoGuarded: generated.photoGuarded, photoDraftReplaced: generated.photoDraftReplaced,
        chatExcerpt: latestCustomerText, attachmentUrl, sourceLogIds: unprocIds,
        lastCustomerMsgAt: cls.latestCustomerMessageAt, checkHumanSinceAt, classifiedLogIds,
        copilotAlreadyStaged: softCopilotStaged, escalationKind: 'soft',
        overrideMessage: softMsg.text, assuranceLines: softMsg.assuranceLines,
        sentDraft: softMsg.sentDraft,
        pendingItemsCount: (activePending?.items.length ?? 0) + pendingQuestions.length,
        skipHandoverWatch: Boolean(activePending && activePending.items.length > 0),
        // The open card already pinged the team; later questions only extend it.
        skipTelegram: Boolean(activePending && activePending.items.length > 0),
        skipCustomerMessage: softMsg.silent,
        outboundPhotos: softMsg.sentDraft && !softMsg.silent && !checkerBlocked ? outboundPhotos : [],
      });
    }

    const { pending: nextPending } = upsertPendingHandoff(activePending, {
      questions: pendingQuestions,
      reason: effectiveEscalationReason || `Topic "${generated.topic}" needs sales review`,
      cardId: handoffMeta?.copilotActionId ?? null,
      nowIso,
      holdingSent: Boolean(handoffMeta?.holdingReplySent || !settings.autoSendEnabled),
    });
    await savePendingHandoffSession(supabase, psid, nextPending, nowIso);
    return { createdDraft: true };
  }

  // 3. Normal answer (may include Copilot assurance line and/or pending reminder)
  let finalText = generated.draftReply;
  const assuranceLines: string[] = [];
  const copilotLine = assuranceLineForCopilotAction(stagedActionType, staffSchedule);
  if (copilotLine) {
    finalText = appendUniqueLine(finalText, copilotLine);
    assuranceLines.push(copilotLine);
  }
  if (activePending && shouldMentionPendingOnOtherAnswer(activePending)) {
    const rem = buildPendingReminderLine(activePending);
    finalText = appendUniqueLine(finalText, rem);
    assuranceLines.push(rem);
    await savePendingHandoffSession(supabase, psid, markPendingReassured(activePending, nowIso), nowIso);
  }
  finalText = sanitizeCustomerFacingText(finalText);

  const plannedHandoffMeta =
    assuranceLines.length || activePending || outboundPhotos.length
      ? {
          ...(assuranceLines.length ? { assuranceLines } : {}),
          ...(activePending ? { pendingItemsCount: activePending.items.length } : {}),
          ...(outboundPhotos.length ? { plannedPhotos: outboundPhotos } : {}),
        }
      : null;
  const replyId = await insertBurstReplyRow(supabase, {
    ...baseRow, draftReply: finalText, status: 'draft', shouldEscalate: false,
    escalationReason: null, aiReasoning: generated.aiReasoning, handoffMeta: plannedHandoffMeta,
  });

  if (!checkerBlocked && settings.autoSendEnabled && ruleMode === 'auto_send' && generated.confidence >= ruleMinConf && !isManualPaused) {
    const autoRes = await maybeDispatchAutoReply(supabase, {
      settings, ruleMode, ruleMinConfidence: ruleMinConf, confidence: generated.confidence,
      shouldEscalate: false, sessionPaused: isManualPaused, lastCustomerMsgAt: cls.latestCustomerMessageAt,
      checkHumanSinceAt, classifiedLogIds, psid, customerName, replyId, text: finalText,
      outboundPhotos, existingHandoffMeta: plannedHandoffMeta,
    });
    if (autoRes.allPhotosFailed) {
      await escalateFailedPhotoDelivery(supabase, {
        settings, psid, customerId, customerName, replyId, topic: generated.topic,
        confidence: generated.confidence, draftReply: finalText, photoGuarded: generated.photoGuarded,
        photoDraftReplaced: generated.photoDraftReplaced, chatExcerpt: latestCustomerText,
        attachmentUrl, sourceLogIds: unprocIds, lastCustomerMsgAt: cls.latestCustomerMessageAt,
        checkHumanSinceAt, classifiedLogIds,
        copilotAlreadyStaged: hasHighVisibilityCopilotCard(handoffResult), activePending, nowIso,
      });
    }
  }

  return { createdDraft: true };
}
