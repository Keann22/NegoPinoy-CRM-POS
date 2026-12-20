'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Copy,
  CornerDownLeft,
  Flag,
  PauseCircle,
  PlayCircle,
  ShoppingCart,
  Sparkles,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { createOrderFromDraft } from '@/lib/chatbot/create-order-from-draft';
import { openReportBotModal } from '@/lib/chatbot/open-report-bot';
import { CheckerVerdictBadge } from '@/components/dashboard/chatbot/CheckerVerdictBadge';
import {
  HUMAN_REPLY_COOLDOWN_MINUTES,
  isAutoHumanReplyPauseReason,
  isExplicitSessionPause,
} from '@/lib/services/chatbot/meta-thread-state';
import type { BuyerNeedsMemory, ChatbotReply } from '@/types';

interface Props {
  psid: string | null;
  draft: ChatbotReply | null;
  sessionInfo: {
    botPaused: boolean;
    pausedUntil: string | null;
    pausedReason?: string | null;
    buyerNeeds: BuyerNeedsMemory;
    metaThreadState: string;
  } | null;
  generating: boolean;
  onGenerate: () => Promise<void>;
  onCopy: () => Promise<void>;
  onInsertIntoChat: (text: string) => void;
  onDismiss: () => Promise<void>;
  onTogglePause: (paused: boolean) => Promise<void>;
  onOrderCreated: () => void;
}

