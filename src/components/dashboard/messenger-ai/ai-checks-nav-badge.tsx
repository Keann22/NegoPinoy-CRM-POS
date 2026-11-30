'use client';

import { useMessengerAiQueue } from '@/hooks/useMessengerAiActions';
import { cn } from '@/lib/utils';

export function AiChecksNavBadge() {
  const { actions } = useMessengerAiQueue(true);
  if (actions.length === 0) return null;
  const hasPayment = actions.some((a) => a.actionType === 'payment_proof');
  return (
    <span
      className={cn(
        'ml-auto rounded-full px-2 py-0.5 text-xs font-semibold text-white',
        hasPayment ? 'bg-emerald-600' : 'bg-blue-600'
      )}
    >
      {actions.length}
    </span>
  );
}
