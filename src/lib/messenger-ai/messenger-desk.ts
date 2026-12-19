import {
  evaluateCopilotUrgency,
  ruleTypeForAction,
  sortByCopilotUrgency,
  type CopilotQueueFilterKey,
} from '@/lib/messenger-ai/urgency';
import type { MessengerAiAction } from '@/types';

export type MessengerDeskTab = 'reply' | 'followups' | 'checks';

export interface MessengerDeskCounts {
  urgent: number;
  needReply: number;
  /** Handoffs the agent already replied on: waiting for "Bot can continue / I'll keep this chat". */
  giveBack: number;
  followups: number;
  totalBadge: number;
}

/** Copilot card types that block "Bot can continue" while open. */
export const SENSITIVE_COPILOT_CARD_TYPES = ['damage_or_complaint', 'order_cancel', 'payment_proof'] as const;
const SENSITIVE_COPILOT_CARD_TYPE_SET = new Set<string>(SENSITIVE_COPILOT_CARD_TYPES);

export function isSensitiveCopilotCardType(actionType: string | null | undefined): boolean {
  return Boolean(actionType && SENSITIVE_COPILOT_CARD_TYPE_SET.has(actionType));
}

export const ESCALATION_POPUP_MINUTES = 30;

/**
 * Pure rule: an unanswered chatbot handoff (standalone or Option A merged) pops up on screen
 * after 30 minutes ONLY for the assigned Sales agent (never fans out to other Sales agents).
 */
