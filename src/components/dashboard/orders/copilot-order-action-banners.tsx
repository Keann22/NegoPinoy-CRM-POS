'use client';

import React, { useState } from 'react';
import { Check, Clock, Copy, Edit, PauseCircle, Sparkles, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { formatCardAge, formatManilaDateTime } from '@/lib/messenger-ai/card-age';
import type { MessengerAiAction } from '@/types';

function parseWaitUntilMs(staffNote: string | null | undefined): number | null {
  const m = String(staffNote || '').match(/Waiting for customer reply until\s+(\S+)/i);
  if (!m?.[1]) return null;
  const ms = new Date(m[1]).getTime();
  return Number.isFinite(ms) ? ms : null;
}

interface CopilotOrderActionBannersProps {
  cards: MessengerAiAction[];
  busyId: string | null;
  onOpenHold: (card: MessengerAiAction) => void;
  onOpenCancel: (card: MessengerAiAction) => void;
  onOpenEdit: (card: MessengerAiAction) => void;
  onResolveCard: (actionId: string, body: Record<string, unknown>, successTitle: string) => void;
  onReload: () => void;
}

export function CopilotOrderActionBanners({
  cards,
  busyId,
  onOpenHold,
  onOpenCancel,
  onOpenEdit,
  onResolveCard,
  onReload,
}: CopilotOrderActionBannersProps) {
  const { toast } = useToast();
  const [salvageBusyId, setSalvageBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [expandedWaiting, setExpandedWaiting] = useState<Record<string, boolean>>({});

  const callSalvage = async (cardId: string, mode: 'generate' | 'waiting' | 'customer_stays') => {
    setSalvageBusyId(cardId);
    try {
      const res = await fetch('/api/messenger-ai/cancel-salvage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId: cardId, mode }),
      });
      const json = (await res.json()) as { draftReply?: string; error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not update cancel card');
      if (json.draftReply) {
        setDraftReplies((prev) => ({ ...prev, [cardId]: json.draftReply! }));
      }
      if (mode !== 'generate') onReload();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Action failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSalvageBusyId(null);
    }
  };

  return (
    <>
      {cards.map((card) => {
        const age = formatCardAge(card.createdAt);
        const busy = busyId === card.id || salvageBusyId === card.id;

        if (card.proposedPayload.kind === 'order_hold_or_reschedule') {
          const p = card.proposedPayload;
          return (
            <div key={card.id} className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-sm text-amber-900 dark:text-amber-200">
                  <Sparkles className="h-4 w-4 shrink-0" />
                  AI spotted a Ship Hold request ({p.holdKind} · check {p.checkOn})
                </span>
                {age && (
                  <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] bg-background text-muted-foreground">
                    <Clock className="h-3 w-3" /> {age.label}
                  </span>
                )}
              </div>
              {card.chatExcerpt && <p className="text-[11px] text-muted-foreground line-clamp-2">&ldquo;{card.chatExcerpt}&rdquo;</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy} onClick={() => onOpenHold(card)}>
                  <PauseCircle className="h-3.5 w-3.5 mr-1.5" /> Hold order
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onResolveCard(card.id, { handledReason: 'done_myself' }, 'Hold card closed')}
                >
                  Already handled
                </Button>
              </div>
            </div>
          );
        }

        if (card.proposedPayload.kind === 'order_cancel') {
          const p = card.proposedPayload;
          const reply = draftReplies[card.id] ?? card.draftReply;
          const waitUntilMs = parseWaitUntilMs(card.staffNote);
          const isSnoozed = Boolean(waitUntilMs && waitUntilMs > Date.now() && !expandedWaiting[card.id]);
          if (isSnoozed && waitUntilMs) {
            return (
              <div key={card.id} className="rounded-xl border border-border bg-muted/30 px-3.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  Cancel check snoozed — waiting for customer&apos;s reply (returns {formatManilaDateTime(new Date(waitUntilMs).toISOString())}).
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs"
                  onClick={() => setExpandedWaiting((prev) => ({ ...prev, [card.id]: true }))}
                >
                  Show now
                </Button>
              </div>
            );
          }
          return (
            <div key={card.id} className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3.5 text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-sm text-rose-800 dark:text-rose-200">
                  <Sparkles className="h-4 w-4 shrink-0" />
                  AI spotted a Cancel request: {p.reason}
                </span>
                {age && (
                  <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] bg-background text-muted-foreground">
                    <Clock className="h-3 w-3" /> {age.label}
                  </span>
                )}
              </div>
              {reply ? (
                <div className="rounded-lg border border-amber-500/30 bg-background p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                      Save-the-sale reply (Wais na Nanay)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(reply);
                        setCopiedId(card.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold hover:bg-muted"
                    >
                      {copiedId === card.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      {copiedId === card.id ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                  <p className="text-[11px] leading-relaxed">{reply}</p>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {!reply && (
                  <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void callSalvage(card.id, 'generate')}>
                    <Sparkles className="h-3.5 w-3.5 mr-1.5" /> Draft save-the-sale reply
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void callSalvage(card.id, 'waiting')}>
                  Waiting for reply (4h)
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void callSalvage(card.id, 'customer_stays')}>
                  Customer stays
                </Button>
                <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => onOpenCancel(card)}>
                  <XCircle className="h-3.5 w-3.5 mr-1.5" /> Still wants to cancel
                </Button>
              </div>
            </div>
          );
        }

        if (card.proposedPayload.kind === 'order_edit_items' && !card.proposedPayload.createNewOrder) {
          const p = card.proposedPayload;
          return (
            <div key={card.id} className="rounded-xl border border-blue-500/40 bg-blue-500/5 p-3.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-sm text-blue-900 dark:text-blue-200">
                  <Sparkles className="h-4 w-4 shrink-0" />
                  AI spotted an Order Edit ({p.items.length} change{p.items.length === 1 ? '' : 's'})
                </span>
                {age && (
                  <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] bg-background text-muted-foreground">
                    <Clock className="h-3 w-3" /> {age.label}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-foreground/90">
                {p.items.map((it, idx) => (
                  <span key={idx} className="mr-2">
                    <b className="uppercase">{it.op}:</b> {it.quantity}× {it.productName}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy} onClick={() => onOpenEdit(card)}>
                  <Edit className="h-3.5 w-3.5 mr-1.5" /> Edit order
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onResolveCard(card.id, { handledReason: 'done_myself' }, 'Edit card closed')}
                >
                  Already handled
                </Button>
              </div>
            </div>
          );
        }

        return null;
      })}
    </>
  );
}
