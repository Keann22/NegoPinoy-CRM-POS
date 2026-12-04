'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import type {
  CopilotActionPayload,
  HandledReason,
  MessengerAiAction,
  MessengerAiErrorCategory,
  MessengerAiVerdict,
} from '@/types';
import { copyReplyToastAction } from './copy-reply-toast-action';
import { MessengerAiActionCard } from './messenger-ai-action-card';
import { MessengerAiEditDialog } from './messenger-ai-edit-dialog';
import { MessengerAiRejectDialog } from './messenger-ai-reject-dialog';

export type QueueFilterKey = 'all' | 'payments' | 'edits' | 'holds' | 'cancels' | 'other';

function filterKeyOf(action: MessengerAiAction): Exclude<QueueFilterKey, 'all'> {
  if (action.actionType === 'payment_proof' || action.actionType === 'payment_promise') return 'payments';
  if (action.actionType === 'order_edit_items') return 'edits';
  if (action.actionType === 'order_hold_or_reschedule' || action.actionType === 'bus_shipping_request') return 'holds';
  if (action.actionType === 'order_cancel') return 'cancels';
  return 'other';
}

export function sortQueueActions(list: MessengerAiAction[]): MessengerAiAction[] {
  return [...list].sort((a, b) => {
    const aPay = a.actionType === 'payment_proof' ? 1 : 0;
    const bPay = b.actionType === 'payment_proof' ? 1 : 0;
    if (aPay !== bPay) return bPay - aPay;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

interface MessengerAiQueuePanelProps {
  actions: MessengerAiAction[];
  busyId: string | null;
  onReview: (input: {
    actionId: string;
    verdict: MessengerAiVerdict;
    finalPayload?: CopilotActionPayload;
    errorCategory?: MessengerAiErrorCategory | null;
    staffNote?: string | null;
    handledReason?: HandledReason;
  }) => Promise<{ appliedSummary?: string | null; draftReply?: string | null }>;
  emptyTitle?: string;
  emptyHint?: string;
}

export function MessengerAiQueuePanel({
  actions,
  busyId,
  onReview,
  emptyTitle = 'No pending Messenger AI checks',
  emptyHint = 'Incoming customer messages and GCash/bank payment screenshots will appear here once scanned.',
}: MessengerAiQueuePanelProps) {
  const { toast } = useToast();
  const [filter, setFilter] = useState<QueueFilterKey>('all');
  const [displayLimit, setDisplayLimit] = useState(60);
  const [editing, setEditing] = useState<{ action: MessengerAiAction; payload: CopilotActionPayload } | null>(null);
  const [rejecting, setRejecting] = useState<MessengerAiAction | null>(null);

  const counts = useMemo(() => {
    const c = { all: actions.length, payments: 0, edits: 0, holds: 0, cancels: 0, other: 0 };
    for (const a of actions) c[filterKeyOf(a)]++;
    return c;
  }, [actions]);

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
    () => (filter === 'all' ? sorted : sorted.filter((a) => filterKeyOf(a) === filter)),
    [sorted, filter]
  );

  const handleHandled = async (action: MessengerAiAction, reason: HandledReason) => {
    try {
      // verdict is ignored when handledReason is set (no lesson is saved).
      await onReview({ actionId: action.id, verdict: 'rejected', handledReason: reason });
      toast({ title: 'Card closed', description: 'Nothing was changed and the AI was not marked wrong.' });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Could not close', description: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleConfirm = async (action: MessengerAiAction, payload: CopilotActionPayload) => {
    try {
      const changed = JSON.stringify(payload) !== JSON.stringify(action.proposedPayload);
      const res = await onReview({
        actionId: action.id,
        verdict: changed ? 'edited' : 'correct',
        finalPayload: payload,
      });
      const reply = res.draftReply ?? action.draftReply;
      toast({
        title: res.appliedSummary || 'Applied & verified',
        description: reply ? 'Tap Copy reply, then send it in Business Suite / Messenger.' : undefined,
        action: copyReplyToastAction(reply),
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not apply',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const chips: Array<{ key: QueueFilterKey; label: string; count: number; highlight?: boolean }> = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'payments', label: 'Payments', count: counts.payments, highlight: counts.payments > 0 },
    { key: 'edits', label: 'Edits', count: counts.edits },
    { key: 'holds', label: 'Holds', count: counts.holds },
    { key: 'cancels', label: 'Cancels', count: counts.cancels },
    ...(counts.other > 0 ? [{ key: 'other' as const, label: 'Other', count: counts.other }] : []),
  ];

  return (
    <div className="space-y-4">
      {actions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((ch) => {
            const active = filter === ch.key;
            return (
              <button
                key={ch.key}
                type="button"
                onClick={() => setFilter(ch.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground border-primary'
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
        </div>
      )}

      {visible.length === 0 ? (
        <div className="border-2 border-dashed border-border rounded-2xl p-10 text-center space-y-2">
          <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto opacity-80" />
          <div className="font-bold text-sm">
            {actions.length === 0 ? emptyTitle : 'No checks in this filter'}
          </div>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">{emptyHint}</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {visible.slice(0, displayLimit).map((a) => (
              <MessengerAiActionCard
                key={a.id}
                action={a}
                busy={busyId === a.id}
                pendingEditCard={a.actionType === 'payment_proof' ? pendingEditByPsid.get(a.psid) : undefined}
                onJumpToEdits={() => setFilter('edits')}
                onConfirm={(p) => void handleConfirm(a, p)}
                onEdit={(p) => setEditing({ action: a, payload: p })}
                onReject={() => setRejecting(a)}
                onHandled={(reason) => void handleHandled(a, reason)}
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

      <MessengerAiEditDialog
        action={editing?.action ?? null}
        initialPayload={editing?.payload ?? null}
        open={Boolean(editing)}
        busy={Boolean(editing && busyId === editing.action.id)}
        onOpenChange={(o) => { if (!o) setEditing(null); }}
        onSave={async (editedPayload) => {
          if (!editing) return;
          try {
            const res = await onReview({
              actionId: editing.action.id,
              verdict: 'edited',
              finalPayload: editedPayload,
            });
            const reply = res.draftReply ?? editing.action.draftReply;
            setEditing(null);
            toast({
              title: res.appliedSummary || 'Saved & applied correction',
              description: reply ? 'Tap Copy reply, then send it in Business Suite / Messenger.' : undefined,
              action: copyReplyToastAction(reply),
            });
          } catch (err) {
            toast({
              variant: 'destructive',
              title: 'Could not apply',
              description: err instanceof Error ? err.message : String(err),
            });
          }
        }}
      />

      <MessengerAiRejectDialog
        open={Boolean(rejecting)}
        busy={Boolean(rejecting && busyId === rejecting.id)}
        onOpenChange={(o) => { if (!o) setRejecting(null); }}
        onConfirmReject={async (cat: MessengerAiErrorCategory, note: string | null) => {
          if (!rejecting) return;
          try {
            await onReview({
              actionId: rejecting.id,
              verdict: 'rejected',
              errorCategory: cat,
              staffNote: note,
            });
            setRejecting(null);
            toast({ title: 'Marked wrong — AI saved the lesson' });
          } catch (err) {
            toast({
              variant: 'destructive',
              title: 'Error',
              description: err instanceof Error ? err.message : String(err),
            });
          }
        }}
      />
    </div>
  );
}
