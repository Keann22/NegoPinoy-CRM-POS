'use client';

import React from 'react';
import { ChevronRight, Users, X } from 'lucide-react';
import { formatCardAge } from '@/lib/messenger-ai/card-age';
import type { MessengerAiAgentStat } from '@/types';

export type AgentStatFocus = 'pending' | 'urgent' | 'checked';

export interface ActiveAgentStatFilter {
  assigneeName: string;
  focus: AgentStatFocus;
}

interface MessengerAiAgentStatsStripProps {
  stats: MessengerAiAgentStat[];
  activeFilter?: ActiveAgentStatFilter | null;
  onSelect?: (assigneeName: string, focus: AgentStatFocus) => void;
  onClear?: () => void;
}

/**
 * Per-Sales Agent Summary for owners on /dashboard/approval-queue (D9): who has pending or
 * urgent Messenger checks, and how many each agent checked themselves in the last 7 days.
 * Clicking an agent name or count filters the queue or checked list directly.
 */
export function MessengerAiAgentStatsStrip({
  stats,
  activeFilter,
  onSelect,
  onClear,
}: MessengerAiAgentStatsStripProps) {
  if (stats.length === 0) return null;
  const interactive = Boolean(onSelect);
  return (
    <div className="min-w-0 border border-border rounded-2xl bg-card p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          <Users className="w-3.5 h-3.5" />
          <span>Per-Sales Agent Summary</span>
          {interactive && <span className="font-normal normal-case tracking-normal opacity-80">· Click a count to filter</span>}
        </div>
        {activeFilter && onClear && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-[10px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            <span>Clear filter ({activeFilter.assigneeName})</span>
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {stats.map((s) => {
          const isAgentActive = activeFilter?.assigneeName === s.assigneeName;
          const oldest = s.pendingCount > 0 ? formatCardAge(s.oldestPendingAt) : null;
          const oldestBadge = oldest ? (
            <span
              className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${
                oldest.tone === 'rose'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : oldest.tone === 'amber'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'border-border bg-muted/60 text-muted-foreground'
              }`}
            >
              Oldest: {oldest.label}
            </span>
          ) : null;
          return (
            <div
              key={s.assigneeName}
              className={`min-w-0 rounded-xl border px-3 py-2 text-xs transition-colors ${
                isAgentActive
                  ? 'border-primary ring-1 ring-primary/30 bg-primary/5'
                  : s.urgentCount > 0
                    ? 'border-rose-500/40 bg-rose-500/5'
                    : 'border-border bg-background'
              }`}
            >
              {interactive ? (
                <button
                  type="button"
                  onClick={() => onSelect?.(s.assigneeName, 'pending')}
                  className="w-full flex items-center justify-between gap-1.5 text-left font-semibold text-foreground hover:text-primary transition-colors cursor-pointer"
                >
                  <span className="truncate">{s.assigneeName}</span>
                  <span className="flex items-center gap-1 shrink-0">
                    {oldestBadge}
                    <ChevronRight className="w-3.5 h-3.5 opacity-50" />
                  </span>
                </button>
              ) : (
                <div className="flex items-center justify-between gap-1.5 font-semibold text-foreground">
                  <span className="truncate">{s.assigneeName}</span>
                  {oldestBadge}
                </div>
              )}
              <div className="mt-1 grid grid-cols-3 gap-1 text-center">
                <Stat
                  label="Pending now"
                  value={s.pendingCount}
                  active={isAgentActive && activeFilter?.focus === 'pending'}
                  onClick={interactive ? () => onSelect?.(s.assigneeName, 'pending') : undefined}
                />
                <Stat
                  label="Urgent now"
                  value={s.urgentCount}
                  tone={s.urgentCount > 0 ? 'rose' : undefined}
                  active={isAgentActive && activeFilter?.focus === 'urgent'}
                  onClick={interactive ? () => onSelect?.(s.assigneeName, 'urgent') : undefined}
                />
                <Stat
                  label="Checked (7d)"
                  value={s.checkedLast7dCount}
                  tone="emerald"
                  active={isAgentActive && activeFilter?.focus === 'checked'}
                  onClick={interactive ? () => onSelect?.(s.assigneeName, 'checked') : undefined}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: number;
  tone?: 'rose' | 'emerald';
  active?: boolean;
  onClick?: () => void;
}) {
  const color =
    tone === 'rose'
      ? 'text-rose-600 dark:text-rose-400'
      : tone === 'emerald'
        ? 'text-emerald-700 dark:text-emerald-400'
        : 'text-foreground';
  const activeClass = active
    ? tone === 'rose'
      ? 'bg-rose-500/15 ring-1 ring-rose-500/40'
      : tone === 'emerald'
        ? 'bg-emerald-500/15 ring-1 ring-emerald-500/40'
        : 'bg-primary/10 ring-1 ring-primary/40'
    : 'hover:bg-muted/70';

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`min-w-0 rounded-lg px-1 py-1 transition-colors cursor-pointer ${activeClass}`}
      >
        <div className={`text-base font-bold ${color}`}>{value}</div>
        <div className="text-[10px] leading-tight text-muted-foreground break-words">{label}</div>
      </button>
    );
  }

  return (
    <div className="min-w-0 py-1">
      <div className={`text-base font-bold ${color}`}>{value}</div>
      <div className="text-[10px] leading-tight text-muted-foreground break-words">{label}</div>
    </div>
  );
}
