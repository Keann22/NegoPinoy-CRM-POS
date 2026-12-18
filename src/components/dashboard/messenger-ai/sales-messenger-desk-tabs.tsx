'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, MessageCircleHeart, MessageSquareReply, Siren } from 'lucide-react';
import { ChatFollowupCard } from '@/components/dashboard/chatbot/chat-followup-card';
import { MessengerAiActionCard } from '@/components/dashboard/messenger-ai/messenger-ai-action-card';
import type { MessengerDeskTab } from '@/lib/messenger-ai/messenger-desk';
import type { MessengerAiAction } from '@/types';
import type { ChatFollowup, ChatFollowupAnswer } from '@/types/chat-followups.types';

const MAX_CARDS_PER_TAB = 15;

interface SalesMessengerDeskTabsProps {
  activeTab: MessengerDeskTab;
  onSelectTab: (tab: MessengerDeskTab) => void;
  replyCards: MessengerAiAction[];
  checkCards: MessengerAiAction[];
  urgentCount: number;
  followups: ChatFollowup[];
  defaultIncludePhoto: boolean;
  followupBusyId: string | null;
  cardProps: (a: MessengerAiAction) => Omit<React.ComponentProps<typeof MessengerAiActionCard>, 'action' | 'onOpenChat'>;
  onClose: () => void;
  onSendFollowup: (f: ChatFollowup, draft: string, includePhoto: boolean) => void;
  onAnswerFollowup: (f: ChatFollowup, choice: ChatFollowupAnswer) => void;
  onCopiedFollowup: (ok: boolean) => void;
}

export function SalesMessengerDeskTabs({
  activeTab,
  onSelectTab,
  replyCards,
  checkCards,
  urgentCount,
  followups,
  defaultIncludePhoto,
  followupBusyId,
  cardProps,
  onClose,
  onSendFollowup,
  onAnswerFollowup,
  onCopiedFollowup,
}: SalesMessengerDeskTabsProps) {
  const tabs: Array<{
    key: MessengerDeskTab;
    label: string;
    count: number;
    icon: React.ReactNode;
    urgent?: boolean;
  }> = [
    {
      key: 'reply',
      label: 'Needs reply',
      count: replyCards.length,
      icon: <MessageSquareReply className="h-3.5 w-3.5" />,
    },
    {
      key: 'followups',
      label: 'Follow-ups',
      count: followups.length,
      icon: <MessageCircleHeart className="h-3.5 w-3.5" />,
    },
    {
      key: 'checks',
      label: 'Checks',
      count: checkCards.length,
      icon: urgentCount > 0 ? <Siren className="h-3.5 w-3.5 text-rose-500" /> : <CheckCircle2 className="h-3.5 w-3.5" />,
      urgent: urgentCount > 0,
    },
  ];

  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap gap-1.5 border-b pb-2.5">
        {tabs.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => onSelectTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
                active
                  ? 'bg-primary text-primary-foreground border-primary'
                  : t.urgent
                    ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20'
                    : 'bg-background text-muted-foreground border-border hover:bg-muted'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              <span className="text-[11px] opacity-85">({t.count})</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'reply' && (
        <div className="space-y-3 min-w-0">
          {replyCards.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
              No chats waiting on a sales reply right now.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 min-w-0">
                {replyCards.slice(0, MAX_CARDS_PER_TAB).map((a) => (
                  <MessengerAiActionCard
                    key={a.id}
                    action={a}
                    {...cardProps(a)}
                    onOpenChat={onClose}
                  />
                ))}
              </div>
              {replyCards.length > MAX_CARDS_PER_TAB && (
                <p className="text-[11px] text-center text-muted-foreground">
                  Showing {MAX_CARDS_PER_TAB} of {replyCards.length} chats — open AI Checks to view all.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'followups' && (
        <div className="space-y-3 min-w-0">
          {followups.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
              No follow-ups due right now.
            </p>
          ) : (
            <ul className="space-y-3">
              {followups.map((f) => (
                <ChatFollowupCard
                  key={f.id}
                  f={f}
                  busy={followupBusyId === f.id}
                  defaultIncludePhoto={defaultIncludePhoto}
                  onSendPancake={onSendFollowup}
                  onAnswer={onAnswerFollowup}
                  onCopied={onCopiedFollowup}
                />
              ))}
            </ul>
          )}
        </div>
      )}

      {activeTab === 'checks' && (
        <div className="space-y-3 min-w-0">
          {checkCards.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
              No pending Messenger checks right now.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 min-w-0">
                {checkCards.slice(0, MAX_CARDS_PER_TAB).map((a) => (
                  <MessengerAiActionCard
                    key={a.id}
                    action={a}
                    {...cardProps(a)}
                    onOpenChat={onClose}
                  />
                ))}
              </div>
              {checkCards.length > MAX_CARDS_PER_TAB && (
                <p className="text-[11px] text-center text-muted-foreground">
                  Showing {MAX_CARDS_PER_TAB} of {checkCards.length} checks — open AI Checks to view all.
                </p>
              )}
            </>
          )}
          <Link
            href="/dashboard?tab=ai-checks"
            onClick={onClose}
            className="flex items-center justify-center gap-1.5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 text-xs font-semibold transition-colors"
          >
            <span>Open all in AI Checks</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}
    </div>
  );
}
