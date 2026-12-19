'use client';

import React, { useMemo, useState } from 'react';
import { ArrowRight, Bot, ChevronDown, ChevronUp } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useMessengerAiQueue } from '@/hooks/useMessengerAiActions';
import { openMessengerDesk, preferredDeskTabForActions } from '@/lib/messenger-ai/messenger-desk';
import { evaluateCopilotUrgency, sortByCopilotUrgency } from '@/lib/messenger-ai/urgency';
import { MessengerAiActionCard } from './messenger-ai-action-card';
import { useCopilotReviewHandlers } from './use-copilot-review-handlers';

const INLINE_CARDS = 3;

/**
 * "Messenger Checks (N)" at the top of /dashboard/tasks for Sales (D7). Reads the shared
 * AI Checks queue (no extra polling) and shows the top 3 cards; the rest are in Messenger Desk.
 */
export function TasksAiChecksSection() {
  const { actions, busyId, reviewAction } = useMessengerAiQueue(true);
  const [collapsed, setCollapsed] = useState(false);
  const { cardProps, dialogs } = useCopilotReviewHandlers({ onReview: reviewAction, busyId, audience: 'sales' });

  const sorted = useMemo(() => sortByCopilotUrgency(actions), [actions]);
  const urgentCount = useMemo(() => actions.filter((a) => evaluateCopilotUrgency(a).isUrgent).length, [actions]);
  const paymentCount = actions.filter((a) => a.actionType === 'payment_proof').length;

  if (actions.length === 0) return dialogs;

  return (
    <Card className="min-w-0 border-blue-500/30">
      <CardHeader className="pb-3">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="flex w-full min-w-0 items-center justify-between gap-2 text-left"
        >
          <CardTitle className="flex min-w-0 flex-wrap items-center gap-2 text-base">
            <Bot className="h-5 w-5 shrink-0 text-blue-600" />
            <span>Messenger Checks ({actions.length})</span>
            {urgentCount > 0 && (
              <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-bold text-white">
                {urgentCount} urgent
              </span>
            )}
            {paymentCount > 0 && (
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white">
                {paymentCount} payment{paymentCount === 1 ? '' : 's'}
              </span>
            )}
          </CardTitle>
          {collapsed ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronUp className="h-4 w-4 shrink-0" />}
        </button>
        {!collapsed && (
          <CardDescription className="break-words">
            The AI spotted these in Messenger. Handle each one in the CRM, then tap <b>Done — AI is right</b> or{' '}
            <b>Done — AI is wrong</b>. Payment proofs open the order&apos;s Log Payment form pre-filled.
          </CardDescription>
        )}
      </CardHeader>
      {!collapsed && (
        <CardContent className="min-w-0 space-y-3">
          {sorted.slice(0, INLINE_CARDS).map((a) => (
            <MessengerAiActionCard key={a.id} action={a} {...cardProps(a)} />
          ))}
          <button
            type="button"
            onClick={() => openMessengerDesk(preferredDeskTabForActions(actions))}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <span>Open all {actions.length} in Messenger Desk</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </CardContent>
      )}
      {dialogs}
    </Card>
  );
}
