'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCheck, Clock, CreditCard, ExternalLink, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { notifyMessengerAiChanged } from '@/hooks/useMessengerAiActions';
import { useToast } from '@/hooks/use-toast';
import { useUserProfile } from '@/hooks/useUserProfile';
import { formatCardAge } from '@/lib/messenger-ai/card-age';
import { MessengerAiOrderSearch } from '@/components/dashboard/messenger-ai/messenger-ai-order-search';
import { CopilotOrderActionBanners } from './copilot-order-action-banners';
import type { MessengerAiAction } from '@/types';

interface CopilotOrderBannerProps {
  orderId: string;
  onOpenLogPayment: (actionId: string) => void;
  onOpenHold?: (card: MessengerAiAction) => void;
  onOpenCancel?: (card: MessengerAiAction) => void;
  onOpenEdit?: (card: MessengerAiAction) => void;
}

export function CopilotOrderBanner({
  orderId,
  onOpenLogPayment,
  onOpenHold,
  onOpenCancel,
  onOpenEdit,
}: CopilotOrderBannerProps) {
  const { userProfile } = useUserProfile();
  const { toast } = useToast();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const canSee = roles.some((r) => r === 'sales' || r === 'owner' || r === 'admin');

  const [primaryPayments, setPrimaryPayments] = useState<MessengerAiAction[]>([]);
  const [primaryOther, setPrimaryOther] = useState<MessengerAiAction[]>([]);
  const [hints, setHints] = useState<MessengerAiAction[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pickingOrderForId, setPickingOrderForId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!canSee || !orderId) return;
    try {
      const res = await fetch(`/api/messenger-ai/for-order?orderId=${encodeURIComponent(orderId)}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { primary?: MessengerAiAction[]; hints?: MessengerAiAction[] };
      const prim = data.primary ?? [];
      setPrimaryPayments(prim.filter((a) => a.actionType === 'payment_proof'));
      setPrimaryOther(
        prim.filter((a) => ['order_hold_or_reschedule', 'order_cancel', 'order_edit_items'].includes(a.actionType))
      );
      setHints((data.hints ?? []).filter((a) => a.actionType === 'payment_proof'));
    } catch {
      // Quietly ignore transient network errors on banner fetch.
    }
  }, [canSee, orderId]);

  useEffect(() => {
    void load();
    const onChanged = () => void load();
    const onVis = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('messenger-ai-updated', onChanged);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('messenger-ai-updated', onChanged);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);

  if (!canSee || (primaryPayments.length === 0 && primaryOther.length === 0 && hints.length === 0)) return null;

  const resolveCard = async (
    actionId: string,
    body: Record<string, unknown>,
    successTitle: string
  ) => {
    setBusyId(actionId);
    try {
      const res = await fetch('/api/messenger-ai/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId, ...body }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not update card');
      toast({ title: successTitle });
      notifyMessengerAiChanged();
      await load();
    } catch (err) {
      toast({ variant: 'destructive', title: 'Action failed', description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="px-6 pb-4 space-y-2.5">
      {primaryPayments.map((card) => {
        if (card.proposedPayload.kind !== 'payment_proof') return null;
        const p = card.proposedPayload;
        const age = formatCardAge(card.createdAt);
        const busy = busyId === card.id;
        return (
          <div
            key={card.id}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3.5 text-xs space-y-2.5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 font-bold text-sm text-emerald-800 dark:text-emerald-300">
                    <Sparkles className="h-4 w-4 shrink-0" />
                    AI spotted a ₱{p.totalAmount.toLocaleString('en-PH')} {p.paymentMethod} payment
                  </span>
                  {p.referenceNumber && (
                    <span className="rounded bg-background px-1.5 py-0.5 font-mono text-[11px] border">
                      Ref {p.referenceNumber}
                    </span>
                  )}
                  {age && (
                    <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium text-muted-foreground bg-background">
                      <Clock className="h-3 w-3" /> {age.label}
                    </span>
                  )}
                </div>
                {p.receiverVerified === false && p.receiverNote && (
                  <div className="flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{p.receiverNote}</span>
                  </div>
                )}
                {card.chatExcerpt && (
                  <p className="text-[11px] text-muted-foreground line-clamp-2">&ldquo;{card.chatExcerpt}&rdquo;</p>
                )}
              </div>

              <Link
                href={`/dashboard/chat?psid=${encodeURIComponent(card.psid)}`}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline shrink-0"
              >
                Open Chat <ExternalLink className="h-3 w-3" />
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" disabled={busy} onClick={() => onOpenLogPayment(card.id)}>
                <CreditCard className="h-3.5 w-3.5 mr-1.5" />
                Log this payment
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void resolveCard(card.id, { handledReason: 'already_logged' }, 'Closed — marked as already logged')
                }
              >
                <CheckCheck className="h-3.5 w-3.5 mr-1.5" />
                Already logged
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void resolveCard(
                    card.id,
                    { verdict: 'rejected', errorCategory: 'inquiry_only', staffNote: 'Not a payment' },
                    'Marked as not a payment'
                  )
                }
              >
                <X className="h-3.5 w-3.5 mr-1" />
                Not a payment
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setPickingOrderForId((prev) => (prev === card.id ? null : card.id))}
              >
                Not this order
              </Button>
            </div>
            {pickingOrderForId === card.id && (
              <div className="rounded-lg border bg-background p-2.5 space-y-2">
                <div className="font-semibold text-[11px]">Pick the right order for this payment:</div>
                <div className="flex flex-wrap gap-1.5">
                  {(card.openOrdersSnapshot || [])
                    .filter((o) => o.id !== orderId)
                    .map((o) => (
                      <a
                        key={o.id}
                        href={`/dashboard/orders/${o.id}?copilotAction=${encodeURIComponent(card.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border bg-muted/50 hover:bg-muted px-2.5 py-1 text-[11px] font-semibold"
                      >
                        Log on {o.shortId} (Bal ₱{o.balanceDue.toLocaleString('en-PH')}) ↗
                      </a>
                    ))}
                </div>
                <MessengerAiOrderSearch
                  excludeIds={[orderId]}
                  copilotActionId={card.id}
                  onPick={() => undefined}
                />
              </div>
            )}
          </div>
        );
      })}

      {hints.map((card) => {
        if (card.proposedPayload.kind !== 'payment_proof') return null;
        const p = card.proposedPayload;
        const age = formatCardAge(card.createdAt);
        return (
          <div
            key={card.id}
            className="rounded-xl border border-amber-500/35 bg-amber-500/5 px-3.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex flex-wrap items-center gap-1.5 text-amber-900 dark:text-amber-200">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>
                AI saw a <b>₱{p.totalAmount.toLocaleString('en-PH')} {p.paymentMethod}</b> from this customer
                {age ? ` (${age.label})` : ''}
                {p.orderId ? ` on #${p.orderId.slice(0, 7).toUpperCase()}` : ''}. Is it for this order?
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => onOpenLogPayment(card.id)}>
                Log on this order
              </Button>
              {p.orderId && (
                <Link href={`/dashboard/orders/${p.orderId}`} className="text-[11px] font-semibold text-primary hover:underline">
                  View #{p.orderId.slice(0, 7).toUpperCase()}
                </Link>
              )}
            </div>
          </div>
        );
      })}
      {primaryOther.length > 0 && (
        <CopilotOrderActionBanners
          cards={primaryOther}
          busyId={busyId}
          onOpenHold={(c) => onOpenHold?.(c)}
          onOpenCancel={(c) => onOpenCancel?.(c)}
          onOpenEdit={(c) => onOpenEdit?.(c)}
          onResolveCard={(id, body, title) => void resolveCard(id, body, title)}
          onReload={() => void load()}
        />
      )}
    </div>
  );
}
