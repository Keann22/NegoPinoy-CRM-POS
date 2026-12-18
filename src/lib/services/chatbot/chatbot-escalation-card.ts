import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ChatbotEscalationPayload,
  ChatbotHandoffMeta,
  ChatbotReplyStatus,
  ChatbotTopic,
  PendingHandoff,
} from '@/types';
import { loadCustomerOpenOrdersForCopilot } from '@/lib/services/messenger-ai/messenger-card-helpers';
import { people } from '@/lib/services/staff-tasks/task-people';
import type { GeneratedChatbotReply } from './chatbot-reply-engine';
import type { RetrievedChatbotContext } from './chatbot-retrieval-service';
import type { MetaThreadClassification } from './meta-thread-state';

export async function savePendingHandoffSession(
  supabase: SupabaseClient,
  psid: string,
  pending: PendingHandoff | null,
  nowIso: string
): Promise<void> {
  await supabase.from('chatbot_sessions').upsert({
    psid,
    pending_handoff_json: pending,
    updated_at: nowIso,
  });
}

export async function insertBurstReplyRow(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerId: string | null;
    customerName: string | null;
    unprocIds: string[];
    cls: MetaThreadClassification;
    latestCustomerText: string;
    attachmentUrl: string | null;
    generated: GeneratedChatbotReply;
    ctx: RetrievedChatbotContext;
    draftReply: string;
    status: ChatbotReplyStatus;
    shouldEscalate: boolean;
    escalationReason: string | null;
    aiReasoning: string;
    handoffMeta: ChatbotHandoffMeta | null;
  }
): Promise<string> {
  const { generated, ctx } = params;
  const { data, error } = await supabase
    .from('chatbot_replies')
    .insert({
      psid: params.psid,
      customer_id: params.customerId,
      customer_name: params.customerName,
      source_log_ids: params.unprocIds,
      meta_transfer_reason: params.cls.transferReason,
      assigned_agent_name: params.cls.assignedAgentName,
      customer_message_excerpt: params.latestCustomerText.slice(0, 600),
      attachment_url: params.attachmentUrl,
      topic: generated.topic,
      confidence: generated.confidence,
      should_escalate: params.shouldEscalate,
      escalation_reason: params.escalationReason,
      ai_reasoning: params.aiReasoning,
      draft_reply: params.draftReply,
      matched_products_json: ctx.matchedProducts.slice(0, 8),
      matched_faqs_json: ctx.matchedFaqs,
      recommended_picks_json: generated.recommendedPicks,
      buyer_needs_snapshot: generated.buyerNeeds,
      order_draft_json: generated.orderDraft,
      status: params.status,
      ...(params.handoffMeta ? { handoff_meta: params.handoffMeta } : {}),
      checker_verdict: generated.answerCheck?.verdict ?? null,
      checker_problems: generated.answerCheck?.problems ?? null,
      checker_source: generated.answerCheck?.source ?? null,
      checker_blocked: Boolean(generated.checkerBlocked),
      checker_tokens_in: generated.answerCheck?.tokensIn ?? null,
      checker_tokens_out: generated.answerCheck?.tokensOut ?? null,
    })
    .select('id')
    .single();
  if (error) throw error;
  return String(data.id);
}

export async function createOrExtendEscalationCard(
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
  const cutoffIso = new Date(Date.now() - 72 * 3_600_000).toISOString();
  const { data: existingCard } = await supabase
    .from('messenger_ai_actions')
    .select('id, chat_excerpt, ai_reasoning, source_log_ids')
    .eq('psid', params.psid)
    .eq('action_type', 'chatbot_escalation')
    .eq('status', 'pending_confirm')
    .gte('created_at', cutoffIso)
    .limit(1)
    .maybeSingle();

  if (existingCard?.id) {
    const prevExcerpt = typeof existingCard.chat_excerpt === 'string' ? existingCard.chat_excerpt : '';
    const prevReason = typeof existingCard.ai_reasoning === 'string' ? existingCard.ai_reasoning : '';
    const prevIds = Array.isArray(existingCard.source_log_ids) ? existingCard.source_log_ids.map(String) : [];
    const newExcerpt = params.chatExcerpt.trim();
    const newReason = params.escalationReason.trim();
    const patch: Record<string, unknown> = {};

    if (newExcerpt && !prevExcerpt.includes(newExcerpt.slice(0, 80))) {
      patch.chat_excerpt = `${prevExcerpt}${prevExcerpt ? '\n---\n' : ''}${newExcerpt}`.slice(-1200);
    }
    if (newReason && !prevReason.toLowerCase().includes(newReason.toLowerCase())) {
      patch.ai_reasoning = `${prevReason}${prevReason ? '; ' : ''}${newReason}`.slice(0, 500);
    }
    const mergedIds = Array.from(new Set([...prevIds, ...params.sourceLogIds]));
    if (mergedIds.length > prevIds.length) {
      patch.source_log_ids = mergedIds;
    }
    if (Object.keys(patch).length > 0) {
      await supabase.from('messenger_ai_actions').update(patch).eq('id', existingCard.id);
    }
    return String(existingCard.id);
  }

  const custQuery = params.customerId
    ? supabase.from('customers').select('id, assigned_agent_id, assigned_agent_name').eq('id', params.customerId).maybeSingle()
    : supabase.from('customers').select('id, assigned_agent_id, assigned_agent_name').eq('psid', params.psid).maybeSingle();
  const { data: cust } = await custQuery;

  const resolvedCustomerId = params.customerId ?? (cust?.id ? String(cust.id) : null);
  const assigneeId = cust?.assigned_agent_id ? String(cust.assigned_agent_id) : null;
  const assigneeName = cust?.assigned_agent_name ? String(cust.assigned_agent_name) : null;

  const ordersRes = resolvedCustomerId
    ? await loadCustomerOpenOrdersForCopilot(supabase, resolvedCustomerId).catch(() => ({ openOrders: [], salesNames: [] }))
    : { openOrders: [], salesNames: [] };
  const orderSalesName = ordersRes.salesNames[0]?.trim().toLowerCase() || '';
  const staffPeople =
    assigneeId || orderSalesName ? await people(supabase).catch(() => []) : [];
  const crmPerson = assigneeId ? staffPeople.find((p) => p.ids.includes(assigneeId)) : undefined;
  const orderPerson = !crmPerson && orderSalesName
    ? staffPeople.find((p) => p.name.trim().toLowerCase() === orderSalesName)
    : undefined;
  const person = crmPerson || orderPerson;
  const assigneeIds = params.assigneeOverride?.ids.length
    ? params.assigneeOverride.ids
    : person?.ids?.length
      ? person.ids
      : assigneeId
        ? [assigneeId]
        : [];
  const resolvedAssigneeName = params.assigneeOverride?.ids.length
    ? params.assigneeOverride.name
    : person?.name || assigneeName || ordersRes.salesNames[0] || null;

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
