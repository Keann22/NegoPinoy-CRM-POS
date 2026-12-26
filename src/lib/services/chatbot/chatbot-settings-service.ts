import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AnswerCheckerMode,
  AnswerCheckerSource,
  AnswerCheckerVerdict,
  AnswerProblem,
  BuyerNeedsMemory,
  ChatbotHandoffMeta,
  ChatbotReply,
  ChatbotReplyStatus,
  ChatbotSettings,
  ChatbotTopic,
  ChatbotTopicRule,
  ChatbotVerdict,
  MatchedFaqItem,
  MatchedProductContext,
  MetaTransferReason,
  OrderIntakeDraft,
  PersonaExampleDialogue,
  ProbingPlaybook,
  ProbingStyle,
  RecommendedPick,
} from '@/types';
import { normalizeStaffNonWorkingDays } from '@/lib/chatbot/staff-schedule';
import { DEFAULT_ESCALATION_HANDOFF_MESSAGE } from './chatbot-escalation-handoff';

export function mapSettingsRow(r: Record<string, unknown>): ChatbotSettings {
  return {
    id: Number(r.id || 1),
    autoSendEnabled: Boolean(r.auto_send_enabled),
    shadowScanEnabled: Boolean(r.shadow_scan_enabled),
    onlyAfterMetaTransfer: r.only_after_meta_transfer !== false,
    quietWindowSeconds: Number(r.quiet_window_seconds ?? 30),
    humanPauseHours: Number(r.human_pause_hours ?? 12),
    maxDailyAiCalls: Number(r.max_daily_ai_calls ?? 300),
    lastAutoScanAt: r.last_auto_scan_at ? String(r.last_auto_scan_at) : null,
    lastFollowupScanAt: r.last_followup_scan_at ? String(r.last_followup_scan_at) : null,
    preorderLeadTimeNote: String(r.preorder_lead_time_note || 'Available po! Usually 2-3 days processing bago ma-ship.'),
    storePolicyPrompt: String(r.store_policy_prompt || ''),
    personaName: String(r.persona_name || 'Negosyanteng Pinoy'),
    defaultHonorific: String(r.default_honorific || "Ma'am/Sir"),
    personaVoicePrompt: String(r.persona_voice_prompt || ''),
    probingStyle: (['smart_hybrid', 'probe_first', 'direct_recommend'].includes(String(r.probing_style))
      ? String(r.probing_style)
      : 'smart_hybrid') as ProbingStyle,
    maxQuestionsPerTurn: Math.min(3, Math.max(1, Number(r.max_questions_per_turn ?? 2))),
    probingPlaybooks: Array.isArray(r.probing_playbooks_json)
      ? (r.probing_playbooks_json as ProbingPlaybook[])
      : [],
    exampleDialogues: Array.isArray(r.example_dialogues_json)
      ? (r.example_dialogues_json as PersonaExampleDialogue[])
      : [],
    escalationHandoffSendEnabled: r.escalation_handoff_send_enabled !== false,
    escalationHandoffMessage: String(r.escalation_handoff_message || DEFAULT_ESCALATION_HANDOFF_MESSAGE),
    escalationTelegramEnabled: Boolean(r.escalation_telegram_enabled),
    escalateDraftOnlyTopics: r.escalate_draft_only_topics !== false,
    commentAiEnabled: r.comment_ai_enabled !== false,
    commentAutoReplyPublic: Boolean(r.comment_auto_reply_public),
    commentAutoSendPm: Boolean(r.comment_auto_send_pm),
    commentMinConfidence: Number(r.comment_min_confidence ?? 0.8),
    followupAutoSendEnabled: Boolean(r.followup_auto_send_enabled),
    followupStage3Enabled: r.followup_stage3_enabled !== false,
    followupIncludeProductPhoto: r.followup_include_product_photo !== false,
    shopLinksEnabled: r.shop_links_enabled !== false,
    shopAutoCreateSukiCod: Boolean(r.shop_auto_create_suki_cod),
    shopBaseUrl: r.shop_base_url ? String(r.shop_base_url) : null,
    answerCheckerMode: (['off', 'shadow', 'enforce'].includes(String(r.answer_checker_mode))
      ? String(r.answer_checker_mode)
      : 'shadow') as AnswerCheckerMode,
    answerCheckerDailyCap: Math.max(10, Math.min(2000, Number(r.answer_checker_daily_cap ?? 300))),
    staffOffSundays: r.staff_off_sundays !== false,
    staffNonWorkingDays: normalizeStaffNonWorkingDays(r.staff_non_working_days_json),
    offDayEscalationMessage: String(r.off_day_escalation_message || ''),
    updatedAt: String(r.updated_at || new Date().toISOString()),
    updatedByName: r.updated_by_name ? String(r.updated_by_name) : null,
  };
}

