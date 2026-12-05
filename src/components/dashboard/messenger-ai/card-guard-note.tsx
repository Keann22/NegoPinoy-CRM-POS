'use client';

import { ShieldAlert } from 'lucide-react';
import type { MessengerAiAction } from '@/types';

/**
 * Card Guard checker label (2026-12-05): a second opinion on whether the card matches the chat.
 * "check" = something looks off (size, color, item, payment type, order); "not_an_action" = the
 * customer may only be asking or deciding. Nothing shown when the checker said OK or didn't run.
 */
export function CardGuardNote({ action }: { action: MessengerAiAction }) {
  const verdict = action.guardVerdict;
  if (verdict !== 'check' && verdict !== 'not_an_action') return null;
  const notes = action.guardNotes ?? [];
  const title = verdict === 'check' ? 'Checker: please verify' : 'Checker: maybe no action needed';
  return (
    <div className="flex gap-2 rounded-xl border border-orange-500/30 bg-orange-500/10 p-2.5 text-orange-800 dark:text-orange-300">
      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0 space-y-0.5">
        <div className="text-[11px] font-bold">{title}</div>
        {notes.length > 0 ? (
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-snug">
            {notes.map((n) => (
              <li key={n} className="break-words">
                {n}
              </li>
            ))}
          </ul>
        ) : (
          verdict === 'not_an_action' && (
            <div className="text-[11px] leading-snug">The customer may only be asking or deciding. Check the chat first.</div>
          )
        )}
      </div>
    </div>
  );
}
