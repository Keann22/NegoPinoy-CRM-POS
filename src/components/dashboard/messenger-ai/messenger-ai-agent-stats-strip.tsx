'use client';

import React from 'react';
import { Users } from 'lucide-react';
import type { MessengerAiAgentStat } from '@/types';

/**
 * Per-Sales Agent Summary for owners on /dashboard/approval-queue (D9): who has pending or
 * urgent Messenger checks, and how many each agent checked themselves in the last 7 days.
 */
export function MessengerAiAgentStatsStrip({ stats }: { stats: MessengerAiAgentStat[] }) {
  if (stats.length === 0) return null;
  return (
    <div className="min-w-0 border border-border rounded-2xl bg-card p-3 space-y-2">
      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        <Users className="w-3.5 h-3.5" /> Per-Sales Agent Summary
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {stats.map((s) => (
          <div
            key={s.assigneeName}
            className={`min-w-0 rounded-xl border px-3 py-2 text-xs ${
              s.urgentCount > 0 ? 'border-rose-500/40 bg-rose-500/5' : 'border-border bg-background'
            }`}
          >
            <div className="font-semibold text-foreground truncate">{s.assigneeName}</div>
            <div className="mt-1 grid grid-cols-3 gap-1 text-center">
              <Stat label="Pending now" value={s.pendingCount} />
              <Stat label="Urgent now" value={s.urgentCount} tone={s.urgentCount > 0 ? 'rose' : undefined} />
              <Stat label="Checked (7d)" value={s.checkedLast7dCount} tone="emerald" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'rose' | 'emerald' }) {
  const color =
    tone === 'rose' ? 'text-rose-600 dark:text-rose-400' : tone === 'emerald' ? 'text-emerald-700 dark:text-emerald-400' : 'text-foreground';
  return (
    <div className="min-w-0">
      <div className={`text-base font-bold ${color}`}>{value}</div>
      <div className="text-[10px] leading-tight text-muted-foreground break-words">{label}</div>
    </div>
  );
}
