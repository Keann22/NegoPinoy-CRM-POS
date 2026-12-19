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
import {
  isDeskSuppressedPath,
  openMessengerDesk,
  preferredDeskTabForActions,
  rememberDeskPreferredTab,
} from '@/lib/messenger-ai/messenger-desk';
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
  const isManagement = roles.some((r) => r === 'owner' || r === 'admin');
  const canSee = isManagement || roles.some((r) => r === 'sales');
  const { actions, busyId, reviewAction, reload } = useMessengerAiPopup(canSee);
  const { minimized, setMinimized } = usePopupSnooze('messenger-ai-check', reload);
  const { cardProps, dialogs, dialogOpen } = useCopilotReviewHandlers({ onReview: reviewAction, busyId, audience: 'sales' });

  const pathname = usePathname();
  const searchParams = useSearchParams();
  // These pages already list every check; don't cover them with the pop-up.
  const suppressed = isDeskSuppressedPath(pathname, searchParams.get('tab'));

  const sorted = useMemo(() => sortByCopilotUrgency(actions), [actions]);
  if (!canSee || sorted.length === 0 || suppressed) return null;
  const visibleActions = sorted.slice(0, MAX_POPUP_CARDS);
  const remaining = sorted.length - visibleActions.length;

  const snooze = () => {
    rememberDeskPreferredTab('checks');
    setMinimized(true);
  };

  if (minimized) {
    return <>{dialogs}</>;
  }

  return (
    <>
      <Dialog open={!dialogOpen} onOpenChange={(o) => { if (!o) snooze(); }}>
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
          {isManagement ? (
            <Link
              href="/dashboard/approval-queue"
              onClick={snooze}
              className="flex items-center justify-center gap-1.5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 text-xs font-semibold transition-colors"
            >
              <span>Open all in AI Copilot &amp; Queue</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => {
                snooze();
                openMessengerDesk(preferredDeskTabForActions(sorted));
              }}
              className="flex items-center justify-center gap-1.5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 text-xs font-semibold transition-colors"
            >
              <span>Open all in Messenger Desk</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
          <Button variant="ghost" className="w-full" onClick={snooze}>
            Later (comes back in 30 minutes)
          </Button>
        </DialogContent>
      </Dialog>
      {dialogs}
    </>
  );
}
