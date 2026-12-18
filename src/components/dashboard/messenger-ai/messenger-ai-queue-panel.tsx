'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ReviewActionInput } from '@/hooks/useMessengerAiActions';
import {
  evaluateCopilotUrgency,
  queueFilterKeyOf,
  ruleTypeForAction,
  sortByCopilotUrgency,
  type CopilotQueueFilterKey,
} from '@/lib/messenger-ai/urgency';
import type { CopilotCardAudience, MessengerAiAction } from '@/types';
import { MessengerAiActionCard } from './messenger-ai-action-card';
import { useCopilotReviewHandlers } from './use-copilot-review-handlers';

export type QueueFilterKey = CopilotQueueFilterKey;

/** Urgent first (receiver warnings, risky cancels, payments...), then newest (D6). */
export const sortQueueActions = sortByCopilotUrgency;

interface MessengerAiQueuePanelProps {
  actions: MessengerAiAction[];
  busyId: string | null;
  onReview: (input: ReviewActionInput) => Promise<{ appliedSummary?: string | null; draftReply?: string | null }>;
  /** 'sales' (default): check-only cards, no Draft Reply. 'owner': Apply/Edit + Draft Reply on every card. */
  audience?: CopilotCardAudience;
  emptyTitle?: string;
  emptyHint?: string;
  filter?: QueueFilterKey;
  onFilterChange?: (next: QueueFilterKey) => void;
  activeAgentFilter?: string | null;
  onClearAgentFilter?: () => void;
}

export function MessengerAiQueuePanel({
  actions,
  busyId,
  onReview,
  audience = 'sales',
  emptyTitle = 'No pending Messenger AI checks',
  emptyHint = 'Incoming customer messages and GCash/bank payment screenshots will appear here once scanned.',
  filter: controlledFilter,
  onFilterChange,
  activeAgentFilter,
  onClearAgentFilter,
}: MessengerAiQueuePanelProps) {
  const [internalFilter, setInternalFilter] = useState<QueueFilterKey>('all');
  const filter = controlledFilter ?? internalFilter;
  const [displayLimit, setDisplayLimit] = useState(60);
  const setFilter = (next: QueueFilterKey) => {
    setDisplayLimit(60);
    if (onFilterChange) onFilterChange(next);
    else setInternalFilter(next);
  };
  const { cardProps, dialogs } = useCopilotReviewHandlers({ onReview, busyId, audience });

  const urgentIds = useMemo(
    () => new Set(actions.filter((a) => evaluateCopilotUrgency(a).isUrgent).map((a) => a.id)),
    [actions]
  );
  const counts = useMemo(() => {
    const c = { all: actions.length, urgent: urgentIds.size, escalations: 0, payments: 0, new_orders: 0, edits: 0, holds: 0, cancels: 0, promises: 0, other: 0 };
    for (const a of actions) {
      c[queueFilterKeyOf(ruleTypeForAction(a))]++;
      // A chatbot handoff folded onto this card still waits on a reply: count it under Needs Reply too.
      if (a.foldedHandoff) c.escalations++;
    }
    return c;
  }, [actions, urgentIds]);

  const sorted = useMemo(() => sortQueueActions(actions), [actions]);
  const pendingEditByPsid = useMemo(() => {
    const map = new Map<string, MessengerAiAction>();
    for (const a of sorted) {
      if (a.actionType === 'order_edit_items' && !map.has(a.psid)) {
        map.set(a.psid, a);
      }
    }
    return map;
  }, [sorted]);
  const visible = useMemo(
    () =>
      filter === 'all'
        ? sorted
        : filter === 'urgent'
          ? sorted.filter((a) => urgentIds.has(a.id))
          : sorted.filter(
              (a) =>
                queueFilterKeyOf(ruleTypeForAction(a)) === filter ||
                (filter === 'escalations' && Boolean(a.foldedHandoff))
            ),
    [sorted, filter, urgentIds]
  );

  const chips: Array<{ key: QueueFilterKey; label: string; count: number; highlight?: boolean }> = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'urgent', label: 'Urgent', count: counts.urgent, highlight: counts.urgent > 0 },
    ...(counts.escalations > 0 ? [{ key: 'escalations' as const, label: 'Needs Reply', count: counts.escalations, highlight: true }] : []),
    { key: 'payments', label: 'Payments', count: counts.payments, highlight: counts.payments > 0 },
    { key: 'new_orders', label: 'New Orders', count: counts.new_orders, highlight: counts.new_orders > 0 },
    { key: 'edits', label: 'Edits', count: counts.edits },
    { key: 'holds', label: 'Holds', count: counts.holds },
    { key: 'cancels', label: 'Cancels', count: counts.cancels },
    ...(counts.promises > 0 ? [{ key: 'promises' as const, label: 'Promises', count: counts.promises }] : []),
    ...(counts.other > 0 ? [{ key: 'other' as const, label: 'Other', count: counts.other }] : []),
  ];

  return (
    <div className="space-y-4">
      {(actions.length > 0 || activeAgentFilter) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {actions.length > 0 && chips.map((ch) => {
            const active = filter === ch.key;
            return (
              <button
                key={ch.key}
                type="button"
                onClick={() => setFilter(ch.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground border-primary'
                    : ch.highlight && ch.key === 'urgent'
                      ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20'
                      : ch.highlight
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                      : 'bg-background text-muted-foreground border-border hover:bg-muted'
                }`}
              >
                <span>{ch.label}</span>
                <span className="text-[10px] opacity-80">({ch.count})</span>
              </button>
            );
          })}
          {activeAgentFilter && onClearAgentFilter && (
            <button
              type="button"
              onClick={onClearAgentFilter}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary border border-primary/30 hover:bg-primary/20"
            >
              <span>Agent: {activeAgentFilter}</span>
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {visible.length === 0 ? (
        <div className="border-2 border-dashed border-border rounded-2xl p-10 text-center space-y-2">
          <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto opacity-80" />
          <div className="font-bold text-sm">
            {actions.length === 0
              ? activeAgentFilter
                ? `No pending checks for ${activeAgentFilter}`
                : emptyTitle
              : 'No checks in this filter'}
          </div>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            {activeAgentFilter ? 'Try clearing the agent filter to see all pending checks.' : emptyHint}
          </p>
          {actions.length === 0 && activeAgentFilter && onClearAgentFilter && (
            <Button type="button" variant="outline" size="sm" onClick={onClearAgentFilter}>
              Show all agents
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {visible.slice(0, displayLimit).map((a) => (
              <MessengerAiActionCard
                key={a.id}
                action={a}
                {...cardProps(a)}
                pendingEditCard={a.actionType === 'payment_proof' ? pendingEditByPsid.get(a.psid) : undefined}
                onJumpToEdits={() => {
                  const target = pendingEditByPsid.get(a.psid);
                  setFilter(target && ruleTypeForAction(target) === 'order_create' ? 'new_orders' : 'edits');
                }}
              />
            ))}
          </div>
          {visible.length > displayLimit && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDisplayLimit((n) => n + 60)}
              >
                Show 60 more ({visible.length - displayLimit} remaining)
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDisplayLimit(visible.length)}
              >
                Show all ({visible.length})
              </Button>
            </div>
          )}
        </div>
      )}

      {dialogs}
    </div>
  );
}
