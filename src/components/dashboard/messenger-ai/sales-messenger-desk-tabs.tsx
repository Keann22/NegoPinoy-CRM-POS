'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, MessageCircleHeart, MessageSquareReply, Siren } from 'lucide-react';
import { ChatFollowupCard } from '@/components/dashboard/chatbot/chat-followup-card';
import { MessengerAiActionCard } from '@/components/dashboard/messenger-ai/messenger-ai-action-card';
import {
  hasVisibleFilterVariety,
  resolveActiveCheckFilter,
  type MessengerDeskTab,
} from '@/lib/messenger-ai/messenger-desk';
import {
  evaluateCopilotUrgency,
  queueFilterKeyOf,
  ruleTypeForAction,
  type CopilotQueueFilterKey,
} from '@/lib/messenger-ai/urgency';
import type { CopilotCardAudience, MessengerAiAction } from '@/types';
import type { ChatFollowup, ChatFollowupAnswer } from '@/types/chat-followups.types';

const INITIAL_CARDS_PER_TAB = 15;

interface SalesMessengerDeskTabsProps {
  audience: CopilotCardAudience;
  activeTab: MessengerDeskTab;
  onSelectTab: (tab: MessengerDeskTab) => void;
  replyCards: MessengerAiAction[];
  checkCards: MessengerAiAction[];
  urgentCount: number;
  followups: ChatFollowup[];
  defaultIncludePhoto: boolean;
  followupAutoSendActive?: boolean;
  followupBusyId: string | null;
  cardProps: (a: MessengerAiAction) => Omit<React.ComponentProps<typeof MessengerAiActionCard>, 'action' | 'onOpenChat'>;
  onClose: () => void;
  onSendFollowup: (f: ChatFollowup, draft: string, includePhoto: boolean) => void;
  onAnswerFollowup: (f: ChatFollowup, choice: ChatFollowupAnswer) => void;
  onCopiedFollowup: (ok: boolean) => void;
  checkFilter: CopilotQueueFilterKey;
  onChangeCheckFilter: (next: CopilotQueueFilterKey) => void;
  showAllReply: boolean;
  onChangeShowAllReply: (next: boolean) => void;
  showAllChecks: boolean;
  onChangeShowAllChecks: (next: boolean) => void;
}

