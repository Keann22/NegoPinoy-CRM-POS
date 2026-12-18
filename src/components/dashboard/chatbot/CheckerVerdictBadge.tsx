'use client';

import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AnswerCheckerSource, AnswerCheckerVerdict, AnswerProblem } from '@/types';

interface Props {
  verdict?: AnswerCheckerVerdict | null;
  problems?: AnswerProblem[] | null;
  source?: AnswerCheckerSource | null;
  blocked?: boolean;
}

export function CheckerVerdictBadge({ verdict, problems, source, blocked }: Props) {
  const [open, setOpen] = useState(false);

  if (!verdict && source !== 'ai_error') return null;

  const list = Array.isArray(problems) ? problems : [];
  const hasProblems = list.length > 0;

  let pillClass = 'border-muted-foreground/30 bg-muted/50 text-muted-foreground';
  let label = 'Checker: AI error (rules only)';
  let Icon = AlertCircle;

  if (verdict === 'ok') {
    pillClass = 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300';
    label = 'Checker: OK';
    Icon = CheckCircle2;
  } else if (verdict === 'fix') {
    pillClass = 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300';
    label = 'Checker: please check';
    Icon = AlertCircle;
  } else if (verdict === 'hold') {
    pillClass = 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300';
    label = blocked ? 'Checker: blocked' : 'Checker: would block';
    Icon = ShieldAlert;
  } else if (source === 'rules_only') {
    Icon = ShieldCheck;
  }

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => hasProblems && setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${pillClass} ${
          hasProblems ? 'cursor-pointer hover:opacity-85' : 'cursor-default'
        }`}
        title={hasProblems ? 'Click to view checker notes' : undefined}
      >
        <Icon className="w-3 h-3 shrink-0" />
        <span>{label}</span>
        {hasProblems && <span className="opacity-75">({list.length})</span>}
      </button>

      {open && hasProblems && (
        <div className="w-full max-w-md rounded-lg border border-border bg-background p-2 text-[11px] space-y-1 shadow-sm">
          {list.map((p, idx) => (
            <div key={`${p.code}-${idx}`} className="flex items-start gap-1.5 leading-snug">
              <span className="font-mono text-[10px] px-1 py-0.2 rounded bg-muted text-muted-foreground shrink-0">
                {p.code}
              </span>
              <span className="text-foreground">{p.detail}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
