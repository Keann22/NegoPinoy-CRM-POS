import type { SupabaseClient } from '@supabase/supabase-js';
import type { GeneratedChatbotReply } from '@/lib/services/chatbot/chatbot-reply-engine';
import { isHappyOrderReceivedCaption } from '@/lib/services/chatbot/chatbot-closing-classifier';
import { loadSharedCatalogSnapshot } from '@/lib/services/customers/customer-profile-context';
import { HIGH_VISIBILITY_COPILOT_TYPES } from '@/lib/services/chatbot/chatbot-escalation-handoff';
import type {
  CopilotHandoffInstruction,
  MetaTransferReason,
  MessengerAiActionType,
  OrderEditItemsPayload,
  OrderIntakeDraft,
} from '@/types';
import { analyzeMessengerBurst } from './messenger-ai-analyzer';
import { formatThreadForChecker, guardColumnsForNewCard } from './copilot-card-checker';
import { tryMergePendingNewOrderCard } from './copilot-new-order-merge';
import { buildBurstContext, type ReadyMessageBurst } from './messenger-context-builder';
import { persistMessengerAttachment, persistMessengerProofImage } from './messenger-proof-and-autoscan';
import { claimBurstLogs, releaseBurstLogs } from './messenger-scan-claims';
import { COPILOT_ACTION_HINT_RE } from './messenger-thread-context';

const INCOMPLETE_DIRECT_HANDOFF_RE =
  /\b(collect\s+missing|missing\s+delivery|wants?\s+to\s+reserve|pa-?reserve|confirm\s+(?:installment|lay-?away|payment|which))\b/i;

/**
 * Only allow direct `new_order` staging (bypassing Copilot's LLM) when the Chatbot
 * resolved leaf variants AND has complete delivery + payment confirmation (not a bare reservation).
 */
export function canDirectStageNewOrder(params: {
  handoff: CopilotHandoffInstruction;
  draft: OrderIntakeDraft | null;
  rawEnabledTypes: MessengerAiActionType[];
  parentIds: Set<string>;
  chatExcerpt: string;
}): boolean {
  const { handoff, draft, rawEnabledTypes, parentIds, chatExcerpt } = params;
  if (!handoff.needed || handoff.intent !== 'new_order') return false;
  if (!rawEnabledTypes.includes('order_edit_items') && !rawEnabledTypes.includes('order_create')) return false;
  if (!draft || draft.items.length === 0) return false;
  if (!draft.items.every((i) => Boolean(i.productId) && !parentIds.has(i.productId!))) return false;
  if (!draft.paymentMethod) return false;
  if (!draft.deliveryAddress || (!draft.receiverPhone && !draft.receiverName)) return false;
  if (INCOMPLETE_DIRECT_HANDOFF_RE.test(handoff.instruction || '')) return false;
  if (/\b(pa-?reserve|reserve\s+po)\b/i.test(chatExcerpt) && !/\b09\d{9}\b/.test(chatExcerpt.replace(/[\s-]/g, ''))) {
    return false;
  }
  return true;
}

export type ChatbotHandoffOutcome =
  | 'skipped_inquiry'
  | 'staged_direct'
  | 'staged_via_analyzer'
  | 'none';

/**
 * Direct Sales Chatbot -> AI Copilot instruction bridge.
 * 1) Pure inquiries (`copilotHandoff.needed === false`, no photo): mark logs analyzed so Copilot doesn't double-scan or emit false positives.
 *    Not when the chatbot's AI failed, or the text has action words (payment, cancel, hold...): those go to case 3.
 * 2) Confirmed `new_order` with resolved variant IDs: stage `pending_confirm` Copilot card directly (zero extra Gemini call).
 * 3) Other intents (payment_proof, edit, hold, cancel, bus, damage): hand the Chatbot's instruction + context to Copilot's analyzer.
 */
