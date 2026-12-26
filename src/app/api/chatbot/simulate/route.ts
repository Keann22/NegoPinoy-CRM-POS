import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type {
  BuyerNeedsMemory,
  ChatbotSimulateTurn,
  ChatbotSimulationResult,
  EscalationKind,
  MetaTransferReason,
  OrderIntakeDraft,
  PendingHandoff,
} from '@/types';
import {
  appendUniqueLine,
  assuranceLineForCopilotAction,
  buildPendingReassuranceLine,
  buildPendingReminderLine,
  buildSoftEscalationAssuranceLine,
  hasSalesTeamHandoffLine,
  pickHardEscalationMessage,
} from '@/lib/services/chatbot/chatbot-assurance-lines';
import { classifyEscalationKind } from '@/lib/services/chatbot/chatbot-handback';
import { normalizeSafeOrderClosingTopic } from '@/lib/services/chatbot/chatbot-closing-classifier';
import { formatStaffScheduleForChecker, getStaffScheduleFromSettings } from '@/lib/chatbot/staff-schedule';
import { checkChatbotAnswer } from '@/lib/services/chatbot/chatbot-answer-checker';
import { ChatbotError } from '@/lib/services/chatbot/chatbot-knowledge-service';
import {
  canReassureNudge,
  extractPendingQuestionLabels,
  isNudgeAboutPending,
  markPendingReassured,
  parsePendingHandoff,
  prunePendingHandoff,
  shouldMentionPendingOnOtherAnswer,
  upsertPendingHandoff,
} from '@/lib/services/chatbot/chatbot-pending-handoff';
import { generateChatbotReply } from '@/lib/services/chatbot/chatbot-reply-engine';
import { resolveOutboundProductPhotos } from '@/lib/services/chatbot/chatbot-photo-sender';
import { retrieveChatbotContext } from '@/lib/services/chatbot/chatbot-retrieval-service';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import { sanitizeCustomerFacingText } from '@/lib/services/chatbot/chatbot-text-guards';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }
    const q = new URL(req.url).searchParams.get('q')?.trim() || '';
    let query = supabase
      .from('customers')
      .select('id, full_name, mobile_number, suki_tier, stove_type, family_size')
      .order('created_at', { ascending: false })
      .limit(15);
    if (q) {
      query = query.or(`full_name.ilike.%${q}%,mobile_number.ilike.%${q}%`);
    }
    const { data, error } = await query;
    if (error) throw error;
    return NextResponse.json({ customers: data || [] });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }

    const body = (await req.json()) as {
      message?: string;
      imageDataUri?: string | null;
      history?: ChatbotSimulateTurn[];
      sessionNeeds?: BuyerNeedsMemory;
      sessionOrderDraft?: OrderIntakeDraft | null;
      sessionPendingHandoff?: PendingHandoff | null;
      customerId?: string | null;
      simulateTransferReason?: MetaTransferReason | null;
    };

    const message = String(body.message || '').trim();
    if (!message && !body.imageDataUri) {
      return NextResponse.json({ error: 'Type a test message or attach a photo.' }, { status: 400 });
    }

    const { settings, rules } = await loadChatbotSettingsAndRules(supabase);
    const enabledTopics = rules.filter((r) => r.enabled).map((r) => r.topic);

    const history = Array.isArray(body.history) ? body.history : [];
    const transcriptText = history
      .slice(-12)
      .map((t) => `[${t.role === 'customer' ? 'CUSTOMER' : 'BOT'}]: ${t.text}${t.hasImage ? ' [photo]' : ''}`)
      .join('\n');

    // Combine recent customer turns for retrieval so multi-turn follow-ups still remember the product!
    const recentCustomerWords = [
      ...history.filter((h) => h.role === 'customer').slice(-3).map((h) => h.text),
      message || '[Sent a photo]',
    ].join(' ');

    const context = await retrieveChatbotContext(supabase, {
      psid: '',
      customerId: body.customerId || null,
      searchText: recentCustomerWords,
      imageDataUri: body.imageDataUri || null,
    });

    const activePending = prunePendingHandoff(parsePendingHandoff(body.sessionPendingHandoff));

    const generated = await generateChatbotReply({
      supabase,
      settings,
      enabledTopics,
      context,
      prevBuyerNeeds: body.sessionNeeds || {},
      prevOrderDraft: body.sessionOrderDraft || null,
      transferReason: body.simulateTransferReason || null,
      transcriptText,
      latestCustomerText: message || '[Sent a photo]',
      imageDataUri: body.imageDataUri || null,
      pendingHandoff: activePending,
    });

    const nowIso = new Date().toISOString();
    const customerText = message || '[Sent a photo]';
    const ruleMap = new Map(rules.map((r) => [r.topic, r]));
    normalizeSafeOrderClosingTopic({
      generated,
      latestCustomerText: customerText,
      ruleMap,
      attachmentUrl: body.imageDataUri ? 'inline-image' : null,
      hasActiveOrderDraft: Boolean(body.sessionOrderDraft && body.sessionOrderDraft.items?.length > 0),
      earlierTranscript: history.slice(-12).map((t) => ({
        sender: t.role === 'customer' ? 'customer' : 'our_bot',
        text: t.text,
      })),
    });
    const copilotActionMap: Record<string, string> = {
      new_order: 'order_create',
      edit_order: 'order_edit_items',
      payment_proof: 'payment_proof',
      order_hold: 'order_hold_or_reschedule',
      order_cancel: 'order_cancel',
      damage_complaint: 'damage_or_complaint',
    };
    const simulatedAction = generated.copilotHandoff.needed
      ? copilotActionMap[generated.copilotHandoff.intent] ?? null
      : null;
    const rawKind = classifyEscalationKind({
      escalationReason: generated.escalationReason,
      transferReason: body.simulateTransferReason || null,
      stagedActionType: simulatedAction,
      copilotHandoffIntent: generated.copilotHandoff.intent,
      customerText,
      hasImage: Boolean(body.imageDataUri),
    });

    let finalDraft = generated.draftReply;
    let nextPending: PendingHandoff | null = activePending;
    let escalationKind: EscalationKind | null = null;
    const assuranceLines: string[] = [];
    let silentNudge = false;

    const initialOutboundPhotos = resolveOutboundProductPhotos({
      requestedProductIds: generated.sendPhotoProductIds,
      matchedProducts: context.matchedProducts,
      latestCustomerText: customerText,
      customerQuestions: generated.customerQuestions,
      hasOverdueLayaway: context.customer?.hasOverdueLayaway,
      shouldEscalate: generated.shouldEscalate,
      allowWithSoftEscalation: true,
    });

    const isNudge =
      rawKind !== 'hard' &&
      Boolean(activePending) &&
      isNudgeAboutPending({
        aboutPending: generated.aboutPending,
        latestCustomerText: customerText,
        pending: activePending,
        hasImage: Boolean(body.imageDataUri),
        hasOutboundPhotos: initialOutboundPhotos.length > 0,
      });

    const buyerNeedsSummary = Object.entries(generated.buyerNeeds || body.sessionNeeds || {})
      .filter(([k, v]) => k !== 'lifeNotes' && k !== 'notes' && Boolean(v))
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(', ');
    const staffSchedule = getStaffScheduleFromSettings(settings);
    const simCheck = await checkChatbotAnswer({
      mode: settings.answerCheckerMode === 'off' ? 'shadow' : settings.answerCheckerMode,
      dailyCap: settings.answerCheckerDailyCap,
      skipDailyCapCheck: true,
      skipFixedText: isNudge || generated.aiFailed || generated.photoDraftReplaced,
      draftReply: generated.draftReply,
      latestCustomerText: customerText,
      recentThreadLines: transcriptText,
      matchedProducts: context.matchedProducts,
      matchedFaqs: context.matchedFaqs,
      recommendedPicks: generated.recommendedPicks,
      customer: context.customer,
      customerQuestions: generated.customerQuestions,
      buyerNeedsSummary: buyerNeedsSummary || null,
      customerSentImage: Boolean(body.imageDataUri),
      preorderLeadTimeNote: settings.preorderLeadTimeNote,
      outboundPhotos: initialOutboundPhotos,
      staffScheduleFact: formatStaffScheduleForChecker(staffSchedule),
    });

    if (isNudge && activePending) {
      if (canReassureNudge(activePending)) {
        finalDraft = sanitizeCustomerFacingText(buildPendingReassuranceLine(activePending, staffSchedule));
        assuranceLines.push(finalDraft);
        nextPending = markPendingReassured(activePending, nowIso);
      } else {
        finalDraft = '';
        silentNudge = true;
      }
    } else if (generated.shouldEscalate || rawKind === 'hard') {
      escalationKind = rawKind;
      if (rawKind === 'hard') {
        const hardMsg = pickHardEscalationMessage({
          settings,
          draftReply: generated.draftReply,
          photoGuarded: generated.photoGuarded,
          photoDraftReplaced: generated.photoDraftReplaced,
          stagedActionType: simulatedAction,
        });
        finalDraft = simulatedAction === 'payment_proof' ? hardMsg.text : generated.draftReply;
        assuranceLines.push(...hardMsg.assuranceLines);
      } else {
        const pendingQuestions = extractPendingQuestionLabels({
          customerQuestions: generated.customerQuestions,
          escalationReason: generated.escalationReason,
          customerText,
        });
        const itemLabel = pendingQuestions[0] || 'unang tanong ninyo';
        const handoffLine = !hasSalesTeamHandoffLine(finalDraft)
          ? buildSoftEscalationAssuranceLine(itemLabel, {
              isFollowupUnknown: Boolean(activePending?.holdingSentAt),
              schedule: staffSchedule,
            })
          : null;
        const copilotLine = assuranceLineForCopilotAction(simulatedAction, staffSchedule);
        finalDraft = sanitizeCustomerFacingText(
          appendUniqueLine(appendUniqueLine(finalDraft, handoffLine), copilotLine)
        );
        if (handoffLine) assuranceLines.push(handoffLine);
        if (copilotLine) assuranceLines.push(copilotLine);
        nextPending = upsertPendingHandoff(activePending, {
          questions: pendingQuestions,
          reason: generated.escalationReason || `Topic "${generated.topic}" needs sales review`,
          nowIso,
          holdingSent: true,
        }).pending;
      }
    } else {
      const copilotLine = assuranceLineForCopilotAction(simulatedAction, staffSchedule);
      if (copilotLine) {
        finalDraft = appendUniqueLine(finalDraft, copilotLine);
        assuranceLines.push(copilotLine);
      }
      if (activePending && shouldMentionPendingOnOtherAnswer(activePending)) {
        const rem = buildPendingReminderLine(activePending);
        finalDraft = appendUniqueLine(finalDraft, rem);
        assuranceLines.push(rem);
        nextPending = markPendingReassured(activePending, nowIso);
      }
      finalDraft = sanitizeCustomerFacingText(finalDraft);
    }

    const customerSummary = context.customer
      ? `${context.customer.fullName || 'Customer'} (${context.customer.sukiTier || 'Regular'}${context.customer.stoveType ? ` • ${context.customer.stoveType}` : ''}${context.customer.familySize ? ` • ${context.customer.familySize}` : ''} • ${context.customer.orders.length} orders)`
      : null;

    const result: ChatbotSimulationResult = {
      topic: generated.topic,
      confidence: generated.confidence,
      shouldEscalate: generated.shouldEscalate,
      escalationReason: generated.escalationReason,
      aiReasoning: generated.aiReasoning,
      draftReply: finalDraft,
      buyerNeeds: generated.buyerNeeds,
      recommendedPicks: generated.recommendedPicks,
      orderDraft: generated.orderDraft,
      matchedProducts: context.matchedProducts,
      matchedFaqs: context.matchedFaqs,
      customerSummary,
      hasOverdueLayaway: Boolean(context.customer?.hasOverdueLayaway),
      detectedLifeNotes: generated.detectedLifeNotes,
      customerQuestions: generated.customerQuestions,
      aboutPending: generated.aboutPending,
      escalationKind,
      pendingHandoff: nextPending,
      assuranceLines,
      silentNudge,
      answerCheck: simCheck.answerCheck,
      checkerBlocked: simCheck.checkerBlocked,
      outboundPhotos: simCheck.checkerBlocked ? [] : initialOutboundPhotos,
    };

    return NextResponse.json(result);
  } catch (err) {
    const status = err instanceof ChatbotError ? err.status : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status }
    );
  }
}