export function ChatbotDraftBanner({
  psid,
  draft,
  sessionInfo,
  generating,
  onGenerate,
  onCopy,
  onInsertIntoChat,
  onDismiss,
  onTogglePause,
  onOrderCreated,
}: Props) {
  const { toast } = useToast();
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const untilMs = sessionInfo?.pausedUntil ? Date.parse(sessionInfo.pausedUntil) : NaN;
    const now = Date.now();
    setNowMs(now);
    if (!Number.isFinite(untilMs) || untilMs <= now) return;
    const delayMs = Math.min(untilMs - now + 250, 24 * 3_600_000);
    const timer = window.setTimeout(() => setNowMs(Date.now()), delayMs);
    return () => window.clearTimeout(timer);
  }, [sessionInfo?.pausedUntil]);

  if (!psid) return null;

  const isExplicitPaused = isExplicitSessionPause({
    botPaused: sessionInfo?.botPaused,
    pausedUntil: sessionInfo?.pausedUntil,
    pausedReason: sessionInfo?.pausedReason,
    nowMs,
  });
  const pausedUntilMs = sessionInfo?.pausedUntil ? Date.parse(sessionInfo.pausedUntil) : NaN;
  const isShortCooldown =
    !isExplicitPaused &&
    isAutoHumanReplyPauseReason(sessionInfo?.pausedReason) &&
    Number.isFinite(pausedUntilMs) &&
    pausedUntilMs > nowMs &&
    pausedUntilMs - nowMs <= HUMAN_REPLY_COOLDOWN_MINUTES * 60_000;
  const isPaused = isExplicitPaused || isShortCooldown;

  const buyerChips = Object.entries(sessionInfo?.buyerNeeds || {})
    .filter(([k, v]) => k !== 'notes' && k !== 'lifeNotes' && Boolean(v))
    .map(([k, v]) => `${k}: ${String(v)}`);
  const lifeNoteChips = (sessionInfo?.buyerNeeds?.lifeNotes || []).slice(0, 2);

  const handleCopy = async () => {
    if (!draft) return;
    const text = draft.editedReply || draft.draftReply;
    await navigator.clipboard.writeText(text);
    await onCopy();
    toast({ title: 'Copied Wais na Nanay reply for Meta Business Suite' });
  };

  const handleGenerate = async () => {
    try {
      await onGenerate();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not generate draft',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleCreateOrder = async () => {
    if (!draft) return;
    setCreatingOrder(true);
    try {
      const json = await createOrderFromDraft(draft.id);
      if (!json) return;
      toast({ title: `Created Order ${json.shortId || ''}` });
      onOrderCreated();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Order creation failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCreatingOrder(false);
    }
  };

  return (
    <div className="border-t border-border bg-blue-500/5 px-3 py-2 space-y-2 shrink-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-bold text-blue-700 dark:text-blue-300 flex items-center gap-1">
            <Bot className="w-3.5 h-3.5" /> Wais na Nanay Assistant
          </span>
          {draft && (
            <>
              <Badge variant="secondary" className="text-[10px]">{draft.topic}</Badge>
              <Badge variant="outline" className="text-[10px]">{Math.round(draft.confidence * 100)}%</Badge>
              {draft.shouldEscalate && (
                <Badge variant="destructive" className="text-[10px] gap-1">
                  <AlertTriangle className="w-3 h-3" /> Escalate
                </Badge>
              )}
              <CheckerVerdictBadge
                verdict={draft.checkerVerdict}
                problems={draft.checkerProblems}
                source={draft.checkerSource}
                blocked={draft.checkerBlocked}
              />
            </>
          )}
          {buyerChips.slice(0, 4).map((c) => (
            <Badge key={c} variant="outline" className="text-[10px] bg-background">
              {c}
            </Badge>
          ))}
          {lifeNoteChips.map((n, i) => (
            <Badge
              key={`ln-${i}`}
              variant="outline"
              className="text-[10px] bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200 max-w-[220px] truncate"
              title={n.clue}
            >
              {n.kind ? `${n.kind}: ` : ''}{n.clue}
            </Badge>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onTogglePause(!isPaused)}
            className="text-[11px] px-2 py-1 rounded-lg border border-border bg-background hover:bg-muted flex items-center gap-1"
            title={
              isPaused
                ? `Resume bot drafts for this customer${sessionInfo?.pausedReason ? ` (${sessionInfo.pausedReason})` : ''}`
                : 'Pause bot drafts for this customer'
            }
          >
            {isExplicitPaused ? (
              <>
                <PlayCircle className="w-3.5 h-3.5 text-emerald-600" /> Bot Paused
              </>
            ) : isShortCooldown ? (
              <>
                <PlayCircle className="w-3.5 h-3.5 text-amber-600" /> Bot Cooldown
              </>
            ) : (
              <>
                <PauseCircle className="w-3.5 h-3.5 text-amber-600" /> Bot Active
              </>
            )}
          </button>

          <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void handleGenerate()} disabled={generating}>
            <Sparkles className={`w-3 h-3 mr-1 ${generating ? 'animate-spin' : ''}`} />
            {generating ? 'Drafting...' : draft ? 'Regenerate' : 'Generate AI Draft'}
          </Button>
        </div>
      </div>

      {draft && (
        <div className="bg-background border border-blue-500/25 rounded-xl p-2.5 text-xs space-y-2">
          <div className="whitespace-pre-wrap leading-relaxed text-foreground">
            {draft.editedReply || draft.draftReply}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/50">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" className="h-7 text-[11px]" onClick={() => void handleCopy()}>
                <Copy className="w-3 h-3 mr-1" /> Copy for Business Suite
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() => onInsertIntoChat(draft.editedReply || draft.draftReply)}
              >
                <CornerDownLeft className="w-3 h-3 mr-1" /> Insert into Chat
              </Button>
              {draft.orderDraft?.isComplete && !draft.createdOrderId && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 text-[11px]"
                  disabled={creatingOrder}
                  onClick={() => void handleCreateOrder()}
                >
                  <ShoppingCart className="w-3 h-3 mr-1" /> Create Order
                </Button>
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  openReportBotModal({
                    psid,
                    customerName: draft.customerName,
                    chatbotReplyId: draft.id,
                    source: 'live_chat',
                  })
                }
                className="text-[11px] text-amber-700 dark:text-amber-300 hover:underline flex items-center gap-1"
              >
                <Flag className="w-3 h-3" /> Flag bot
              </button>
              <button
                type="button"
                onClick={() => void onDismiss()}
                className="text-[11px] text-muted-foreground hover:text-foreground flex items-center gap-0.5"
              >
                <X className="w-3.5 h-3.5" /> Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
