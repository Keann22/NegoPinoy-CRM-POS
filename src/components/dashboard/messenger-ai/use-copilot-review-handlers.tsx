'use client';

import React, { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import type { ReviewActionInput } from '@/hooks/useMessengerAiActions';
import type {
  CopilotActionPayload,
  CopilotCardAudience,
  HandledReason,
  MessengerAiAction,
  MessengerAiErrorCategory,
} from '@/types';
import { HANDLED_REASONS } from '@/types';
import { copyReplyToastAction } from './copy-reply-toast-action';
import { CopilotNewOrderLauncher } from './copilot-new-order-launcher';
import { MessengerAiEditDialog } from './messenger-ai-edit-dialog';
import { MessengerAiRejectDialog } from './messenger-ai-reject-dialog';

type ReviewFn = (input: ReviewActionInput) => Promise<{ appliedSummary?: string | null; draftReply?: string | null }>;

/**
 * Shared card handlers for the AI Checks list, the Tasks page section and the Urgent Pop-up:
 * Apply / Edit / Done — AI is right / Done — AI is wrong, plus the Edit and Reject dialogs.
 * Only owners get the "Copy reply" toast (Sales don't see draft replies, D2).
 */
export function useCopilotReviewHandlers({
  onReview,
  busyId,
  audience,
}: {
  onReview: ReviewFn;
  busyId: string | null;
  audience: CopilotCardAudience;
}) {
  const { toast } = useToast();
  const [editing, setEditing] = useState<{ action: MessengerAiAction; payload: CopilotActionPayload } | null>(null);
  const [rejecting, setRejecting] = useState<MessengerAiAction | null>(null);
  const [newOrderAction, setNewOrderAction] = useState<MessengerAiAction | null>(null);

  const fail = (title: string, err: unknown) =>
    toast({ variant: 'destructive', title, description: err instanceof Error ? err.message : String(err) });

  const appliedToast = (title: string, reply: string | null | undefined) => {
    const showReply = audience === 'owner' && Boolean(reply);
    toast({
      title,
      description: showReply ? 'Tap Copy reply, then send it in Business Suite / Messenger.' : undefined,
      action: showReply ? copyReplyToastAction(reply) : undefined,
    });
  };

  const handleConfirm = async (action: MessengerAiAction, payload: CopilotActionPayload) => {
    try {
      const changed = JSON.stringify(payload) !== JSON.stringify(action.proposedPayload);
      const res = await onReview({ actionId: action.id, verdict: changed ? 'edited' : 'correct', finalPayload: payload });
      appliedToast(res.appliedSummary || 'Applied & verified', res.draftReply ?? action.draftReply);
    } catch (err) {
      fail('Could not apply', err);
    }
  };

  const handleMarkDoneRight = async (action: MessengerAiAction) => {
    try {
      await onReview({ actionId: action.id, verdict: 'correct', checkOnly: true });
      toast({ title: 'Marked done — AI graded correct', description: 'Nothing was changed in the CRM by this card.' });
    } catch (err) {
      fail('Could not mark done', err);
    }
  };

  const handleCloseAsHandled = async (
    action: MessengerAiAction,
    reason: HandledReason,
    opts?: { silent?: boolean }
  ) => {
    try {
      await onReview({ actionId: action.id, verdict: 'correct', handledReason: reason });
      if (!opts?.silent) {
        toast({ title: `Closed — ${HANDLED_REASONS[reason]}` });
      }
    } catch (err) {
      fail('Could not close card', err);
    }
  };

  const handleHandBackFolded = async (handoffCardId: string, reason: HandledReason) => {
    try {
      await onReview({ actionId: handoffCardId, verdict: 'correct', handledReason: reason });
      toast({ title: `Closed — ${HANDLED_REASONS[reason]}` });
    } catch (err) {
      fail('Could not update chat hand-back', err);
    }
  };

  const dialogs = (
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
            const res = await onReview({ actionId: editing.action.id, verdict: 'edited', finalPayload: editedPayload });
            const reply = res.draftReply ?? editing.action.draftReply;
            setEditing(null);
            appliedToast(res.appliedSummary || 'Saved & applied correction', reply);
          } catch (err) {
            fail('Could not apply', err);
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
            await onReview({ actionId: rejecting.id, verdict: 'rejected', errorCategory: cat, staffNote: note });
            setRejecting(null);
            toast({ title: 'Marked wrong — AI saved the lesson' });
          } catch (err) {
            fail('Could not save', err);
          }
        }}
      />
      <CopilotNewOrderLauncher action={newOrderAction} onClose={() => setNewOrderAction(null)} />
    </>
  );

  /** Props to spread onto a MessengerAiActionCard. */
  const cardProps = (a: MessengerAiAction) => ({
    audience,
    busy: busyId === a.id,
    foldedBusy: Boolean(a.foldedHandoff && busyId === a.foldedHandoff.cardId),
    onConfirm: (p: CopilotActionPayload) => void handleConfirm(a, p),
    onEdit: (p: CopilotActionPayload) => setEditing({ action: a, payload: p }),
    onReject: () => setRejecting(a),
    onMarkDoneRight: () => void handleMarkDoneRight(a),
    onCloseAsHandled: (reason: HandledReason, opts?: { silent?: boolean }) =>
      handleCloseAsHandled(a, reason, opts),
    onHandBackFolded: (handoffCardId: string, reason: HandledReason) =>
      void handleHandBackFolded(handoffCardId, reason),
    onCreateNewOrder: () => setNewOrderAction(a),
  });

  return { cardProps, dialogs, dialogOpen: Boolean(editing || rejecting || newOrderAction) };
}
