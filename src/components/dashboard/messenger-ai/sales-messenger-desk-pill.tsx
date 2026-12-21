'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { MessageSquareReply, RefreshCw, Siren } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FLOATING_PILL_PRIORITY, FloatingPill } from '@/components/dashboard/floating-pill-stack';
import { useCopilotReviewHandlers } from '@/components/dashboard/messenger-ai/use-copilot-review-handlers';
import { useToast } from '@/hooks/use-toast';
import { useDueFollowups } from '@/hooks/useChatFollowups';
import { useMessengerAiQueue } from '@/hooks/useMessengerAiActions';
import { useUserProfile } from '@/hooks/useUserProfile';
import {
  consumeDeskPreferredTab,
  defaultDeskTab,
  deskCounts,
  deskLabel,
  isDeskSuppressedPath,
  onOpenMessengerDesk,
  splitDeskTabs,
  type MessengerDeskTab,
} from '@/lib/messenger-ai/messenger-desk';
import type { CopilotQueueFilterKey } from '@/lib/messenger-ai/urgency';
import type { ChatFollowup, ChatFollowupAnswer } from '@/types/chat-followups.types';
import { SalesMessengerDeskTabs } from './sales-messenger-desk-tabs';

/**
 * Unified left-side floating pill & dialog for Sales, Owners, and Admins:
 * Needs reply (chatbot escalations) / Follow-ups (24h window) / Checks (Copilot queue).
 * Reads existing shared stores (zero extra polling).
 */
