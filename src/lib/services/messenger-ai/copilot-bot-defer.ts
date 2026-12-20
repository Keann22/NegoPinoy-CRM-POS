import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyMetaThread,
  computeActiveHumanPause,
  isExplicitSessionPause,
  type ThreadLogRow,
} from '@/lib/services/chatbot/meta-thread-state';
import type { ReadyMessageBurst } from './messenger-context-builder';

export const COPILOT_BOT_DEFER_WINDOW_SECONDS = 300;

/**
 * Option A (Mixed): defer fresh (<5m) bot-owned bursts so Sales Chatbot reads first
 * and passes its handoff/action to Copilot. Human-taken-over chats, catch-up bursts,
 * paused bot sessions, and bursts older than 5m run through Copilot immediately.
 */
export function shouldDeferBurstForChatbot(params: {
  chatbotActive: boolean;
  onlyAfterMetaTransfer: boolean;
  isCatchup: boolean;
  newestMsgAtIso: string;
  hasUnprocessedChatbotLog: boolean;
  threadIsHumanOwned: boolean;
  hasMetaTransfer: boolean;
  sessionBotPaused: boolean;
  sessionPausedUntilIso: string | null;
  sessionPausedReason?: string | null;
  nowMs?: number;
}): boolean {
  if (!params.chatbotActive || params.isCatchup || !params.hasUnprocessedChatbotLog) return false;
  const nowMs = params.nowMs ?? Date.now();
  if (
    params.threadIsHumanOwned ||
    isExplicitSessionPause({
      botPaused: params.sessionBotPaused,
      pausedUntil: params.sessionPausedUntilIso,
      pausedReason: params.sessionPausedReason,
      nowMs,
    })
  ) {
    return false;
  }
  if (params.onlyAfterMetaTransfer && !params.hasMetaTransfer) return false;
  const newestMs = Date.parse(params.newestMsgAtIso);
  if (!Number.isFinite(newestMs)) return false;
  return nowMs - newestMs < COPILOT_BOT_DEFER_WINDOW_SECONDS * 1000;
}

export async function filterDeferredBotBursts<
  T extends ReadyMessageBurst & { sortMs: number; isCatchup?: boolean }
>(supabase: SupabaseClient, candidates: T[]): Promise<T[]> {
  if (candidates.length === 0) return candidates;

  const { data: settingsRow } = await supabase
    .from('chatbot_settings')
    .select('shadow_scan_enabled, auto_send_enabled, only_after_meta_transfer, human_pause_hours')
    .eq('id', 1)
    .maybeSingle();

  const chatbotActive = Boolean(settingsRow?.shadow_scan_enabled || settingsRow?.auto_send_enabled);
  if (!chatbotActive) return candidates;

  const onlyAfterMetaTransfer = settingsRow?.only_after_meta_transfer !== false;
  const humanPauseHours = Number(settingsRow?.human_pause_hours ?? 12);
  const nowMs = Date.now();
  const deferCutoffMs = COPILOT_BOT_DEFER_WINDOW_SECONDS * 1000;

  const freshCandidates = candidates.filter((c) => {
    if (c.isCatchup || c.messages.length === 0) return false;
    const newestMs = Date.parse(c.messages[c.messages.length - 1].createdAt);
    return Number.isFinite(newestMs) && nowMs - newestMs < deferCutoffMs;
  });
  if (freshCandidates.length === 0) return candidates;

  const freshPsids = Array.from(new Set(freshCandidates.map((c) => c.psid)));
  const freshLogIds = Array.from(new Set(freshCandidates.flatMap((c) => c.logIds)));
  const threadSinceIso = new Date(nowMs - Math.max(24, humanPauseHours * 2) * 3_600_000).toISOString();

  const [{ data: logStateRows }, { data: sessionRows }, { data: threadRows }] = await Promise.all([
    freshLogIds.length
      ? supabase
          .from('conversation_logs')
          .select('id, chatbot_processed_at')
          .in('id', freshLogIds)
      : Promise.resolve({ data: [] }),
    supabase
      .from('chatbot_sessions')
      .select('psid, bot_paused, paused_until, paused_reason')
      .in('psid', freshPsids),
    supabase
      .from('conversation_logs')
      .select('id, customer_psid, sender_type, message_text, created_at, metadata')
      .in('customer_psid', freshPsids)
      .gte('created_at', threadSinceIso)
      .order('created_at', { ascending: true })
      .limit(freshPsids.length * 40),
  ]);

  const unprocLogSet = new Set(
    (logStateRows ?? [])
      .filter((r) => !r.chatbot_processed_at)
      .map((r) => String(r.id))
  );
  const sessionByPsid = new Map(
    (sessionRows ?? []).map((s) => [String(s.psid), s])
  );
  const logsByPsid = new Map<string, ThreadLogRow[]>();
  for (const row of threadRows ?? []) {
    const p = String(row.customer_psid || '');
    if (!p) continue;
    const list = logsByPsid.get(p) ?? [];
    list.push({
      id: String(row.id),
      sender_type: String(row.sender_type || ''),
      message_text: row.message_text ? String(row.message_text) : null,
      created_at: String(row.created_at),
      metadata: (row.metadata && typeof row.metadata === 'object' ? row.metadata : null) as Record<string, unknown> | null,
    });
    logsByPsid.set(p, list);
  }

  const deferredPsids = new Set<string>();
  for (const c of freshCandidates) {
    const sess = sessionByPsid.get(c.psid);
    const pausedReason = typeof sess?.paused_reason === 'string' ? sess.paused_reason : null;
    const cls = classifyMetaThread(logsByPsid.get(c.psid) ?? []);
    const humanPause = computeActiveHumanPause({
      cls,
      humanPauseHours,
      manualResumeReason: pausedReason,
      sessionPausedUntil: sess?.paused_until ?? null,
      nowMs,
    });
    const defer = shouldDeferBurstForChatbot({
      chatbotActive,
      onlyAfterMetaTransfer,
      isCatchup: Boolean(c.isCatchup),
      newestMsgAtIso: c.messages[c.messages.length - 1].createdAt,
      hasUnprocessedChatbotLog: c.logIds.some((id) => unprocLogSet.has(id)),
      threadIsHumanOwned: humanPause.active,
      hasMetaTransfer: cls.state === 'transferred_to_us' || Boolean(cls.transferAt),
      sessionBotPaused: Boolean(sess?.bot_paused),
      sessionPausedUntilIso: sess?.paused_until ? String(sess.paused_until) : null,
      sessionPausedReason: pausedReason,
      nowMs,
    });
    if (defer) deferredPsids.add(c.psid);
  }

  return candidates.filter((c) => !deferredPsids.has(c.psid));
}
