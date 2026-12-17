'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, MessageSquareReply } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useMessengerAiQueue } from '@/hooks/useMessengerAiActions';
import { useUserProfile } from '@/hooks/useUserProfile';
import { MessengerAiActionCard } from '@/components/dashboard/messenger-ai/messenger-ai-action-card';
import { useCopilotReviewHandlers } from '@/components/dashboard/messenger-ai/use-copilot-review-handlers';

/** "2 chats need reply · 1 to give back" (handoff cards the agent already replied on). */
function pillLabel(cards: Array<{ agentRepliedAt?: string | null }>): string {
  const giveBack = cards.filter((c) => c.agentRepliedAt).length;
  const needReply = cards.length - giveBack;
  const parts: string[] = [];
  if (needReply > 0) parts.push(`${needReply} chat${needReply === 1 ? '' : 's'} need reply`);
  if (giveBack > 0) parts.push(`${giveBack} to give back to bot`);
  return parts.join(' · ');
}

/**
 * Non-blocking left-side floating bar pill for Chatbot Escalations ("Needs Sales Reply").
 * Uses the shared useMessengerAiQueue singleton so it adds zero extra polling.
 */
export function ChatbotEscalationPill() {
  const { userProfile } = useUserProfile();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const canSee = roles.some((r) => r === 'sales' || r === 'owner' || r === 'admin');
  const { actions, busyId, reviewAction } = useMessengerAiQueue(canSee);
  const [open, setOpen] = useState(false);

  const escalations = useMemo(
    () => actions.filter((a) => a.actionType === 'chatbot_escalation'),
    [actions]
  );

  const audience = roles.some((r) => r === 'owner' || r === 'admin') ? 'owner' : 'sales';
  const { cardProps, dialogs, dialogOpen } = useCopilotReviewHandlers({
    onReview: reviewAction,
    busyId,
    audience,
  });

  if (!canSee || escalations.length === 0) return null;

  if (!open) {
    return (
      <>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-20 sm:bottom-[19rem] left-4 z-50 inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-lg hover:bg-indigo-700"
        >
          <MessageSquareReply className="h-4 w-4" /> {pillLabel(escalations)}
        </button>
        {dialogs}
      </>
    );
  }

  return (
    <>
      <Dialog open={!dialogOpen} onOpenChange={(o) => { if (!o) setOpen(false); }}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg sm:max-w-xl max-h-[85dvh] overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 rounded-xl gap-3">
          <DialogHeader className="min-w-0 pr-7 text-left space-y-1">
            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg text-indigo-700 dark:text-indigo-400">
              <MessageSquareReply className="h-5 w-5 shrink-0" /> Chats Needing Sales ({escalations.length})
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm break-words">
              The chatbot asked sales to step in on these chats. Reply here or in the full chat, then tap Bot can
              continue (or keep the chat). If you forget, the bot answers again after the customer waits 30 minutes.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-3 min-w-0">
            {escalations.slice(0, 10).map((a) => (
              <MessengerAiActionCard key={a.id} action={a} {...cardProps(a)} onOpenChat={() => setOpen(false)} />
            ))}
          </div>
          {escalations.length > 10 && (
            <p className="text-[11px] text-center text-muted-foreground">
              Showing 10 of {escalations.length} chats — open AI Checks to view all.
            </p>
          )}
          <Link
            href="/dashboard?tab=ai-checks"
            onClick={() => setOpen(false)}
            className="flex items-center justify-center gap-1.5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 text-xs font-semibold transition-colors"
          >
            <span>Open all in AI Checks</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Button variant="ghost" className="w-full" onClick={() => setOpen(false)}>
            Minimize
          </Button>
        </DialogContent>
      </Dialog>
      {dialogs}
    </>
  );
}
