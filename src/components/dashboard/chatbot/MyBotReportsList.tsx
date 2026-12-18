'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { categoryLabel } from '@/lib/chatbot/chatbot-report-rules';
import type { MyChatbotReport } from '@/types/chatbot-reports.types';

const STATUS: Record<MyChatbotReport['status'], { label: string; cls: string }> = {
  open: { label: 'Waiting for owner', cls: 'text-amber-700 dark:text-amber-300' },
  in_progress: { label: 'Being fixed', cls: 'text-blue-700 dark:text-blue-300' },
  fixed: { label: 'Fixed', cls: 'text-emerald-700 dark:text-emerald-300' },
  dismissed: { label: 'Reviewed', cls: 'text-muted-foreground' },
};

/** "Your reports": what happened to what this person reported, so nobody has to ask the owners. */
export function MyBotReportsList({ reports }: { reports: MyChatbotReport[] }) {
  const [open, setOpen] = useState(false);
  if (reports.length === 0) return null;

  const waiting = reports.filter((r) => r.status === 'open' || r.status === 'in_progress').length;
  const done = reports.length - waiting;

  return (
    <div className="rounded-lg border border-border/70 bg-muted/20 text-[11px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-muted-foreground hover:text-foreground"
      >
        <span>
          Your reports: {waiting > 0 ? `${waiting} waiting` : 'none waiting'}
          {done > 0 ? ` · ${done} done` : ''}
        </span>
        {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>
      {open && (
        <ul className="divide-y divide-border/60 border-t border-border/60">
          {reports.map((r) => (
            <li key={r.id} className="px-2.5 py-1.5 space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-foreground">
                  {categoryLabel(r.category)}
                  {r.customerName ? ` · ${r.customerName}` : ''}
                </span>
                <span className={`shrink-0 font-medium ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
              </div>
              {r.resolutionNote && (
                <div className="text-muted-foreground">
                  {r.resolvedByName || 'Owner'}: {r.resolutionNote}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
