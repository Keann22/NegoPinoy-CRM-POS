'use client';

import React from 'react';
import { AlertTriangle, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatCardAge } from '@/lib/messenger-ai/card-age';
import type { MessengerAiAction } from '@/types';

interface CopilotPaymentStripProps {
  activeCard: MessengerAiAction | null;
  suggestedCard: MessengerAiAction | null;
  onAcceptSuggestion: (card: MessengerAiAction) => void;
  onDismissSuggestion: () => void;
  onUnlinkActive: () => void;
}

export function CopilotPaymentStrip({
  activeCard,
  suggestedCard,
  onAcceptSuggestion,
  onDismissSuggestion,
  onUnlinkActive,
}: CopilotPaymentStripProps) {
  if (activeCard && activeCard.proposedPayload.kind === 'payment_proof') {
    const p = activeCard.proposedPayload;
    const age = formatCardAge(activeCard.createdAt);
    return (
      <div className="rounded-lg border border-blue-500/35 bg-blue-500/5 px-3 py-2 text-xs space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-blue-800 dark:text-blue-200">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            Pre-filled from Messenger AI · ₱{p.totalAmount.toLocaleString('en-PH')} ({p.paymentMethod})
            {age ? ` · ${age.label}` : ''}
          </span>
          <button
            type="button"
            onClick={onUnlinkActive}
            className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5"
          >
            <X className="h-3 w-3" /> Unlink
          </button>
        </div>
        {p.receiverVerified === false && p.receiverNote && (
          <div className="flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>{p.receiverNote}</span>
          </div>
        )}
      </div>
    );
  }

  if (suggestedCard && suggestedCard.proposedPayload.kind === 'payment_proof') {
    const p = suggestedCard.proposedPayload;
    const age = formatCardAge(suggestedCard.createdAt);
    const hasPhoto = Boolean(suggestedCard.attachmentUrl && /^https?:\/\//i.test(suggestedCard.attachmentUrl));
    const hasMultiOpen = (suggestedCard.openOrdersSnapshot?.length ?? 0) >= 2;
    return (
      <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium text-emerald-900 dark:text-emerald-200 min-w-0">
            {hasPhoto && suggestedCard.attachmentUrl && (
              <a href={suggestedCard.attachmentUrl} target="_blank" rel="noreferrer" className="shrink-0">
                <img
                  src={suggestedCard.attachmentUrl}
                  alt="AI receipt preview"
                  className="h-9 w-9 rounded object-cover border border-emerald-500/35"
                />
              </a>
            )}
            <div className="flex items-center gap-1.5 flex-wrap">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>
                AI saw a <b>₱{p.totalAmount.toLocaleString('en-PH')} {p.paymentMethod}</b> from this customer
                {age ? ` (${age.label})` : ''}.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button type="button" size="sm" className="h-7 text-xs" onClick={() => onAcceptSuggestion(suggestedCard)}>
              {hasPhoto ? 'Use AI Receipt & Photo' : 'Use AI Details'}
            </Button>
            <button
              type="button"
              onClick={onDismissSuggestion}
              aria-label="Dismiss AI suggestion"
              className="p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        {hasMultiOpen && (
          <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>Customer has 2+ open orders — double-check the order #.</span>
          </div>
        )}
      </div>
    );
  }

  return null;
}
