import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessengerAiAction, MessengerAiActionType } from '@/types';
import { isMetaHandoffMessage, isMetaSystemOrNoise } from '@/lib/services/chatbot/meta-thread-state';
import { applyAgentHandBackChoice, hasSensitiveOpenCard } from '@/lib/services/chatbot/chatbot-handback';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import { hasMergedEscalationNote, MERGED_REPLY_HANDLED_TAG } from './copilot-handoff-fold';
import { closeCardAsHandled } from './messenger-card-helpers';
import { CopilotError } from './messenger-context-builder';

/** A card an agent replied on but never answered "Bot can continue / keep" closes after this long. */
const STALE_AFTER_AGENT_REPLY_MS = 12 * 3_600_000; // fallback cleanup if an agent replied without tapping Bot can continue / I'll keep this chat and no take-back closed it

/** True when a `conversation_logs` agent row is a real human reply (not bot, not failed, not Meta noise). */
export function isRealAgentReply(row: { message_text?: unknown; metadata?: unknown }): boolean {
  const meta = (row.metadata as Record<string, unknown> | null) ?? null;
  if (meta?.sent_by_bot === true || meta?.delivery === 'failed') return false;
  const txt = typeof row.message_text === 'string' ? row.message_text : null;
  return !isMetaSystemOrNoise(txt) && !isMetaHandoffMessage(txt);
}

/** The agent's newest real reply in the chat after `sinceIso` (not the bot, not Meta notices). */
export async function latestAgentReplyAt(
  supabase: SupabaseClient,
  psid: string,
  sinceIso: string
): Promise<string | null> {
  const { data } = await supabase
    .from('conversation_logs')
    .select('message_text, metadata, created_at')
    .eq('customer_psid', psid)
    .eq('sender_type', 'agent')
    .gt('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(20);
  const row = (data ?? []).find((r) => isRealAgentReply(r));
  return row ? String(row.created_at) : null;
}

/**
 * Bot first (owner, 2026-12-17): handoff cards stay open after the agent replies and ask whether the
 * bot can continue. Sets `agentRepliedAt` on those cards; returns cards to close (replied long ago and
 * the chat has moved on, e.g. the bot already took it back on the 30-minute rule).
 */
export async function markRepliedEscalationCards(
  supabase: SupabaseClient,
  cards: MessengerAiAction[],
  lastMessageAt: (a: MessengerAiAction) => string | null
): Promise<Map<string, string>> {
  const toClose = new Map<string, string>();
  const escalations = cards.filter(
    (a) =>
      a.status === 'pending_confirm' &&
      a.psid &&
      (a.actionType === 'chatbot_escalation' || hasMergedEscalationNote(a))
  );
  const slice = escalations.slice(0, 25);
  if (slice.length === 0) return toClose;

  const entries = slice.map((card) => {
    const sinceIso = lastMessageAt(card) || card.createdAt;
    return { card, sinceIso, sinceMs: Date.parse(sinceIso) };
  });
  const uniquePsids = [...new Set(entries.map((e) => e.card.psid))];
  let earliestMs = Infinity;
  for (const e of entries) {
    if (Number.isFinite(e.sinceMs) && e.sinceMs < earliestMs) earliestMs = e.sinceMs;
  }
  const earliestSinceIso = Number.isFinite(earliestMs)
    ? new Date(earliestMs).toISOString()
    : entries[0].sinceIso;

  const { data: logs, error } = await supabase
    .from('conversation_logs')
    .select('customer_psid, message_text, metadata, created_at')
    .in('customer_psid', uniquePsids)
    .eq('sender_type', 'agent')
    .gt('created_at', earliestSinceIso)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) {
    console.warn('[EscalationCardState] batched reply lookup failed:', error.message);
    return toClose;
  }

  const latestReplyByPsid = new Map<string, string>();
  for (const row of logs ?? []) {
    if (!isRealAgentReply(row)) continue;
    const psid = String((row as Record<string, unknown>).customer_psid || '');
    const createdAt = String((row as Record<string, unknown>).created_at || '');
    if (!psid || !createdAt) continue;
    const prev = latestReplyByPsid.get(psid);
    if (!prev || Date.parse(createdAt) > Date.parse(prev)) {
      latestReplyByPsid.set(psid, createdAt);
    }
  }

  for (const { card, sinceMs } of entries) {
    const repliedAt = latestReplyByPsid.get(card.psid);
    if (!repliedAt) continue;
    if (Number.isFinite(sinceMs) && !(Date.parse(repliedAt) > sinceMs)) continue;
    if (
      card.actionType === 'chatbot_escalation' &&
      Date.now() - Date.parse(repliedAt) > STALE_AFTER_AGENT_REPLY_MS
    ) {
      toClose.set(card.id, 'agent replied 12+ hours ago; the chat was never handed back');
      continue;
    }
    card.agentRepliedAt = repliedAt;
  }
  return toClose;
}

