import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BuyerNeedsMemory,
  ChatbotCheckerStats7d,
  ChatbotDashboardData,
  ChatbotReply,
  ChatbotTopicAccuracy,
  ChatbotVerdict,
} from '@/types';
import { countTodayCheckerAiCalls, estimateCheckerCostPhp } from './chatbot-answer-checker';
import { ChatbotError, saveVerifiedFaq } from './chatbot-knowledge-service';
import { loadChatbotSettingsAndRules, mapReplyRow } from './chatbot-settings-service';
import { getMessengerDeliveryStatus } from './messenger-send-service';

const PHT_OFFSET_MS = 8 * 60 * 60 * 1000;

export function startOfTodayPhtIso(): string {
  const nowPht = new Date(Date.now() + PHT_OFFSET_MS);
  const y = nowPht.getUTCFullYear();
  const m = String(nowPht.getUTCMonth() + 1).padStart(2, '0');
  const d = String(nowPht.getUTCDate()).padStart(2, '0');
  return new Date(`${y}-${m}-${d}T00:00:00+08:00`).toISOString();
}

export async function countTodayAiCalls(supabase: SupabaseClient): Promise<number> {
  const todayIso = startOfTodayPhtIso();
  const [repliesRes, commentsRes, followupsRes] = await Promise.all([
    supabase.from('chatbot_replies').select('id', { count: 'exact', head: true }).gte('created_at', todayIso),
    supabase.from('pancake_post_comments').select('id', { count: 'exact', head: true }).gte('ai_generated_at', todayIso),
    supabase
      .from('chat_followups')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', todayIso)
      .neq('draft', ''),
  ]);
  return Number(repliesRes.count || 0) + Number(commentsRes.count || 0) + Number(followupsRes.count || 0);
}

async function loadCheckerStats7d(
  supabase: SupabaseClient,
  sevenDaysAgoIso: string
): Promise<ChatbotCheckerStats7d> {
  const stats: ChatbotCheckerStats7d = {
    checkedCount: 0,
    heldCount: 0,
    fixCount: 0,
    okCount: 0,
    aiCallsCount: 0,
    tokensIn: 0,
    tokensOut: 0,
    estimatedCostPhp: 0,
  };
  const pageSize = 1000;
  for (let page = 0; page < 20; page++) {
    const from = page * pageSize;
    const { data, error } = await supabase
      .from('chatbot_replies')
      .select('checker_verdict, checker_source, checker_tokens_in, checker_tokens_out')
      .gte('created_at', sevenDaysAgoIso)
      .not('checker_source', 'is', null)
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = data || [];
    for (const row of rows) {
      if (row.checker_source !== 'skipped') stats.checkedCount++;
      if (row.checker_verdict === 'hold') stats.heldCount++;
      else if (row.checker_verdict === 'fix') stats.fixCount++;
      else if (row.checker_verdict === 'ok') stats.okCount++;
      if (row.checker_source === 'rules+ai' || row.checker_source === 'ai_error') stats.aiCallsCount++;
      stats.tokensIn += Number(row.checker_tokens_in || 0);
      stats.tokensOut += Number(row.checker_tokens_out || 0);
    }
    if (rows.length < pageSize) break;
  }
  stats.estimatedCostPhp = estimateCheckerCostPhp(stats.tokensIn, stats.tokensOut);
  stats.todayAiCallsCount = await countTodayCheckerAiCalls(supabase).catch(() => 0);
  return stats;
}

