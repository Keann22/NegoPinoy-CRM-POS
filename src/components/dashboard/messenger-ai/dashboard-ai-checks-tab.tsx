'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Bot, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useMessengerAiQueue } from '@/hooks/useMessengerAiActions';
import { MessengerAiQueuePanel } from './messenger-ai-queue-panel';

export function DashboardTabSync({
  onTab,
}: {
  onTab: (tab: 'overview' | 'ai-checks') => void;
}) {
  const searchParams = useSearchParams();
  const tab = searchParams.get('tab');
  useEffect(() => {
    onTab(tab === 'ai-checks' ? 'ai-checks' : 'overview');
  }, [tab, onTab]);
  return null;
}

export function DashboardAiChecksTab({ isManagement }: { isManagement: boolean }) {
  const { actions, loading, busyId, reviewAction, reload } = useMessengerAiQueue(true);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Bot className="w-5 h-5 text-blue-600" />
            Messenger AI Checks ({actions.length})
          </h2>
          <p className="text-xs text-muted-foreground">
            Urgent checks come first. Handle each one in the CRM, then tap Done — AI is right or Done — AI is wrong. Payment proofs open the order&apos;s Log Payment form pre-filled.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {isManagement && (
            <Link href="/dashboard/approval-queue">
              <Button variant="outline" size="sm">
                <SlidersHorizontal className="w-4 h-4 mr-1.5" />
                Accuracy &amp; Rules
              </Button>
            </Link>
          )}
        </div>
      </div>

      {loading && actions.length === 0 ? (
        <div className="py-12 text-center text-xs text-muted-foreground">Loading AI checks...</div>
      ) : (
        <MessengerAiQueuePanel
          actions={actions}
          busyId={busyId}
          onReview={reviewAction}
          audience="sales"
          emptyTitle="All caught up — no pending AI checks"
          emptyHint="When customers send payment proofs or order requests on Messenger, they appear here once enabled."
        />
      )}
    </div>
  );
}