/** Same visibility rule as the queue: management, or unassigned / assigned Sales who didn't tap "No, not mine". */
export function canCallerHandBackCard(
  card: { assignee_ids?: unknown; not_mine_ids?: unknown },
  caller: { id: string; isManagement?: boolean; isSales?: boolean }
): boolean {
  if (caller.isManagement) return true;
  if (caller.isSales === false) return false;
  const notMineIds = Array.isArray(card.not_mine_ids) ? card.not_mine_ids.map(String) : [];
  if (notMineIds.includes(caller.id)) return false;
  const assigneeIds = Array.isArray(card.assignee_ids) ? card.assignee_ids.map(String) : [];
  return assigneeIds.length === 0 || assigneeIds.includes(caller.id);
}

/** "Bot can continue" / "I'll keep this chat" on a handoff card: close it and tell the bot who answers next. */
export async function handBackFromCard(
  supabase: SupabaseClient,
  actionId: string,
  choice: 'handed_back_to_bot' | 'agent_keeps_chat',
  caller: { id: string; name: string; isManagement?: boolean; isSales?: boolean }
): Promise<void> {
  const { data: card, error } = await supabase
    .from('messenger_ai_actions')
    .select('psid, action_type, summary_taglish, ai_reasoning, staff_note, assignee_ids, not_mine_ids')
    .eq('id', actionId)
    .maybeSingle();
  if (error) throw error;
  if (!card) throw new CopilotError('Card not found.', 404);
  const isMergedCard =
    card.action_type !== 'chatbot_escalation' &&
    hasMergedEscalationNote({
      actionType: card.action_type as MessengerAiActionType,
      summaryTaglish: String(card.summary_taglish || ''),
      aiReasoning: String(card.ai_reasoning || ''),
      staffNote: card.staff_note ? String(card.staff_note) : null,
    });
  if ((card.action_type !== 'chatbot_escalation' && !isMergedCard) || !card.psid) {
    throw new CopilotError('Only chatbot handoff cards can be handed back to the bot.', 400);
  }
  if (!canCallerHandBackCard(card, caller)) {
    throw new CopilotError('You are not allowed to hand back this chat.', 403);
  }
  if (
    choice === 'handed_back_to_bot' &&
    (await hasSensitiveOpenCard(supabase, String(card.psid), isMergedCard ? undefined : actionId))
  ) {
    throw new CopilotError(
      'Finish the open payment, cancel, or damage card in this chat before handing back to the bot.',
      409
    );
  }
  if (isMergedCard) {
    const prevNote = card.staff_note ? String(card.staff_note).trim() : '';
    const nextNote = prevNote.includes(MERGED_REPLY_HANDLED_TAG)
      ? prevNote
      : [prevNote, MERGED_REPLY_HANDLED_TAG].filter(Boolean).join(' ');
    await supabase
      .from('messenger_ai_actions')
      .update({ staff_note: nextNote })
      .eq('id', actionId)
      .eq('status', 'pending_confirm');
  } else {
    // Claim the standalone escalation card first, so two taps (or two people) can't both decide.
    await closeCardAsHandled(supabase, actionId, choice, caller);
  }
  const { settings } = await loadChatbotSettingsAndRules(supabase);
  await applyAgentHandBackChoice(supabase, {
    psid: String(card.psid),
    choice,
    caller,
    humanPauseHours: settings.humanPauseHours,
  });
}
