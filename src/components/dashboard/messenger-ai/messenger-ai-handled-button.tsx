'use client';

import React, { useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { HANDLED_REASONS, type HandledReason } from '@/types';

/**
 * "Already handled": closes a card that staff dealt with outside Copilot (no order yet, logged
 * it by hand, just a question). Unlike Mali it doesn't teach the AI a mistake.
 */
export function MessengerAiHandledButton({
  busy,
  onHandled,
}: {
  busy: boolean;
  onHandled: (reason: HandledReason) => void;
}) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={() => setOpen(true)}
        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-background hover:bg-muted border border-border text-muted-foreground text-xs font-semibold transition-all disabled:opacity-50"
      >
        <CheckCheck className="w-3.5 h-3.5" />
        <span>Already handled</span>
      </button>
    );
  }

  return (
    <div className="w-full border border-border rounded-xl p-2 space-y-1.5 bg-muted/30">
      <div className="text-[10px] font-semibold text-muted-foreground">
        Close this card without changing anything. Why?
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(HANDLED_REASONS) as HandledReason[]).map((key) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            onClick={() => onHandled(key)}
            className="px-2.5 py-1 rounded-lg bg-background hover:bg-muted border border-border text-[11px] font-semibold disabled:opacity-50"
          >
            {HANDLED_REASONS[key]}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="px-2.5 py-1 rounded-lg text-[11px] text-muted-foreground hover:underline"
        >
          Back
        </button>
      </div>
    </div>
  );
}