export function mapRuleRow(r: Record<string, unknown>): ChatbotTopicRule {
  return {
    topic: String(r.topic) as ChatbotTopic,
    label: String(r.label || r.topic),
    description: String(r.description || ''),
    enabled: Boolean(r.enabled),
    mode: String(r.mode) === 'auto_send' ? 'auto_send' : 'draft_only',
    minConfidence: Number(r.min_confidence ?? 0.8),
    updatedAt: String(r.updated_at || new Date().toISOString()),
    updatedByName: r.updated_by_name ? String(r.updated_by_name) : null,
  };
}

export function mapReplyRow(r: Record<string, unknown>): ChatbotReply {
  return {
    id: String(r.id),
    psid: String(r.psid),
    customerId: r.customer_id ? String(r.customer_id) : null,
    customerName: r.customer_name ? String(r.customer_name) : null,
    sourceLogIds: Array.isArray(r.source_log_ids) ? r.source_log_ids.map(String) : [],
    metaTransferReason: (r.meta_transfer_reason as MetaTransferReason | null) ?? null,
    assignedAgentName: r.assigned_agent_name ? String(r.assigned_agent_name) : null,
    customerMessageExcerpt: String(r.customer_message_excerpt || ''),
    attachmentUrl: r.attachment_url ? String(r.attachment_url) : null,
    topic: String(r.topic) as ChatbotTopic,
    confidence: Number(r.confidence ?? 0.5),
    shouldEscalate: Boolean(r.should_escalate),
    escalationReason: r.escalation_reason ? String(r.escalation_reason) : null,
    aiReasoning: r.ai_reasoning ? String(r.ai_reasoning) : null,
    draftReply: String(r.draft_reply || ''),
    matchedProducts: Array.isArray(r.matched_products_json)
      ? (r.matched_products_json as MatchedProductContext[])
      : [],
    matchedFaqs: Array.isArray(r.matched_faqs_json) ? (r.matched_faqs_json as MatchedFaqItem[]) : [],
    recommendedPicks: Array.isArray(r.recommended_picks_json)
      ? (r.recommended_picks_json as RecommendedPick[])
      : [],
    buyerNeedsSnapshot: (r.buyer_needs_snapshot as BuyerNeedsMemory) || {},
    orderDraft: (r.order_draft_json as OrderIntakeDraft | null) ?? null,
    createdOrderId: r.created_order_id ? String(r.created_order_id) : null,
    status: String(r.status) as ChatbotReplyStatus,
    actualStaffReply: r.actual_staff_reply ? String(r.actual_staff_reply) : null,
    actualStaffReplyAt: r.actual_staff_reply_at ? String(r.actual_staff_reply_at) : null,
    verdict: (r.verdict as ChatbotVerdict | null) ?? null,
    editedReply: r.edited_reply ? String(r.edited_reply) : null,
    reviewNote: r.review_note ? String(r.review_note) : null,
    reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    deliveryError: r.delivery_error ? String(r.delivery_error) : null,
    fbMid: r.fb_mid ? String(r.fb_mid) : null,
    handoffSentAt: r.handoff_sent_at ? String(r.handoff_sent_at) : null,
    handoffMeta: (r.handoff_meta as ChatbotHandoffMeta | null) ?? null,
    checkerVerdict: (['ok', 'fix', 'hold'].includes(String(r.checker_verdict))
      ? String(r.checker_verdict)
      : null) as AnswerCheckerVerdict | null,
    checkerProblems: Array.isArray(r.checker_problems) ? (r.checker_problems as AnswerProblem[]) : null,
    checkerSource: (['rules_only', 'rules+ai', 'ai_error', 'skipped'].includes(String(r.checker_source))
      ? String(r.checker_source)
      : null) as AnswerCheckerSource | null,
    checkerBlocked: Boolean(r.checker_blocked),
    checkerTokensIn: r.checker_tokens_in != null ? Number(r.checker_tokens_in) : null,
    checkerTokensOut: r.checker_tokens_out != null ? Number(r.checker_tokens_out) : null,
    createdAt: String(r.created_at),
  };
}

