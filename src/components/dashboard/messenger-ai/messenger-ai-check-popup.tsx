'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ArrowRight, Siren } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { usePopupSnooze } from '@/hooks/usePopupSnooze';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useMessengerAiPopup } from '@/hooks/useMessengerAiActions';
import { sortByCopilotUrgency } from '@/lib/messenger-ai/urgency';
import { MessengerAiActionCard } from './messenger-ai-action-card';
import { useCopilotReviewHandlers } from './use-copilot-review-handlers';

/** A focused login task list of urgent items (D6). */
const MAX_POPUP_CARDS = 10;

/**
 * Urgent Messenger Check pop-up for Sales (owner, 2026-12-04). The server only returns cards whose
 * rule has Show to Sales + Urgent Pop-up ON and that meet the urgency rules (src/lib/messenger-ai/urgency.ts).
 * Inventory-only staff never poll it. Hidden on pages that already list the checks.
 */
export function MessengerAiCheckPopup() {
  const { userProfile } = useUserProfile();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const canSee = roles.some((r) => r === 'sales' || r === 'owner' || r === 'admin');
  const { actions, busyId, reviewAction, reload } = useMessengerAiPopup(canSee);
  const { minimized, setMinimized } = usePopupSnooze('messenger-ai-check', reload);
  const { cardProps, dialogs, dialogOpen } = useCopilotReviewHandlers({ onReview: reviewAction, busyId, audience: 'sales' });

  const pathname = usePathname();
  const searchParams = useSearchParams();
  // These pages already list every check; don't cover them with the pop-up.
  const suppressed =
    pathname === '/dashboard/tasks' ||
    pathname === '/dashboard/approval-queue' ||
    (pathname === '/dashboard' && searchParams.get('tab') === 'ai-checks');

  const sorted = useMemo(() => sortByCopilotUrgency(actions), [actions]);
  if (!canSee || sorted.length === 0 || suppressed) return null;
  const visibleActions = sorted.slice(0, MAX_POPUP_CARDS);
  const remaining = sorted.length - visibleActions.length;

  if (minimized) {
    return (
      <>
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="fixed bottom-52 left-4 z-50 inline-flex items-center gap-2 rounded-full bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-lg hover:bg-rose-700"
        >
          <Siren className="h-4 w-4" /> {sorted.length} urgent Messenger check{sorted.length === 1 ? '' : 's'}
        </button>
        {dialogs}
      </>
    );
  }

  return (
    <>
      <Dialog open={!dialogOpen} onOpenChange={(o) => { if (!o) setMinimized(true); }}>
        <DialogContent
          className="w-[calc(100vw-1.5rem)] max-w-lg sm:max-w-xl max-h-[85dvh] overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 rounded-xl gap-3"
          onPointerDownOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader className="min-w-0 pr-7 text-left space-y-1">
            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg text-rose-700 dark:text-rose-400">
              <Siren className="h-5 w-5 shrink-0" /> Urgent Messenger Check ({sorted.length})
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm break-words">
              The AI spotted these in Messenger and they need attention now. Handle each one in the CRM, then tap{' '}
              <b>Done — AI is right</b> or <b>Done — AI is wrong</b>. Payment proofs open the order&apos;s Log Payment form pre-filled.
              {remaining > 0 ? ` Showing the top ${visibleActions.length}.` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-3 min-w-0">
            {visibleActions.map((a) => (
              <MessengerAiActionCard key={a.id} action={a} {...cardProps(a)} />
            ))}
          </div>
          <Link
            href="/dashboard?tab=ai-checks"
            onClick={() => setMinimized(true)}
            className="flex items-center justify-center gap-1.5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 text-xs font-semibold transition-colors"
          >
            <span>Open all checks in AI Checks</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Button variant="ghost" className="w-full" onClick={() => setMinimized(true)}>
            Later (comes back in 30 minutes)
          </Button>
        </DialogContent>
      </Dialog>
      {dialogs}
    </>
  );
}
