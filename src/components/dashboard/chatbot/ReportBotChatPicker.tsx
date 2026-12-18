'use client';

import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRecentBotChats } from '@/hooks/useReportBotData';
import type { RecentBotChatCandidate } from '@/types/chatbot-reports.types';

const STATUS_TAG: Record<NonNullable<RecentBotChatCandidate['botStatus']>, { label: string; cls: string }> = {
  sent: { label: 'Bot replied', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  handoff: { label: 'Bot handed off', cls: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300' },
  draft: { label: 'Draft (not sent)', cls: 'bg-muted text-muted-foreground' },
};

function timeLabel(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    ...(sameDay ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface Props {
  enabled: boolean;
  selected: RecentBotChatCandidate | null;
  onSelect: (chat: RecentBotChatCandidate | null) => void;
}

/** Optional "which chat?" step: the chat is preselected when opened from a chat, else pick one or skip. */
export function ReportBotChatPicker({ enabled, selected, onSelect }: Props) {
  const [search, setSearch] = useState('');
  const { chats, loading } = useRecentBotChats(enabled && !selected, search);

  if (selected) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-500/30 bg-blue-500/5 px-3 py-2 text-xs">
        <div className="min-w-0">
          <div className="font-semibold text-foreground truncate">{selected.customerName}</div>
          <div className="text-[11px] text-muted-foreground truncate">
            {selected.lastBotReplyPreview || 'The chat and the bot reply are attached automatically.'}
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-[11px] shrink-0" onClick={() => onSelect(null)}>
          Change
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search customer name (or skip)"
          className="h-8 pl-8 text-xs"
        />
      </div>
      <div className="max-h-36 overflow-y-auto rounded-lg border border-border divide-y divide-border/60 bg-background">
        {loading && chats.length === 0 ? (
          <div className="p-2.5 text-[11px] text-muted-foreground">Loading recent chats...</div>
        ) : chats.length === 0 ? (
          <div className="p-2.5 text-[11px] text-muted-foreground">
            No matching chat. That&apos;s OK: just send it, the screenshot is enough.
          </div>
        ) : (
          chats.map((c) => {
            const tag = c.botStatus ? STATUS_TAG[c.botStatus] : null;
            return (
              <button
                key={c.psid}
                type="button"
                onClick={() => onSelect(c)}
                className="w-full text-left px-2.5 py-1.5 hover:bg-muted/60 transition-colors flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <span className="truncate">{c.customerName}</span>
                    {c.mine && (
                      <span className="shrink-0 rounded-full bg-blue-500/10 px-1.5 text-[10px] text-blue-700 dark:text-blue-300">
                        Your customer
                      </span>
                    )}
                    {tag && <span className={`shrink-0 rounded-full px-1.5 text-[10px] ${tag.cls}`}>{tag.label}</span>}
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">{c.lastBotReplyPreview}</div>
                </div>
                <span className="text-[10px] text-muted-foreground shrink-0">{timeLabel(c.lastActivityAt)}</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