export function SalesMessengerDeskPill() {
  const { toast } = useToast();
  const { userProfile } = useUserProfile();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const canSee = roles.some((r) => r === 'sales' || r === 'owner' || r === 'admin');
  const audience = roles.some((r) => r === 'owner' || r === 'admin') ? 'owner' : 'sales';

  const { actions, busyId, reviewAction, reload: reloadQueue } = useMessengerAiQueue(canSee);
  const {
    followups,
    defaultIncludePhoto,
    autoSendActive,
    busyId: followupBusyId,
    answer: answerFollowupStore,
    sendPancake: sendFollowupStore,
    reload: reloadFollowups,
  } = useDueFollowups(canSee);

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<MessengerDeskTab>('checks');
  const [refreshing, setRefreshing] = useState(false);
  const [checkFilter, setCheckFilter] = useState<CopilotQueueFilterKey>('all');
  const [showAllReply, setShowAllReply] = useState(false);
  const [showAllChecks, setShowAllChecks] = useState(false);

  const pathname = usePathname();
  const searchParams = useSearchParams();
  const suppressed = isDeskSuppressedPath(pathname, searchParams.get('tab'));

  const { reply, checks } = useMemo(() => splitDeskTabs(actions), [actions]);
  const counts = useMemo(() => deskCounts(actions, followups), [actions, followups]);
  const label = useMemo(() => deskLabel(counts), [counts]);
  const countsRef = useRef(counts);
  useEffect(() => {
    countsRef.current = counts;
  }, [counts]);

  useEffect(() => {
    return onOpenMessengerDesk((tab) => {
      consumeDeskPreferredTab();
      setActiveTab(tab ?? defaultDeskTab(countsRef.current));
      setOpen(true);
    });
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([reloadQueue(), reloadFollowups()]);
    } finally {
      setRefreshing(false);
    }
  };

  const { cardProps, dialogs, dialogOpen } = useCopilotReviewHandlers({
    onReview: reviewAction,
    busyId,
    audience,
  });

  const handleOpenClick = () => {
    const remembered = consumeDeskPreferredTab();
    const canUseRemembered =
      (remembered === 'followups' && followups.length > 0) ||
      (remembered === 'checks' && (counts.urgent > 0 || checks.length > 0)) ||
      (remembered === 'reply' && reply.length > 0);
    setActiveTab(canUseRemembered && remembered ? remembered : defaultDeskTab(counts));
    setOpen(true);
  };

  const handleSendFollowup = async (f: ChatFollowup, draft: string, includePhoto: boolean) => {
    try {
      const res = await sendFollowupStore(f.id, draft, includePhoto);
      toast({
        title: res.photoSent ? 'Follow-up + photo sent via Pancake' : 'Follow-up sent via Pancake',
        description: f.customerName ?? undefined,
      });
    } catch (e) {
      toast({
        title: 'Could not send via Pancake',
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      });
    }
  };

  const handleAnswerFollowup = async (f: ChatFollowup, choice: ChatFollowupAnswer) => {
    try {
      await answerFollowupStore(f.id, choice);
      const titles: Record<ChatFollowupAnswer, string> = {
        sent: 'Saved: follow-up sent',
        ordered: 'Nice! Saved as ordered',
        not_needed: 'Okay, no follow-up for this chat',
      };
      toast({ title: titles[choice], description: f.customerName ?? undefined });
    } catch (e) {
      toast({
        title: 'Could not save',
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      });
    }
  };

  if (!canSee) return null;

  if (!open) {
    if (suppressed || counts.totalBadge === 0) return <>{dialogs}</>;
    const hasUrgent = counts.urgent > 0;
    return (
      <>
        <FloatingPill priority={FLOATING_PILL_PRIORITY.desk}>
          <button
            type="button"
            onClick={handleOpenClick}
            data-testid="sales-messenger-desk-pill"
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-white shadow-lg max-w-full text-left ${
              hasUrgent ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {hasUrgent ? (
              <Siren className="h-4 w-4 shrink-0" />
            ) : (
              <MessageSquareReply className="h-4 w-4 shrink-0" />
            )}
            <span className="truncate">{label}</span>
          </button>
        </FloatingPill>
        {dialogs}
      </>
    );
  }

  return (
    <>
      <Dialog open={!dialogOpen} onOpenChange={(o) => { if (!o) setOpen(false); }}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg sm:max-w-xl max-h-[85dvh] overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 rounded-xl gap-3">
          <DialogHeader className="min-w-0 pr-7 text-left space-y-1">
            <div className="flex items-center justify-between gap-2">
              <DialogTitle className="flex items-center gap-2 text-base sm:text-lg text-indigo-700 dark:text-indigo-400">
                <MessageSquareReply className="h-5 w-5 shrink-0" /> Sales Messenger Desk
              </DialogTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs shrink-0"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                <RefreshCw className={`h-3.5 w-3.5 mr-1 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            </div>
            <DialogDescription className="text-xs sm:text-sm break-words">
              Reply to handed-over chats, follow up before the 24-hour window closes, and clear Messenger AI checks in one place.
            </DialogDescription>
          </DialogHeader>
          <SalesMessengerDeskTabs
            audience={audience}
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            replyCards={reply}
            checkCards={checks}
            urgentCount={counts.urgent}
            followups={followups}
            defaultIncludePhoto={defaultIncludePhoto}
            followupAutoSendActive={autoSendActive}
            followupBusyId={followupBusyId}
            cardProps={cardProps}
            onClose={() => setOpen(false)}
            onSendFollowup={(f, draft, includePhoto) => void handleSendFollowup(f, draft, includePhoto)}
            onAnswerFollowup={(f, choice) => void handleAnswerFollowup(f, choice)}
            onCopiedFollowup={(ok) =>
              toast({
                title: ok ? 'Copied to clipboard' : 'Could not copy: select the text and copy it',
              })
            }
            checkFilter={checkFilter}
            onChangeCheckFilter={setCheckFilter}
            showAllReply={showAllReply}
            onChangeShowAllReply={setShowAllReply}
            showAllChecks={showAllChecks}
            onChangeShowAllChecks={setShowAllChecks}
          />
          <Button variant="ghost" className="w-full" onClick={() => setOpen(false)}>
            Minimize
          </Button>
        </DialogContent>
      </Dialog>
      {dialogs}
    </>
  );
}
