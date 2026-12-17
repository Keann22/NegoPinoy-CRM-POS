import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessengerAiAction } from '@/types';
import { isMetaHandoffMessage, isMetaSystemOrNoise } from '@/lib/services/chatbot/meta-thread-state';
import { applyAgentHandBackChoice } from '@/lib/services/chatbot/chatbot-handback';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import { closeCardAsHandled } from './messenger-card-helpers';
import { CopilotError } from './messenger-context-builder';

/** A card an agent replied on but never answered "Bot can continue / keep" closes after this long. */
const STALE_AFTER_AGENT_REPLY_MS = 12 * 3_600_000; // the bot's own human pause (12 h by default) is over by then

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
  const row = (data ?? []).find((r) => {
    const meta = (r.metadata as Record<string, unknown> | null) ?? null;
    if (meta?.sent_by_bot === true || meta?.delivery === 'failed') return false;
    const txt = r.message_text as string | null;
    return !isMetaSystemOrNoise(txt) && !isMetaHandoffMessage(txt);
  });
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
  const escalations = cards.filter((a) => a.actionType === 'chatbot_escalation' && a.status === 'pending_confirm' && a.psid);
  await Promise.all(
    escalations.slice(0, 25).map(async (card) => {
      const repliedAt = await latestAgentReplyAt(supabase, card.psid, lastMessageAt(card) || card.createdAt);
      if (!repliedAt) return;
      if (Date.now() - Date.parse(repliedAt) > STALE_AFTER_AGENT_REPLY_MS) {
        toClose.set(card.id, 'agent replied 12+ hours ago; the chat was never handed back');
        return;
      }
      card.agentRepliedAt = repliedAt;
    })
  );
  return toClose;
}

/** "Bot can continue" / "I'll keep this chat" on a handoff card: close it and tell the bot who answers next. */
export async function handBackFromCard(
  supabase: SupabaseClient,
  actionId: string,
  choice: 'handed_back_to_bot' | 'agent_keeps_chat',
  caller: { id: string; name: string }
): Promise<void> {
  const { data: card, error } = await supabase
    .from('messenger_ai_actions')
    .select('psid, action_type')
    .eq('id', actionId)
    .maybeSingle();
  if (error) throw error;
  if (!card) throw new CopilotError('Card not found.', 404);
  if (card.action_type !== 'chatbot_escalation' || !card.psid) {
    throw new CopilotError('Only chatbot handoff cards can be handed back to the bot.', 400);
  }
  // Claim the card first, so two taps (or two people) can't both decide.
  await closeCardAsHandled(supabase, actionId, choice, caller);
  const { settings } = await loadChatbotSettingsAndRules(supabase);
  await applyAgentHandBackChoice(supabase, {
    psid: String(card.psid),
    choice,
    caller,
    humanPauseHours: settings.humanPauseHours,
  });
}