export async function handleChatbotCopilotHandoff(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerId: string | null;
    customerName: string | null;
    /** The customer's messages being answered, oldest first, with their real times. */
    customerMessages: ReadyMessageBurst['messages'];
    chatExcerpt: string;
    attachmentUrl: string | null;
    generated: GeneratedChatbotReply;
    transferReason: MetaTransferReason | null;
  }
): Promise<{ outcome: ChatbotHandoffOutcome; stagedActionType?: MessengerAiActionType; stagedActionId?: string }> {
  const { psid, customerMessages, chatExcerpt, attachmentUrl, generated, transferReason } = params;
  const customerLogIds = customerMessages.map((m) => m.id);
  if (customerLogIds.length === 0) return { outcome: 'none' };

  const handoff = generated.copilotHandoff;

  // Case A: Pure inquiry -> mark analyzed to prevent false-positive cards. Only when the chatbot really answered
  // (not its failure fallback) and there's no photo, payment transfer or action word; those go on to Copilot's analyzer.
  const isSafeHappyReceivedPhoto =
    Boolean(attachmentUrl) &&
    generated.topic === 'general_greeting' &&
    !generated.shouldEscalate &&
    !generated.photoGuarded &&
    isHappyOrderReceivedCaption(chatExcerpt, { requireReceivedSignal: true });
  const pureInquiry =
    !handoff.needed &&
    !generated.aiFailed &&
    (!attachmentUrl || isSafeHappyReceivedPhoto) &&
    (transferReason !== 'payment_completed' || isSafeHappyReceivedPhoto) &&
    !COPILOT_ACTION_HINT_RE.test(chatExcerpt);
  if (pureInquiry) {
    const now = new Date().toISOString();
    for (let i = 0; i < customerLogIds.length; i += 200) {
      await supabase
        .from('conversation_logs')
        .update({ ai_analyzed_at: now })
        .in('id', customerLogIds.slice(i, i + 200))
        .is('ai_analyzed_at', null);
    }
    return { outcome: 'skipped_inquiry' };
  }

  // Only proceed if at least one Copilot analyzer rule is enabled.
  const { data: ruleRows } = await supabase
    .from('messenger_ai_action_rules')
    .select('action_type, enabled')
    .eq('enabled', true);
  const rawEnabledTypes = (ruleRows ?? [])
    .map((r) => String(r.action_type) as MessengerAiActionType)
    .filter((t) => t !== 'chatbot_escalation');
  const analyzerEnabledTypes = Array.from(
    new Set(rawEnabledTypes.map((t) => (t === 'order_create' ? 'order_edit_items' : t)))
  );
  if (analyzerEnabledTypes.length === 0) return { outcome: 'none' };

  if (!(await claimBurstLogs(supabase, customerLogIds).catch(() => false))) {
    const recentIso = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const { data: recentCards } = await supabase
      .from('messenger_ai_actions')
      .select('id, action_type, source_log_ids')
      .eq('psid', psid)
      .eq('status', 'pending_confirm')
      .gte('created_at', recentIso)
      .order('created_at', { ascending: false })
      .limit(5);
    const logSet = new Set(customerLogIds);
    const matched =
      (recentCards ?? []).find(
        (r) =>
          HIGH_VISIBILITY_COPILOT_TYPES.has(String(r.action_type || '')) &&
          Array.isArray(r.source_log_ids) &&
          r.source_log_ids.some((lid) => logSet.has(String(lid)))
      ) ??
      (recentCards ?? []).find((r) => HIGH_VISIBILITY_COPILOT_TYPES.has(String(r.action_type || '')));
    if (matched?.id) {
      return {
        outcome: 'staged_via_analyzer',
        stagedActionType: String(matched.action_type) as MessengerAiActionType,
        stagedActionId: String(matched.id),
      };
    }
    return { outcome: 'none' };
  }

  try {
    const catalog = await loadSharedCatalogSnapshot(supabase);
    const parentIds = new Set(catalog.productList.map((p) => p.parent_id).filter((id): id is string => Boolean(id)));
    const draft = generated.orderDraft;

    // Case B: Direct new_order staging when Chatbot already resolved every leaf variant ID and full intake details.
    const canStageDirect = canDirectStageNewOrder({
      handoff,
      draft,
      rawEnabledTypes,
      parentIds,
      chatExcerpt,
    });

    const burst: ReadyMessageBurst = {
      psid,
      logIds: customerLogIds,
      // Real times: the thread context splits "earlier chat" from this burst at the first message.
      messages: customerMessages,
      chatExcerpt: chatExcerpt.slice(0, 1200),
      attachmentUrl,
    };

    const ctx = await buildBurstContext(supabase, burst, catalog, undefined, {
      chatbotHandoffOverride: handoff,
      skipVisualSearch: canStageDirect,
    });

    if (canStageDirect && draft) {
      const paymentType: OrderEditItemsPayload['newOrderPaymentType'] =
        draft.paymentMethod === 'Lay-away' || draft.paymentMethod === 'Full Payment'
          ? draft.paymentMethod
          : 'COD';
      const proposedPayload: OrderEditItemsPayload = {
        kind: 'order_edit_items',
        orderId: null,
        createNewOrder: true,
        newOrderPaymentType: paymentType,
        items: draft.items.map((it) => ({
          op: 'add',
          productId: it.productId,
          productName: it.productName,
          replaceProductId: null,
          replaceProductName: null,
          quantity: Math.max(1, it.quantity),
          unitPrice: it.unitPrice,
          phraseUsed: null,
        })),
        note: [draft.receiverName, draft.receiverPhone, draft.deliveryAddress, draft.note].filter(Boolean).join(' • ') || null,
      };
      const itemsSummary = proposedPayload.items.map((i) => `${i.quantity}x ${i.productName}`).join(', ');
      const summaryTaglish = `Bagong order (from Chatbot): ${itemsSummary}`.slice(0, 160);
      const aiReasoning = `[Sales Chatbot Handoff] ${handoff.instruction || generated.aiReasoning}`.slice(0, 500);
      if (
        await tryMergePendingNewOrderCard(supabase, {
          psid,
          logIds: customerLogIds,
          chatExcerpt: burst.chatExcerpt,
          confidence: generated.confidence,
          proposedPayload,
          summaryTaglish,
          aiReasoning,
        })
      ) {
        return { outcome: 'staged_direct', stagedActionType: 'order_create' };
      }
      const guard = await guardColumnsForNewCard(supabase, {
        psid,
        actionType: 'order_edit_items',
        proposedPayload,
        summaryTaglish,
        chatExcerpt: burst.chatExcerpt,
        recentThread: formatThreadForChecker(ctx.recentThread),
        openOrders: ctx.openOrders,
      });
      const { data: insDirect, error: insErr } = await supabase
        .from('messenger_ai_actions')
        .insert({
          psid,
          customer_id: ctx.customer.id ?? params.customerId,
          customer_name: ctx.customer.fullName ?? params.customerName,
          order_id: null,
          source_log_ids: customerLogIds,
          chat_excerpt: burst.chatExcerpt,
          attachment_url: attachmentUrl,
          action_type: 'order_edit_items',
          execution_mode: 'stage_confirm',
          confidence: generated.confidence,
          ambiguous_order: false,
          ai_reasoning: aiReasoning,
          summary_taglish: summaryTaglish,
          draft_reply: generated.draftReply,
          before_snapshot: {},
          proposed_payload: proposedPayload,
          open_orders_snapshot: ctx.openOrders,
          status: 'pending_confirm',
          assignee_ids: ctx.assigneeIds,
          assignee_name: ctx.assigneeName,
          ...guard,
        })
        .select('id')
        .single();
      if (insErr) throw insErr;
      return {
        outcome: 'staged_direct',
        stagedActionType: 'order_create',
        stagedActionId: insDirect?.id ? String(insDirect.id) : undefined,
      };
    }

    // Case C: Complex CRM action or ambiguous photo -> run Copilot analyzer with Chatbot's instruction in context.
    const result = await analyzeMessengerBurst(ctx, analyzerEnabledTypes, { supabase });
    const emptyPay =
      result.actionType === 'payment_proof' &&
      result.proposedPayload?.kind === 'payment_proof' &&
      result.proposedPayload.totalAmount <= 0 &&
      !result.proposedPayload.referenceNumber;

    if (result.actionType === 'none' || !result.proposedPayload || emptyPay) {
      return { outcome: 'none' };
    }

    if (
      result.actionType === 'order_edit_items' &&
      result.proposedPayload.kind === 'order_edit_items' &&
      (result.proposedPayload.createNewOrder || !result.proposedPayload.orderId) &&
      (await tryMergePendingNewOrderCard(supabase, {
        psid,
        logIds: customerLogIds,
        chatExcerpt: burst.chatExcerpt,
        confidence: result.confidence,
        proposedPayload: result.proposedPayload,
        summaryTaglish: result.summaryTaglish,
        aiReasoning: result.aiReasoning,
      }))
    ) {
      return { outcome: 'staged_via_analyzer', stagedActionType: 'order_edit_items' };
    }

    const archivedAttachmentUrl =
      result.actionType === 'payment_proof' && attachmentUrl
        ? await persistMessengerProofImage(supabase, attachmentUrl, psid)
        : result.actionType === 'damage_or_complaint' && attachmentUrl
          ? await persistMessengerAttachment(supabase, attachmentUrl, psid, 'customer-returns', 'messenger-ai')
          : attachmentUrl;

    const ordersSnapshot =
      result.actionType === 'damage_or_complaint' || result.actionType === 'waiting_prompt_reply'
        ? [...ctx.openOrders, ...ctx.recentClosedOrders]
        : ctx.openOrders;

    const guard = await guardColumnsForNewCard(supabase, {
      psid,
      actionType: result.actionType,
      proposedPayload: result.proposedPayload,
      summaryTaglish: result.summaryTaglish,
      chatExcerpt: burst.chatExcerpt,
      recentThread: formatThreadForChecker(ctx.recentThread),
      openOrders: ordersSnapshot,
    });
    const { data: insAnalyzer, error: insErr } = await supabase
      .from('messenger_ai_actions')
      .insert({
        psid,
        customer_id: ctx.customer.id ?? params.customerId,
        customer_name: ctx.customer.fullName ?? params.customerName,
        order_id: result.orderId,
        source_log_ids: customerLogIds,
        chat_excerpt: burst.chatExcerpt,
        attachment_url: archivedAttachmentUrl,
        action_type: result.actionType,
        execution_mode: 'stage_confirm',
        confidence: result.confidence,
        ambiguous_order: result.ambiguousOrder,
        ai_reasoning: result.aiReasoning,
        summary_taglish: result.summaryTaglish,
        draft_reply: result.draftReply ?? generated.draftReply,
        before_snapshot: {},
        proposed_payload: result.proposedPayload,
        open_orders_snapshot: ordersSnapshot,
        status: 'pending_confirm',
        assignee_ids: ctx.assigneeIds,
        assignee_name: ctx.assigneeName,
        ...guard,
      })
      .select('id')
      .single();
    if (insErr) throw insErr;
    return {
      outcome: 'staged_via_analyzer',
      stagedActionType: result.actionType,
      stagedActionId: insAnalyzer?.id ? String(insAnalyzer.id) : undefined,
    };
  } catch (err) {
    await releaseBurstLogs(supabase, customerLogIds, false).catch(() => undefined);
    throw err;
  }
}