export function isOverdueAssignedEscalationPopup(
  action: Pick<MessengerAiAction, 'actionType' | 'assigneeIds' | 'agentRepliedAt' | 'createdAt' | 'aiReasoning'>,
  caller: { id: string; isSales?: boolean },
  hasMergedNote = false,
  nowMs = Date.now()
): boolean {
  const isHandoff = action.actionType === 'chatbot_escalation' || hasMergedNote;
  if (!isHandoff || !caller.isSales) return false;
  if (!action.assigneeIds.length || !action.assigneeIds.includes(caller.id)) return false;
  if (action.agentRepliedAt) return false;
  if ((action.aiReasoning || '').includes('[Owner Test]')) return false;
  const createdMs = Date.parse(action.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs >= ESCALATION_POPUP_MINUTES * 60_000;
}

export function isUrgentPopupCard(
  action: MessengerAiAction,
  ruleByType: Map<string, { popup: boolean }>
): boolean {
  const rule = ruleByType.get(ruleTypeForAction(action));
  return Boolean(rule?.popup && evaluateCopilotUrgency(action).isUrgent);
}

export function isDeskSuppressedPath(pathname: string | null, tabParam: string | null): boolean {
  return (
    pathname === '/dashboard/tasks' ||
    pathname === '/dashboard/approval-queue' ||
    (pathname === '/dashboard' && tabParam === 'ai-checks')
  );
}

/** A chatbot handoff waits on this card (its own, or one folded onto it): reply, then hand back. */
export function cardNeedsReply(action: MessengerAiAction): boolean {
  return action.actionType === 'chatbot_escalation' || Boolean(action.foldedHandoff);
}

/** The agent already replied in that chat; only "Bot can continue / I'll keep this chat" is left. */
export function handoffAlreadyReplied(action: MessengerAiAction): boolean {
  if (action.actionType === 'chatbot_escalation') return Boolean(action.agentRepliedAt);
  return Boolean(action.foldedHandoff?.agentRepliedAt);
}

export function splitDeskTabs(cards: MessengerAiAction[]): {
  reply: MessengerAiAction[];
  checks: MessengerAiAction[];
} {
  const sorted = sortByCopilotUrgency(cards);
  return {
    reply: sorted.filter((a) => cardNeedsReply(a)),
    checks: sorted.filter((a) => a.actionType !== 'chatbot_escalation'),
  };
}

export function deskCounts(
  cards: MessengerAiAction[],
  followups: ReadonlyArray<unknown>
): MessengerDeskCounts {
  const urgent = cards.filter((a) => Boolean(a.urgentPopup)).length;
  const handoffCards = cards.filter((a) => cardNeedsReply(a));
  const giveBack = handoffCards.filter((a) => handoffAlreadyReplied(a)).length;
  const needReply = handoffCards.length - giveBack;
  const followupCount = followups.length;
  return {
    urgent,
    needReply,
    giveBack,
    followups: followupCount,
    totalBadge: urgent + needReply + giveBack + followupCount,
  };
}

export function deskLabel(counts: MessengerDeskCounts): string {
  const parts: string[] = [];
  if (counts.urgent > 0) parts.push(`${counts.urgent} urgent`);
  if (counts.needReply > 0) {
    parts.push(`${counts.needReply} ${counts.needReply === 1 ? 'needs' : 'need'} reply`);
  }
  if (counts.giveBack > 0) parts.push(`${counts.giveBack} to give back to bot`);
  if (counts.followups > 0) {
    parts.push(`${counts.followups} follow-up${counts.followups === 1 ? '' : 's'}`);
  }
  return parts.join(' · ');
}

export function defaultDeskTab(counts: MessengerDeskCounts): MessengerDeskTab {
  if (counts.urgent > 0) return 'checks';
  if (counts.needReply > 0) return 'reply';
  if (counts.followups > 0) return 'followups';
  if (counts.giveBack > 0) return 'reply';
  return 'checks';
}

export function resolveActiveCheckFilter(
  current: CopilotQueueFilterKey,
  availableKeys: ReadonlySet<CopilotQueueFilterKey>
): CopilotQueueFilterKey {
  if (current === 'all' || availableKeys.has(current)) return current;
  return 'all';
}

export function hasVisibleFilterVariety(
  chips: ReadonlyArray<{ key: CopilotQueueFilterKey; count: number }>,
  totalChecks: number
): boolean {
  return chips.some((ch) => ch.key !== 'all' && ch.count > 0 && ch.count < totalChecks);
}

export function preferredDeskTabForActions(
  actions: ReadonlyArray<Pick<MessengerAiAction, 'actionType'>>
): MessengerDeskTab {
  return actions.some((a) => a.actionType !== 'chatbot_escalation') ? 'checks' : 'reply';
}

export const OPEN_MESSENGER_DESK_EVENT = 'open-sales-messenger-desk';
let preferredDeskTab: MessengerDeskTab | null = null;
let deskListenerCount = 0;
let pendingDeskOpen: { tab?: MessengerDeskTab } | null = null;

export function rememberDeskPreferredTab(tab: MessengerDeskTab): void {
  preferredDeskTab = tab;
}

export function consumeDeskPreferredTab(): MessengerDeskTab | null {
  const tab = preferredDeskTab;
  preferredDeskTab = null;
  return tab;
}

export function openMessengerDesk(tab?: MessengerDeskTab): void {
  preferredDeskTab = null;
  if (deskListenerCount > 0 && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_MESSENGER_DESK_EVENT, { detail: { tab } }));
    return;
  }
  pendingDeskOpen = { tab };
}

export function onOpenMessengerDesk(handler: (tab?: MessengerDeskTab) => void): () => void {
  deskListenerCount += 1;
  const listener = (e: Event) => {
    const tab = (e as CustomEvent<{ tab?: MessengerDeskTab }>).detail?.tab;
    handler(tab);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(OPEN_MESSENGER_DESK_EVENT, listener);
  }
  if (pendingDeskOpen !== null) {
    const pending = pendingDeskOpen;
    pendingDeskOpen = null;
    preferredDeskTab = null;
    handler(pending.tab);
  }
  return () => {
    deskListenerCount = Math.max(0, deskListenerCount - 1);
    if (typeof window !== 'undefined') {
      window.removeEventListener(OPEN_MESSENGER_DESK_EVENT, listener);
    }
  };
}

export function resetDeskEventStateForTests(): void {
  preferredDeskTab = null;
  pendingDeskOpen = null;
  deskListenerCount = 0;
}
