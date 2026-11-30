import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BuyerNeedsMemory,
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
