import type { SupabaseClient } from '@supabase/supabase-js';
import { sortByCopilotUrgency } from '@/lib/messenger-ai/urgency';
import { parsePendingHandoff, prunePendingHandoff } from '@/lib/services/chatbot/chatbot-pending-handoff';
import type {
  CopilotFoldedHandoff,
  MessengerAiAction,
  PendingHandoff,
  PendingHandoffItem,
} from '@/types';
import { isSensitiveCardType, isSensitiveEscalationCardReasoning } from '@/lib/services/chatbot/chatbot-handback';
import { isRealAgentReply } from './escalation-card-state';

/** Appended to `staff_note` when Sales hands back/keeps an Option A merged reply without closing the host card. */
export const MERGED_REPLY_HANDLED_TAG = '[Merged reply handled]';

const MERGED_REASON_RE = /\[Also needs sales reply:\s*([^\]]+)\]/i;

/**
 * Extracts the unanswered sales-reply reason from an Option A merged Copilot card
 * (unless it is already a standalone `chatbot_escalation` or was already handed back).
 */
export function extractMergedReplyReason(
  card: Pick<MessengerAiAction, 'actionType' | 'summaryTaglish' | 'aiReasoning' | 'staffNote'>
): string | null {
  if (card.actionType === 'chatbot_escalation') return null;
  if ((card.staffNote || '').includes(MERGED_REPLY_HANDLED_TAG)) return null;
  const match = (card.aiReasoning || '').match(MERGED_REASON_RE);
  if (match?.[1]?.trim()) return match[1].trim();
  const summary = (card.summaryTaglish || '').trim();
  if (summary.startsWith('Needs reply:')) {
    const rest = summary.slice('Needs reply:'.length).split(' · ')[0]?.trim();
    return rest || 'Needs sales reply';
  }
  return null;
}

export function hasMergedEscalationNote(
  card: Pick<MessengerAiAction, 'actionType' | 'summaryTaglish' | 'aiReasoning' | 'staffNote'>
): boolean {
  return Boolean(extractMergedReplyReason(card));
}

/** Same window as `hasSensitiveOpenCard` (server refuses "Bot can continue" within it). */
const SENSITIVE_WINDOW_MS = 72 * 3_600_000;

/**
 * True when another open card in this chat blocks "Bot can continue" — mirrors
 * `hasSensitiveOpenCard` so the button is disabled instead of failing with a 409.
 */
function blocksBotContinue(card: MessengerAiAction, handoffId: string, nowMs: number): boolean {
  if (card.id === handoffId) return false;
  const createdMs = Date.parse(card.createdAt);
  if (Number.isFinite(createdMs) && nowMs - createdMs > SENSITIVE_WINDOW_MS) return false;
  if (isSensitiveCardType(card.actionType)) return true;
  return card.actionType === 'chatbot_escalation' && isSensitiveEscalationCardReasoning(card.aiReasoning);
}

/**
 * Folds each chat's open `chatbot_escalation` card into its most urgent other open
 * Copilot card in the queue, leaving standalone handoff cards untouched with any
 * active `pendingHandoffItems`. Pure: database rows are never modified.
 */
export function foldHandoffCards(
  cards: MessengerAiAction[],
  pendingByPsid: Map<string, PendingHandoffItem[]>,
  nowMs = Date.now()
): MessengerAiAction[] {
  const ordered = sortByCopilotUrgency(cards);
  const hostIdByPsid = new Map<string, string>();
  const handoffByPsid = new Map<string, MessengerAiAction>();

  for (const card of ordered) {
    if (!card.psid) continue;
    if (card.actionType === 'chatbot_escalation') {
      if (!handoffByPsid.has(card.psid)) handoffByPsid.set(card.psid, card);
    } else if (!hostIdByPsid.has(card.psid)) {
      hostIdByPsid.set(card.psid, card.id);
    }
  }

  const foldedByHostId = new Map<string, CopilotFoldedHandoff>();
  const foldedHandoffIds = new Set<string>();

  for (const [psid, hostId] of hostIdByPsid) {
    const handoff = handoffByPsid.get(psid);
    if (!handoff) continue;
    const payload =
      handoff.proposedPayload?.kind === 'chatbot_escalation' ? handoff.proposedPayload : null;
    foldedByHostId.set(hostId, {
      cardId: handoff.id,
      reason: payload?.escalationReason || handoff.aiReasoning || null,
      agentRepliedAt: handoff.agentRepliedAt ?? null,
      pendingItems: pendingByPsid.get(psid) ?? [],
      chatbotReplyId: payload?.chatbotReplyId ?? null,
      suggestedReply: payload?.suggestedReply ?? handoff.draftReply ?? null,
      botContinueBlocked: ordered.some((c) => c.psid === psid && blocksBotContinue(c, handoff.id, nowMs)),
    });
    foldedHandoffIds.add(handoff.id);
  }

  const result: MessengerAiAction[] = [];
  for (const card of ordered) {
    if (foldedHandoffIds.has(card.id)) continue;
    const folded = foldedByHostId.get(card.id);
    if (folded) {
      result.push({ ...card, foldedHandoff: folded });
    } else if (card.actionType === 'chatbot_escalation') {
      const pendingItems = pendingByPsid.get(card.psid) ?? [];
      result.push(pendingItems.length > 0 ? { ...card, pendingHandoffItems: pendingItems } : card);
    } else {
      const mergedReason = extractMergedReplyReason(card);
      if (mergedReason) {
        result.push({
          ...card,
          foldedHandoff: {
            cardId: card.id,
            reason: mergedReason,
            agentRepliedAt: card.agentRepliedAt ?? null,
            pendingItems: card.psid ? pendingByPsid.get(card.psid) ?? [] : [],
            chatbotReplyId: null,
            suggestedReply: card.draftReply ?? null,
            botContinueBlocked: ordered.some((c) => c.psid === card.psid && blocksBotContinue(c, '', nowMs)),
          },
        });
      } else {
        result.push(card);
      }
    }
  }
  return result;
}

