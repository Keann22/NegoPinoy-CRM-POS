'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, MessageSquareReply } from 'lucide-react';
import { formatManilaDateTime } from '@/lib/messenger-ai/card-age';
import { isSensitiveCopilotCardType } from '@/lib/messenger-ai/messenger-desk';
import type {
  CopilotCardAudience,
  CopilotFoldedHandoff,
  HandledReason,
  MessengerAiActionType,
  PendingHandoffItem,
} from '@/types';
import { CopilotEscalationReplyBox } from './copilot-escalation-reply-box';
import { EscalationHandBackButtons } from './escalation-handback-buttons';

/** Active unanswered questions passed by the chatbot (shown in PH time). */
export function PendingHandoffList({ items }: { items: PendingHandoffItem[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-1 text-[11px]">
      {items.map((item, idx) => (
        <li key={`${item.passedAt}-${idx}`} className="rounded-lg border border-indigo-500/20 bg-background/70 px-2 py-1">
          <div className="font-medium text-foreground break-words">&ldquo;{item.question}&rdquo;</div>
          <div className="text-[10px] text-muted-foreground">
            Passed {formatManilaDateTime(item.passedAt)} PHT
            {item.reason ? ` · ${item.reason}` : ''}
          </div>
        </li>
      ))}
    </ul>
  );
}

interface CopilotHandoffPanelProps {
  psid: string;
  customerName: string | null;
  hostActionType: MessengerAiActionType;
  foldedHandoff: CopilotFoldedHandoff;
  audience: CopilotCardAudience;
  busy: boolean;
  onChooseHandBack: (handoffCardId: string, reason: HandledReason) => void;
}

/**
 * Folded chatbot handoff section rendered inside a customer's Copilot card:
 * pending questions (or reason), collapsed Pancake reply box, and hand-back buttons
 * targeting the handoff card's own ID (never closing the host card).
 */
export function CopilotHandoffPanel({
  psid,
  customerName,
  hostActionType,
  foldedHandoff,
  audience,
  busy,
  onChooseHandBack,
}: CopilotHandoffPanelProps) {
  const [replyOpen, setReplyOpen] = useState(false);
  const [repliedHere, setRepliedHere] = useState(false);
  const sensitiveHost = isSensitiveCopilotCardType(hostActionType);
  const otherSensitive = !sensitiveHost && Boolean(foldedHandoff.botContinueBlocked);

  return (
    <div className="min-w-0 border border-indigo-500/30 bg-indigo-500/5 rounded-xl p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
          <MessageSquareReply className="w-3.5 h-3.5 shrink-0" />
          Also waiting on your reply
        </span>
      </div>

      {foldedHandoff.pendingItems.length > 0 ? (
        <PendingHandoffList items={foldedHandoff.pendingItems} />
      ) : (
        foldedHandoff.reason && (
          <p className="text-[11px] text-foreground/90 break-words">{foldedHandoff.reason}</p>
        )
      )}

      <div>
        <button
          type="button"
          onClick={() => setReplyOpen((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
        >
          <span>Reply to customer</span>
          {replyOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
        {replyOpen && (
          <div className="mt-1.5">
            <CopilotEscalationReplyBox
              psid={psid}
              customerName={customerName}
              chatbotReplyId={foldedHandoff.chatbotReplyId ?? null}
              audience={audience}
              unvettedDraft={foldedHandoff.suggestedReply ?? null}
              disabled={busy}
              onSent={() => setRepliedHere(true)}
            />
          </div>
        )}
      </div>

      <EscalationHandBackButtons
        busy={busy}
        agentRepliedAt={foldedHandoff.agentRepliedAt}
        repliedHere={repliedHere}
        botContinueDisabled={sensitiveHost || otherSensitive}
        botContinueDisabledHint={
          sensitiveHost
            ? 'Finish this card first'
            : otherSensitive
              ? 'Finish the open payment, cancel or damage card in this chat first'
              : undefined
        }
        onChoose={(reason) => onChooseHandBack(foldedHandoff.cardId, reason)}
      />
    </div>
  );
}