export function SalesMessengerDeskTabs({
  audience,
  activeTab,
  onSelectTab,
  replyCards,
  checkCards,
  urgentCount,
  followups,
  defaultIncludePhoto,
  followupAutoSendActive = false,
  followupBusyId,
  cardProps,
  onClose,
  onSendFollowup,
  onAnswerFollowup,
  onCopiedFollowup,
  checkFilter,
  onChangeCheckFilter,
  showAllReply,
  onChangeShowAllReply,
  showAllChecks,
  onChangeShowAllChecks,
}: SalesMessengerDeskTabsProps) {

  const urgentIds = useMemo(
    () => new Set(checkCards.filter((a) => evaluateCopilotUrgency(a).isUrgent).map((a) => a.id)),
    [checkCards]
  );

  const checkCounts = useMemo(() => {
    const c = {
      all: checkCards.length,
      urgent: urgentIds.size,
      payments: 0,
      new_orders: 0,
      edits: 0,
      holds: 0,
      cancels: 0,
      promises: 0,
      other: 0,
    };
    for (const a of checkCards) {
      const k = queueFilterKeyOf(ruleTypeForAction(a));
      if (k !== 'escalations') c[k]++;
    }
    return c;
  }, [checkCards, urgentIds]);

  const checkChips = useMemo(
    () =>
      [
        { key: 'all' as const, label: 'All', count: checkCounts.all },
        { key: 'urgent' as const, label: 'Urgent', count: checkCounts.urgent, highlight: checkCounts.urgent > 0 },
        { key: 'payments' as const, label: 'Payments', count: checkCounts.payments, highlight: checkCounts.payments > 0 },
        { key: 'new_orders' as const, label: 'New Orders', count: checkCounts.new_orders, highlight: checkCounts.new_orders > 0 },
        { key: 'edits' as const, label: 'Edits', count: checkCounts.edits },
        { key: 'holds' as const, label: 'Holds', count: checkCounts.holds },
        { key: 'cancels' as const, label: 'Cancels', count: checkCounts.cancels },
        { key: 'promises' as const, label: 'Promises', count: checkCounts.promises },
        { key: 'other' as const, label: 'Other', count: checkCounts.other },
      ].filter((ch) => ch.key === 'all' || ch.count > 0),
    [checkCounts]
  );

  const availableChipKeys = useMemo(() => new Set(checkChips.map((ch) => ch.key)), [checkChips]);
  const activeCheckFilter = resolveActiveCheckFilter(checkFilter, availableChipKeys);
  const showCheckChips = checkCards.length > 0 && hasVisibleFilterVariety(checkChips, checkCards.length);

  const pendingEditByPsid = useMemo(() => {
    const map = new Map<string, MessengerAiAction>();
    for (const a of checkCards) {
      if (a.actionType === 'order_edit_items' && !map.has(a.psid)) {
        map.set(a.psid, a);
      }
    }
    return map;
  }, [checkCards]);

  const jumpToPendingEdit = (psid: string) => {
    const target = pendingEditByPsid.get(psid);
    onSelectTab('checks');
    onChangeCheckFilter(target && ruleTypeForAction(target) === 'order_create' ? 'new_orders' : 'edits');
    onChangeShowAllChecks(false);
  };

  const visibleChecks = useMemo(() => {
    if (activeCheckFilter === 'all') return checkCards;
    if (activeCheckFilter === 'urgent') return checkCards.filter((a) => urgentIds.has(a.id));
    return checkCards.filter((a) => queueFilterKeyOf(ruleTypeForAction(a)) === activeCheckFilter);
  }, [checkCards, activeCheckFilter, urgentIds]);

  const effectiveReplyLimit = showAllReply ? replyCards.length : INITIAL_CARDS_PER_TAB;
  const effectiveChecksLimit = showAllChecks ? visibleChecks.length : INITIAL_CARDS_PER_TAB;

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
                {replyCards.slice(0, effectiveReplyLimit).map((a) => (
                  <MessengerAiActionCard
                    key={a.id}
                    action={a}
                    {...cardProps(a)}
                    pendingEditCard={a.actionType === 'payment_proof' ? pendingEditByPsid.get(a.psid) : undefined}
                    onJumpToEdits={() => jumpToPendingEdit(a.psid)}
                    onOpenChat={onClose}
                  />
                ))}
              </div>
              {replyCards.length > INITIAL_CARDS_PER_TAB && (
                <button
                  type="button"
                  onClick={() => onChangeShowAllReply(!showAllReply)}
                  className="w-full rounded-lg border py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted"
                >
                  {showAllReply ? `Show top ${INITIAL_CARDS_PER_TAB}` : `Show all ${replyCards.length} chats`}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'followups' && (
        <div className="space-y-3 min-w-0">
          {followups.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
              {followupAutoSendActive
                ? 'Auto-send follow-ups is ON (8 AM–9 PM PHT). Follow-ups are sent automatically; only failed sends appear here.'
                : 'No follow-ups due right now.'}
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
          {showCheckChips && (
            <div className="flex flex-wrap items-center gap-1">
              {checkChips.map((ch) => {
                const active = activeCheckFilter === ch.key;
                return (
                  <button
                    key={ch.key}
                    type="button"
                    onClick={() => {
                      onChangeCheckFilter(ch.key);
                      onChangeShowAllChecks(false);
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors ${
                      active
                        ? 'bg-primary text-primary-foreground border-primary'
                        : ch.highlight && ch.key === 'urgent'
                          ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20'
                          : ch.highlight
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                            : 'bg-background text-muted-foreground border-border hover:bg-muted'
                    }`}
                  >
                    <span>{ch.label}</span>
                    <span className="opacity-75">({ch.count})</span>
                  </button>
                );
              })}
            </div>
          )}

          {visibleChecks.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
              {checkCards.length === 0 ? 'No pending Messenger checks right now.' : 'No checks match this filter.'}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 min-w-0">
                {visibleChecks.slice(0, effectiveChecksLimit).map((a) => (
                  <MessengerAiActionCard
                    key={a.id}
                    action={a}
                    {...cardProps(a)}
                    pendingEditCard={a.actionType === 'payment_proof' ? pendingEditByPsid.get(a.psid) : undefined}
                    onJumpToEdits={() => jumpToPendingEdit(a.psid)}
                    onOpenChat={onClose}
                  />
                ))}
              </div>
              {visibleChecks.length > INITIAL_CARDS_PER_TAB && (
                <button
                  type="button"
                  onClick={() => onChangeShowAllChecks(!showAllChecks)}
                  className="w-full rounded-lg border py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted"
                >
                  {showAllChecks ? `Show top ${INITIAL_CARDS_PER_TAB}` : `Show all ${visibleChecks.length} checks`}
                </button>
              )}
            </>
          )}

          {audience === 'owner' && (
            <Link
              href="/dashboard/approval-queue"
              onClick={onClose}
              className="flex items-center justify-center gap-1.5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2 px-3 text-xs font-semibold transition-colors"
            >
              <span>Open AI Copilot &amp; Queue</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