/** Loads active pending questions for any standalone or Option A merged handoff cards and folds them. */
export async function attachFoldedHandoffs(
  supabase: SupabaseClient,
  cards: MessengerAiAction[]
): Promise<MessengerAiAction[]> {
  const handoffPsids = [
    ...new Set(
      cards
        .filter((c) => c.psid && (c.actionType === 'chatbot_escalation' || hasMergedEscalationNote(c)))
        .map((c) => c.psid)
    ),
  ];
  if (handoffPsids.length === 0) return cards;
  const pendingByPsid = await loadPendingByPsid(supabase, handoffPsids);
  return foldHandoffCards(cards, pendingByPsid);
}

/**
 * Batched load of active pending questions per PSID:
 * 1) `chatbot_sessions.pending_handoff_json`, age-pruned (> 12h dropped)
 * 2) `conversation_logs` real agent replies after the oldest remaining `passedAt`
 *    (Business Suite, Pancake, Live Chat — all saved in `conversation_logs`).
 */
export async function loadPendingByPsid(
  supabase: SupabaseClient,
  psids: string[],
  nowMs = Date.now()
): Promise<Map<string, PendingHandoffItem[]>> {
  const uniquePsids = [...new Set(psids.map((p) => p.trim()).filter(Boolean))];
  const result = new Map<string, PendingHandoffItem[]>();
  if (uniquePsids.length === 0) return result;

  const activePending = new Map<string, PendingHandoff>();
  for (let i = 0; i < uniquePsids.length; i += 200) {
    const { data: sessions } = await supabase
      .from('chatbot_sessions')
      .select('psid, pending_handoff_json')
      .in('psid', uniquePsids.slice(i, i + 200));
    for (const row of sessions ?? []) {
      const psid = String(row.psid || '');
      if (!psid) continue;
      const parsed = parsePendingHandoff(row.pending_handoff_json);
      const agePruned = prunePendingHandoff(parsed, { nowMs });
      if (agePruned && agePruned.items.length > 0) {
        activePending.set(psid, agePruned);
      }
    }
  }

  if (activePending.size === 0) return result;

  let oldestMs = Infinity;
  for (const pending of activePending.values()) {
    for (const item of pending.items) {
      const ms = Date.parse(item.passedAt);
      if (Number.isFinite(ms) && ms < oldestMs) oldestMs = ms;
    }
  }
  const oldestIso = Number.isFinite(oldestMs)
    ? new Date(oldestMs).toISOString()
    : new Date(nowMs - 12 * 3_600_000).toISOString();

  const latestReplyByPsid = new Map<string, string>();
  const pendingPsids = [...activePending.keys()];
  for (let i = 0; i < pendingPsids.length; i += 200) {
    const { data: logs } = await supabase
      .from('conversation_logs')
      .select('customer_psid, message_text, metadata, created_at')
      .in('customer_psid', pendingPsids.slice(i, i + 200))
      .eq('sender_type', 'agent')
      .gt('created_at', oldestIso)
      .order('created_at', { ascending: false })
      .limit(1000);
    for (const row of logs ?? []) {
      if (!isRealAgentReply(row)) continue;
      const psid = String(row.customer_psid || '');
      const createdAt = String(row.created_at || '');
      if (!psid || !createdAt) continue;
      const prev = latestReplyByPsid.get(psid);
      if (!prev || Date.parse(createdAt) > Date.parse(prev)) {
        latestReplyByPsid.set(psid, createdAt);
      }
    }
  }

  for (const [psid, pending] of activePending) {
    const pruned = prunePendingHandoff(pending, {
      latestAgentReplyAt: latestReplyByPsid.get(psid) ?? null,
      nowMs,
    });
    if (pruned && pruned.items.length > 0) {
      result.set(psid, pruned.items);
    }
  }
  return result;
}
