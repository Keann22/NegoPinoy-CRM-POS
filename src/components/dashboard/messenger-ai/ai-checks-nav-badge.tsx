'use client';

import { useMessengerAiQueue } from '@/hooks/useMessengerAiActions';
import { evaluateCopilotUrgency } from '@/lib/messenger-ai/urgency';
import { cn } from '@/lib/utils';

export function AiChecksNavBadge() {
  const { actions } = useMessengerAiQueue(true);
  if (actions.length === 0) return null;
  // Rose when anything urgent waits, emerald for payment proofs, blue otherwise (D7).
  const hasUrgent = actions.some((a) => evaluateCopilotUrgency(a).isUrgent);
  const hasPayment = actions.some((a) => a.actionType === 'payment_proof');
  return (
    <span
      className={cn(
        'ml-auto rounded-full px-2 py-0.5 text-xs font-semibold text-white',
        hasUrgent ? 'bg-rose-600' : hasPayment ? 'bg-emerald-600' : 'bg-blue-600'
      )}
    >
      {actions.length}
    </span>
  );
}