export async function getChatbotDashboardData(supabase: SupabaseClient): Promise<ChatbotDashboardData> {
  const sevenDaysAgoIso = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  const [{ settings, rules }, repliesRes, statsRes, todayAiCallCount, checkerStats7d] = await Promise.all([
    loadChatbotSettingsAndRules(supabase),
    supabase.from('chatbot_replies').select('*').order('created_at', { ascending: false }).limit(80),
    supabase.from('chatbot_replies').select('topic, verdict').not('verdict', 'is', null).limit(2000),
    countTodayAiCalls(supabase),
    loadCheckerStats7d(supabase, sevenDaysAgoIso),
  ]);
  if (repliesRes.error) throw repliesRes.error;

  const counts = new Map<string, { total: number; good: number; edited: number; wrong: number }>();
  for (const r of statsRes.data || []) {
    const t = String(r.topic);
    const curr = counts.get(t) || { total: 0, good: 0, edited: 0, wrong: 0 };
    curr.total++;
    if (r.verdict === 'good') curr.good++;
    else if (r.verdict === 'edited') curr.edited++;
    else if (r.verdict === 'wrong') curr.wrong++;
    counts.set(t, curr);
  }

  const accuracyByTopic: ChatbotTopicAccuracy[] = rules.map((rule) => {
    const c = counts.get(rule.topic) || { total: 0, good: 0, edited: 0, wrong: 0 };
    return {
      topic: rule.topic,
      label: rule.label,
      mode: rule.mode,
      totalReviewed: c.total,
      goodCount: c.good,
      editedCount: c.edited,
      wrongCount: c.wrong,
      accuracyPct: c.total > 0 ? Math.round((c.good / c.total) * 100) : null,
    };
  });

  return {
    settings,
    rules,
    replies: (repliesRes.data || []).map((r) => mapReplyRow(r as Record<string, unknown>)),
    accuracyByTopic,
    todayAiCallCount,
    deliveryStatus: getMessengerDeliveryStatus(),
    checkerStats7d,
  };
}

export async function getLatestDraftForPsid(
  supabase: SupabaseClient,
  psid: string
): Promise<{
  reply: ChatbotReply | null;
  session: {
    botPaused: boolean;
    pausedUntil: string | null;
    pausedReason: string | null;
    buyerNeeds: BuyerNeedsMemory;
    metaThreadState: string;
  } | null;
}> {
  const [replyRes, sessRes] = await Promise.all([
    supabase
      .from('chatbot_replies')
      .select('*')
      .eq('psid', psid)
      .in('status', ['draft', 'copied', 'escalated'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('chatbot_sessions')
      .select('bot_paused, paused_until, paused_reason, buyer_needs_json, meta_thread_state')
      .eq('psid', psid)
      .maybeSingle(),
  ]);

  return {
    reply: replyRes.data ? mapReplyRow(replyRes.data as Record<string, unknown>) : null,
    session: sessRes.data
      ? {
          botPaused: Boolean(sessRes.data.bot_paused),
          pausedUntil: sessRes.data.paused_until ? String(sessRes.data.paused_until) : null,
          pausedReason: sessRes.data.paused_reason ? String(sessRes.data.paused_reason) : null,
          buyerNeeds: (sessRes.data.buyer_needs_json as BuyerNeedsMemory) || {},
          metaThreadState: String(sessRes.data.meta_thread_state || 'idle'),
        }
      : null,
  };
}

export async function reviewChatbotReply(
  supabase: SupabaseClient,
  input: {
    replyId: string;
    verdict: ChatbotVerdict;
    editedReply?: string | null;
    reviewNote?: string | null;
    saveAsFaq?: boolean;
    saveAsExample?: boolean;
    callerName: string;
  }
): Promise<ChatbotReply> {
  const { data: existing, error } = await supabase
    .from('chatbot_replies')
    .select('*')
    .eq('id', input.replyId)
    .single();
  if (error || !existing) throw new ChatbotError('Draft not found.', 404);

  const finalAnswer = (input.editedReply || String(existing.draft_reply || '')).trim();
  const { data: updated, error: updErr } = await supabase
    .from('chatbot_replies')
    .update({
      verdict: input.verdict,
      edited_reply: input.editedReply?.trim() || null,
      review_note: input.reviewNote?.trim() || null,
      reviewed_by_name: input.callerName,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', input.replyId)
    .select('*')
    .single();
  if (updErr) throw updErr;

  if (input.saveAsFaq && finalAnswer) {
    await saveVerifiedFaq(supabase, {
      question: String(existing.customer_message_excerpt || '').slice(0, 400),
      answer: finalAnswer,
    });
  }

  if (input.saveAsExample && finalAnswer) {
    const { data: sRow } = await supabase
      .from('chatbot_settings')
      .select('example_dialogues_json')
      .eq('id', 1)
      .single();
    const list = Array.isArray(sRow?.example_dialogues_json) ? [...sRow.example_dialogues_json] : [];
    list.unshift({
      label: `Staff Verified (${String(existing.topic)})`,
      customer: String(existing.customer_message_excerpt || '').slice(0, 260),
      idealReply: finalAnswer,
    });
    await supabase
      .from('chatbot_settings')
      .update({
        example_dialogues_json: list.slice(0, 12),
        updated_at: new Date().toISOString(),
        updated_by_name: input.callerName,
      })
      .eq('id', 1);
  }

  return mapReplyRow(updated as Record<string, unknown>);
}
