'use client';

import { useDueFollowups } from '@/hooks/useChatFollowups';
import { useMessengerAiQueue } from '@/hooks/useMessengerAiActions';
import { evaluateCopilotUrgency } from '@/lib/messenger-ai/urgency';
import { cn } from '@/lib/utils';

export function AiChecksNavBadge({ includeFollowups = false }: { includeFollowups?: boolean } = {}) {
  const { actions } = useMessengerAiQueue(true);
  const { followups } = useDueFollowups(includeFollowups);
  const total = actions.length + (includeFollowups ? followups.length : 0);
  if (total === 0) return null;
  // Rose when anything urgent waits, emerald for payment proofs, indigo when only follow-ups wait, blue otherwise (D7).
  const hasUrgent = actions.some((a) => evaluateCopilotUrgency(a).isUrgent);
  const hasPayment = actions.some((a) => a.actionType === 'payment_proof');
  return (
    <span
      className={cn(
        'ml-auto rounded-full px-2 py-0.5 text-xs font-semibold text-white',
        hasUrgent
          ? 'bg-rose-600'
          : hasPayment
            ? 'bg-emerald-600'
            : actions.length === 0 && includeFollowups
              ? 'bg-indigo-600'
              : 'bg-blue-600'
      )}
    >
      {total}
    </span>
  );
}