export async function loadChatbotSettingsAndRules(
  supabase: SupabaseClient
): Promise<{ settings: ChatbotSettings; rules: ChatbotTopicRule[] }> {
  const [settingsRes, rulesRes] = await Promise.all([
    supabase.from('chatbot_settings').select('*').eq('id', 1).single(),
    supabase.from('chatbot_topic_rules').select('*').order('topic'),
  ]);
  if (settingsRes.error) throw settingsRes.error;
  if (rulesRes.error) throw rulesRes.error;

  return {
    settings: mapSettingsRow(settingsRes.data as Record<string, unknown>),
    rules: (rulesRes.data || []).map((r) => mapRuleRow(r as Record<string, unknown>)),
  };
}

export async function updateChatbotSettings(
  supabase: SupabaseClient,
  patch: Partial<ChatbotSettings>,
  actorName: string
): Promise<ChatbotSettings> {
  const dbPatch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    updated_by_name: actorName,
  };
  if (typeof patch.autoSendEnabled === 'boolean') dbPatch.auto_send_enabled = patch.autoSendEnabled;
  if (typeof patch.shadowScanEnabled === 'boolean') dbPatch.shadow_scan_enabled = patch.shadowScanEnabled;
  if (typeof patch.onlyAfterMetaTransfer === 'boolean') dbPatch.only_after_meta_transfer = patch.onlyAfterMetaTransfer;
  if (typeof patch.quietWindowSeconds === 'number') dbPatch.quiet_window_seconds = Math.max(5, Math.min(300, patch.quietWindowSeconds));
  if (typeof patch.humanPauseHours === 'number') dbPatch.human_pause_hours = Math.max(1, Math.min(72, patch.humanPauseHours));
  if (typeof patch.maxDailyAiCalls === 'number') dbPatch.max_daily_ai_calls = Math.max(10, Math.min(2000, patch.maxDailyAiCalls));
  if (typeof patch.preorderLeadTimeNote === 'string') dbPatch.preorder_lead_time_note = patch.preorderLeadTimeNote.trim();
  if (typeof patch.storePolicyPrompt === 'string') dbPatch.store_policy_prompt = patch.storePolicyPrompt.trim();
  if (typeof patch.personaName === 'string') dbPatch.persona_name = patch.personaName.trim() || 'Negosyanteng Pinoy';
  if (typeof patch.defaultHonorific === 'string') dbPatch.default_honorific = patch.defaultHonorific.trim() || "Ma'am/Sir";
  if (typeof patch.personaVoicePrompt === 'string') dbPatch.persona_voice_prompt = patch.personaVoicePrompt.trim();
  if (patch.probingStyle) dbPatch.probing_style = patch.probingStyle;
  if (typeof patch.maxQuestionsPerTurn === 'number') dbPatch.max_questions_per_turn = Math.max(1, Math.min(3, patch.maxQuestionsPerTurn));
  if (Array.isArray(patch.probingPlaybooks)) dbPatch.probing_playbooks_json = patch.probingPlaybooks;
  if (Array.isArray(patch.exampleDialogues)) dbPatch.example_dialogues_json = patch.exampleDialogues;
  if (typeof patch.escalationHandoffSendEnabled === 'boolean') {
    dbPatch.escalation_handoff_send_enabled = patch.escalationHandoffSendEnabled;
  }
  if (typeof patch.escalationHandoffMessage === 'string') {
    const cleaned = patch.escalationHandoffMessage.trim().slice(0, 1000);
    dbPatch.escalation_handoff_message = cleaned || DEFAULT_ESCALATION_HANDOFF_MESSAGE;
  }
  if (typeof patch.escalationTelegramEnabled === 'boolean') {
    dbPatch.escalation_telegram_enabled = patch.escalationTelegramEnabled;
  }
  if (typeof patch.escalateDraftOnlyTopics === 'boolean') {
    dbPatch.escalate_draft_only_topics = patch.escalateDraftOnlyTopics;
  }
  if (typeof patch.commentAiEnabled === 'boolean') {
    dbPatch.comment_ai_enabled = patch.commentAiEnabled;
  }
  if (typeof patch.commentAutoReplyPublic === 'boolean') {
    dbPatch.comment_auto_reply_public = patch.commentAutoReplyPublic;
  }
  if (typeof patch.commentAutoSendPm === 'boolean') {
    dbPatch.comment_auto_send_pm = patch.commentAutoSendPm;
  }
  if (typeof patch.commentMinConfidence === 'number') {
    dbPatch.comment_min_confidence = Math.max(0.5, Math.min(0.99, patch.commentMinConfidence));
  }
  if (typeof patch.followupAutoSendEnabled === 'boolean') {
    dbPatch.followup_auto_send_enabled = patch.followupAutoSendEnabled;
  }
  if (typeof patch.followupStage3Enabled === 'boolean') {
    dbPatch.followup_stage3_enabled = patch.followupStage3Enabled;
  }
  if (typeof patch.followupIncludeProductPhoto === 'boolean') {
    dbPatch.followup_include_product_photo = patch.followupIncludeProductPhoto;
  }
  if (typeof patch.shopLinksEnabled === 'boolean') {
    dbPatch.shop_links_enabled = patch.shopLinksEnabled;
  }
  if (typeof patch.shopAutoCreateSukiCod === 'boolean') {
    dbPatch.shop_auto_create_suki_cod = patch.shopAutoCreateSukiCod;
  }
  if (patch.shopBaseUrl !== undefined) {
    dbPatch.shop_base_url = patch.shopBaseUrl ? patch.shopBaseUrl.trim() : null;
  }
  if (patch.answerCheckerMode === 'off' || patch.answerCheckerMode === 'shadow' || patch.answerCheckerMode === 'enforce') {
    dbPatch.answer_checker_mode = patch.answerCheckerMode;
  }
  if (typeof patch.answerCheckerDailyCap === 'number') {
    dbPatch.answer_checker_daily_cap = Math.max(10, Math.min(2000, Math.round(patch.answerCheckerDailyCap)));
  }
  if (typeof patch.staffOffSundays === 'boolean') {
    dbPatch.staff_off_sundays = patch.staffOffSundays;
  }
  if (Array.isArray(patch.staffNonWorkingDays)) {
    dbPatch.staff_non_working_days_json = normalizeStaffNonWorkingDays(patch.staffNonWorkingDays);
  }
  if (typeof patch.offDayEscalationMessage === 'string') {
    dbPatch.off_day_escalation_message = patch.offDayEscalationMessage.trim().slice(0, 1000);
  }

  const { data, error } = await supabase
    .from('chatbot_settings')
    .update(dbPatch)
    .eq('id', 1)
    .select('*')
    .single();
  if (error) throw error;
  return mapSettingsRow(data as Record<string, unknown>);
}

export async function updateChatbotTopicRule(
  supabase: SupabaseClient,
  topic: ChatbotTopic,
  patch: { enabled?: boolean; mode?: 'draft_only' | 'auto_send'; minConfidence?: number },
  actorName: string
): Promise<ChatbotTopicRule> {
  const dbPatch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    updated_by_name: actorName,
  };
  if (typeof patch.enabled === 'boolean') dbPatch.enabled = patch.enabled;
  if (patch.mode === 'draft_only' || patch.mode === 'auto_send') dbPatch.mode = patch.mode;
  if (typeof patch.minConfidence === 'number') dbPatch.min_confidence = Math.max(0.5, Math.min(0.99, patch.minConfidence));

  const { data, error } = await supabase
    .from('chatbot_topic_rules')
    .update(dbPatch)
    .eq('topic', topic)
    .select('*')
    .single();
  if (error) throw error;
  return mapRuleRow(data as Record<string, unknown>);
}
