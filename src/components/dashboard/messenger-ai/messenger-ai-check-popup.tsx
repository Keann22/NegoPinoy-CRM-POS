'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ArrowRight, Bot } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { usePopupSnooze } from '@/hooks/usePopupSnooze';
import { useToast } from '@/hooks/use-toast';
import { useMessengerAiPopup } from '@/hooks/useMessengerAiActions';
import type { CopilotActionPayload, HandledReason, MessengerAiAction, MessengerAiErrorCategory } from '@/types';
import { copyReplyToastAction } from './copy-reply-toast-action';
import { MessengerAiActionCard } from './messenger-ai-action-card';
import { MessengerAiEditDialog } from './messenger-ai-edit-dialog';
import { sortQueueActions } from './messenger-ai-queue-panel';
import { MessengerAiRejectDialog } from './messenger-ai-reject-dialog';

const MAX_POPUP_CARDS = 3;

/**
 * Sales Verification Pop-up for Messenger AI Copilot.
 * Only surfaces actions whose rule has `show_sales_popup = true` (off by default
 * until owners finish dry-run tuning on /dashboard/approval-queue).
 */
export function MessengerAiCheckPopup() {
  const { toast } = useToast();
  const { actions, busyId, reviewAction, reload } = useMessengerAiPopup();
  const { minimized, setMinimized } = usePopupSnooze('messenger-ai-check', reload);

  const [editing, setEditing] = useState<{ action: MessengerAiAction; payload: CopilotActionPayload } | null>(null);
  const [rejecting, setRejecting] = useState<MessengerAiAction | null>(null);

  const pathname = usePathname();
  const searchParams = useSearchParams();
  // The AI Checks tab already lists every card; don't cover it with the pop-up.
  const onAiChecksTab = pathname === '/dashboard' && searchParams.get('tab') === 'ai-checks';

  const sorted = useMemo(() => sortQueueActions(actions), [actions]);
  if (sorted.length === 0 || onAiChecksTab) return null;
  const visibleActions = sorted.slice(0, MAX_POPUP_CARDS);
  const remaining = sorted.length - visibleActions.length;

  const handleHandled = async (action: MessengerAiAction, reason: HandledReason) => {
    try {
      // verdict is ignored when handledReason is set (no lesson is saved).
      await reviewAction({ actionId: action.id, verdict: 'rejected', handledReason: reason });
      toast({ title: 'Card closed', description: 'Nothing was changed and the AI was not marked wrong.' });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Could not close', description: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleConfirm = async (action: MessengerAiAction, payload: CopilotActionPayload) => {
    try {
      const changed = JSON.stringify(payload) !== JSON.stringify(action.proposedPayload);
      const res = await reviewAction({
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

  const modalDialogs = (
    <>
      <MessengerAiEditDialog
        action={editing?.action ?? null}
        initialPayload={editing?.payload ?? null}
        open={Boolean(editing)}
        busy={Boolean(editing && busyId === editing.action.id)}
        onOpenChange={(o) => { if (!o) setEditing(null); }}
        onSave={async (editedPayload) => {
          if (!editing) return;
          try {
            const res = await reviewAction({
              actionId: editing.action.id,
              verdict: 'edited',
              finalPayload: editedPayload,
            });
            const reply = res.draftReply ?? editing.action.draftReply;
            setEditing(null);
            toast({
              title: res.appliedSummary || 'Saved & applied',
              description: reply ? 'Tap Copy reply, then send it in Business Suite / Messenger.' : undefined,
              action: copyReplyToastAction(reply),
            });
          } catch (err) {
            toast({
              variant: 'destructive',
              title: 'Could not apply correction',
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
            await reviewAction({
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
              title: 'Could not save',
              description: err instanceof Error ? err.message : String(err),
            });
          }
        }}
      />
    </>
  );

  if (minimized) {
    return (
      <>
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="fixed bottom-52 left-4 z-50 inline-flex items-center gap-2 rounded-full bg-blue-700 px-4 py-2 text-sm font-semibold text-white shadow-lg hover:bg-blue-800"
        >
          <Bot className="h-4 w-4" /> {actions.length} Messenger AI check{actions.length === 1 ? '' : 's'}
        </button>
        {modalDialogs}
      </>
    );
  }

  return (
    <>
      <Dialog open={!editing && !rejecting} onOpenChange={(o) => { if (!o) setMinimized(true); }}>
        <DialogContent
          className="w-[calc(100vw-1.5rem)] max-w-lg sm:max-w-xl max-h-[85dvh] overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 rounded-xl gap-3"
          onPointerDownOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader className="min-w-0 pr-7 text-left space-y-1">
            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg text-blue-700 dark:text-blue-400">
              <Bot className="h-5 w-5 shrink-0" /> Messenger AI Check ({sorted.length})
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm break-words">
              Check the AI&apos;s proposed CRM action from Messenger. Nothing is applied or sent until you tap <b>Tama</b> or <b>Edit</b>.
              {remaining > 0 ? ` Showing top ${visibleActions.length} (payment screenshots first).` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 min-w-0">
            {visibleActions.map((a) => (
              <MessengerAiActionCard
                key={a.id}
                action={a}
                busy={busyId === a.id}
                onConfirm={(p) => void handleConfirm(a, p)}
                onEdit={(p) => setEditing({ action: a, payload: p })}
                onReject={() => setRejecting(a)}
              onHandled={(reason) => void handleHandled(a, reason)}
              />
            ))}
          </div>
          {remaining > 0 && (
            <Link
              href="/dashboard?tab=ai-checks"
              onClick={() => setMinimized(true)}
              className="flex items-center justify-center gap-1.5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 text-xs font-semibold transition-colors"
            >
              <span>View all {sorted.length} in AI Checks tab</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
          <Button variant="ghost" className="w-full" onClick={() => setMinimized(true)}>
            Later (comes back in 30 minutes)
          </Button>
        </DialogContent>
      </Dialog>
      {modalDialogs}
    </>
  );
}
