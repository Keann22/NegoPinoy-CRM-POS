'use client';

import React from 'react';
import { Bot, Hand } from 'lucide-react';
import type { HandledReason } from '@/types';

const BTN =
  'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50';

function minutesAgo(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  return `${hours} h ${mins % 60} min ago`;
}

/**
 * Bot first (owner, 2026-12-17): on a chatbot handoff card the agent decides who answers the customer
 * next. "Bot can continue" gives the chat back; "I'll keep this chat" keeps the bot quiet.
 */
export function EscalationHandBackButtons({
  busy,
  agentRepliedAt,
  repliedHere,
  botContinueDisabled = false,
  botContinueDisabledHint,
  onChoose,
}: {
  busy: boolean;
  agentRepliedAt: string | null | undefined;
  repliedHere: boolean;
  botContinueDisabled?: boolean;
  botContinueDisabledHint?: string;
  onChoose: (reason: HandledReason) => void;
}) {
  const replied = repliedHere || Boolean(agentRepliedAt);
  return (
    <div className="space-y-2 pt-1">
      {replied && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-300">
          You replied{agentRepliedAt ? ` ${minutesAgo(agentRepliedAt)}` : ''}. Give the chat back to the bot?
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          disabled={busy || botContinueDisabled}
          title={botContinueDisabled ? botContinueDisabledHint : undefined}
          onClick={() => onChoose('handed_back_to_bot')}
          className={`${BTN} bg-emerald-600 hover:bg-emerald-700 text-white`}
        >
          <Bot className="w-3.5 h-3.5" />
          <span>{busy ? 'Saving...' : 'Bot can continue'}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onChoose('agent_keeps_chat')}
          className={`${BTN} bg-background hover:bg-muted border border-border text-foreground`}
        >
          <Hand className="w-3.5 h-3.5" />
          <span>I&apos;ll keep this chat</span>
        </button>
      </div>
      {botContinueDisabled && botContinueDisabledHint ? (
        <p className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
          {botContinueDisabledHint} — &ldquo;Bot can continue&rdquo; unlocks after you finish this card.
        </p>
      ) : (
        <p className="text-[10px] text-muted-foreground">
          {replied
            ? 'No tap: the bot answers again once the customer waits 30 minutes without a reply (not on complaints, refunds, cancels or payments).'
            : 'Bot can continue = the bot answers the customer from now on. Keep = the bot stays quiet in this chat.'}
        </p>
      )}
    </div>
  );
}
