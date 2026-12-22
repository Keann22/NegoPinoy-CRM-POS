'use client';

import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { AlertTriangle, Check, CheckCheck, CreditCard, ExternalLink, Sparkles, Undo2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TableCell, TableRow } from '@/components/ui/table';
import { notifyMessengerAiChanged } from '@/hooks/useMessengerAiActions';
import { useToast } from '@/hooks/use-toast';
import { useUserProfile } from '@/hooks/useUserProfile';
import { startVisibilityResume } from '@/lib/visibility-poll';
import type { MessengerAiAction } from '@/types';

interface OrderAiPaymentRowsProps {
  orderId?: string;
  canEdit?: boolean;
  onOpenLogPayment?: (actionId: string) => void;
  onChanged?: () => void;
  onHasAiRowsChange?: (hasRows: boolean) => void;
}

export function OrderAiPaymentRows({
  orderId,
  canEdit = true,
  onOpenLogPayment,
  onChanged,
  onHasAiRowsChange,
}: OrderAiPaymentRowsProps) {
  const { userProfile } = useUserProfile();
  const { toast } = useToast();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const canSee = Boolean(orderId) && roles.some((r) => r === 'sales' || r === 'owner' || r === 'admin');

  const [pendingCards, setPendingCards] = useState<MessengerAiAction[]>([]);
  const [autoAppliedCards, setAutoAppliedCards] = useState<MessengerAiAction[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!canSee || !orderId) return;
    try {
      const res = await fetch(`/api/messenger-ai/for-order?orderId=${encodeURIComponent(orderId)}&persistProof=1`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        primary?: MessengerAiAction[];
        hints?: MessengerAiAction[];
        autoAppliedPayments?: MessengerAiAction[];
      };
      const pending = [...(data.primary ?? []), ...(data.hints ?? [])].filter((a) => a.actionType === 'payment_proof');
      const auto = data.autoAppliedPayments ?? [];
      setPendingCards(pending);
      setAutoAppliedCards(auto);
      onHasAiRowsChange?.(pending.length > 0 || auto.length > 0);
    } catch {
      // Quietly ignore transient network errors.
    }
  }, [canSee, orderId, onHasAiRowsChange]);

  useEffect(() => {
    if (!canSee) return;
    const onUpdated = () => {
      void load();
    };
    const stopResume = startVisibilityResume(load, { immediate: true, minResumeGapMs: 30_000 });
    window.addEventListener('messenger-ai-updated', onUpdated);
    return () => {
      stopResume();
      window.removeEventListener('messenger-ai-updated', onUpdated);
    };
  }, [canSee, load]);

  if (!canSee || (pendingCards.length === 0 && autoAppliedCards.length === 0)) return null;

  const reviewAction = async (actionId: string, body: Record<string, unknown>, title: string) => {
    setBusyId(actionId);
    try {
      const res = await fetch('/api/messenger-ai/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId, ...body }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not update AI payment');
      toast({ title });
      notifyMessengerAiChanged();
      onChanged?.();
      await load();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Action failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      {autoAppliedCards.map((card) => {
        if (card.proposedPayload.kind !== 'payment_proof') return null;
        const p = card.proposedPayload;
        const busy = busyId === card.id;
        return (
          <TableRow key={`auto-${card.id}`} className="bg-amber-500/10 border-l-4 border-l-amber-500">
            <TableCell>
              <div className="text-xs font-medium">{format(new Date(card.createdAt), 'PPp')}</div>
              {card.attachmentUrl && /^https?:\/\//i.test(card.attachmentUrl) && (
                <a
                  href={card.attachmentUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline"
                >
                  <ExternalLink className="h-3 w-3" /> Receipt
                </a>
              )}
            </TableCell>
            <TableCell>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge className="bg-amber-600 hover:bg-amber-600 text-white text-[10px] px-1.5 py-0">
                  <Sparkles className="h-2.5 w-2.5 mr-1" /> AI Auto-Logged — Verify
                </Badge>
                <span className="text-xs font-semibold">{p.paymentMethod}</span>
                {p.referenceNumber && (
                  <span className="rounded bg-background border px-1.5 py-0.5 font-mono text-[10px]">
                    Ref {p.referenceNumber}
                  </span>
                )}
              </div>
              {canEdit && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={busy}
                    onClick={() =>
                      void reviewAction(card.id, { verdict: 'correct', checkOnly: true }, 'AI auto-logged payment confirmed')
                    }
                  >
                    <Check className="h-3 w-3 mr-1" /> Confirm
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px] text-rose-600 border-rose-500/30 hover:bg-rose-500/10"
                    disabled={busy}
                    onClick={() =>
                      void reviewAction(
                        card.id,
                        { verdict: 'rejected', errorCategory: 'other', staffNote: 'Undone AI auto-log' },
                        'AI auto-logged payment undone'
                      )
                    }
                  >
                    <Undo2 className="h-3 w-3 mr-1" /> Undo AI
                  </Button>
                </div>
              )}
            </TableCell>
            <TableCell className="text-right font-semibold">
              ₱{(p.totalAmount || 0).toFixed(2)}
            </TableCell>
          </TableRow>
        );
      })}

      {pendingCards.map((card) => {
        if (card.proposedPayload.kind !== 'payment_proof') return null;
        const p = card.proposedPayload;
        const busy = busyId === card.id;
        return (
          <TableRow key={`ghost-${card.id}`} className="border-2 border-dashed border-emerald-500/50 bg-emerald-500/5">
            <TableCell>
              <div className="text-xs font-medium">{format(new Date(card.createdAt), 'PPp')}</div>
              {card.attachmentUrl && /^https?:\/\//i.test(card.attachmentUrl) && (
                <a
                  href={card.attachmentUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300 hover:underline"
                >
                  <img
                    src={card.attachmentUrl}
                    alt="AI receipt"
                    className="h-8 w-8 rounded object-cover border border-emerald-500/30"
                  />
                  <span>Receipt</span>
                </a>
              )}
            </TableCell>
            <TableCell>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="border-emerald-500/50 text-emerald-700 dark:text-emerald-300 text-[10px] px-1.5 py-0">
                  <Sparkles className="h-2.5 w-2.5 mr-1" /> AI Detected — Not Logged Yet
                </Badge>
                <span className="text-xs font-semibold">{p.paymentMethod}</span>
                {p.referenceNumber && (
                  <span className="rounded bg-background border px-1.5 py-0.5 font-mono text-[10px]">
                    Ref {p.referenceNumber}
                  </span>
                )}
              </div>
              {p.receiverVerified === false && p.receiverNote && (
                <div className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>{p.receiverNote}</span>
                </div>
              )}
              {canEdit && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {onOpenLogPayment && (
                    <Button
                      type="button"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      disabled={busy}
                      onClick={() => onOpenLogPayment(card.id)}
                    >
                      <CreditCard className="h-3 w-3 mr-1" /> Verify &amp; Log
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px]"
                    disabled={busy}
                    onClick={() =>
                      void reviewAction(card.id, { handledReason: 'already_logged' }, 'Closed — marked as already logged')
                    }
                  >
                    <CheckCheck className="h-3 w-3 mr-1" /> Already Logged
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    disabled={busy}
                    onClick={() =>
                      void reviewAction(
                        card.id,
                        { verdict: 'rejected', errorCategory: 'inquiry_only', staffNote: 'Not a payment' },
                        'Marked as not a payment'
                      )
                    }
                  >
                    <X className="h-3 w-3 mr-1" /> Not a Payment
                  </Button>
                </div>
              )}
            </TableCell>
            <TableCell className="text-right font-semibold text-emerald-700 dark:text-emerald-300">
              ₱{(p.totalAmount || 0).toFixed(2)}
            </TableCell>
          </TableRow>
        );
      })}
    </>
  );
}
