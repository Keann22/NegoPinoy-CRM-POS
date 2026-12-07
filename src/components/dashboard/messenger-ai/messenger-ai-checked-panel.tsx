'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ExternalLink, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import {
  ACTION_TYPE_META,
  copilotMistakeLabel,
  type MessengerAiAction,
  type MessengerAiActionType,
} from '@/types';
import { MessengerAiPayloadSummary } from './messenger-ai-payload-summary';
import { MessengerAiPhotoPreview } from './messenger-ai-photo-preview';
import { formatManilaDateTime } from '@/lib/messenger-ai/card-age';

type VerdictFilter = 'all' | 'correct' | 'edited' | 'rejected' | 'handled';

interface MessengerAiCheckedPanelProps {
  reviewed: MessengerAiAction[];
  handled: MessengerAiAction[];
  totalReviewed: number;
  actionFilter: MessengerAiActionType | 'all';
  errorFilter: string | 'all';
  onActionFilterChange: (next: MessengerAiActionType | 'all') => void;
  onErrorFilterChange: (next: string | 'all') => void;
  onOpenRules: () => void;
  agentCheckedLast7d?: MessengerAiAction[];
  agentFilter?: string | null;
  onClearAgentFilter?: () => void;
}

const VERDICT_BADGE: Record<'correct' | 'edited' | 'rejected' | 'handled', { label: string; className: string }> = {
  correct: {
    label: 'Correct',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  },
  edited: {
    label: 'Edited',
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
  rejected: {
    label: 'Wrong',
    className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25',
  },
  handled: {
    label: 'Already Handled',
    className: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/25',
  },
};

function matchesSearch(a: MessengerAiAction, q: string): boolean {
  if (!q) return true;
  const hay = [
    a.customerName,
    a.reviewedByName,
    a.chatExcerpt,
    a.summaryTaglish,
    a.appliedSummary,
    a.staffNote,
    a.orderId,
    a.psid,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

export function MessengerAiCheckedPanel({
  reviewed,
  handled,
  totalReviewed,
  actionFilter,
  errorFilter,
  onActionFilterChange,
  onErrorFilterChange,
  onOpenRules,
  agentCheckedLast7d,
  agentFilter,
  onClearAgentFilter,
}: MessengerAiCheckedPanelProps) {
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilter>('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (agentFilter) setVerdictFilter('all');
  }, [agentFilter]);

  const scopedReviewed = useMemo(() => {
    if (!agentFilter) return reviewed;
    const pool = agentCheckedLast7d ?? reviewed;
    return pool.filter((a) => ((a.reviewedByName ?? '').trim() || 'Unassigned') === agentFilter);
  }, [agentFilter, agentCheckedLast7d, reviewed]);

  const scopedHandled = useMemo(() => {
    if (!agentFilter) return handled;
    return handled.filter(
      (a) =>
        ((a.assigneeName ?? '').trim() || 'Unassigned') === agentFilter ||
        ((a.reviewedByName ?? '').trim() || '') === agentFilter
    );
  }, [agentFilter, handled]);

  const counts = useMemo(() => {
    let correct = 0;
    let edited = 0;
    let rejected = 0;
    for (const a of scopedReviewed) {
      if (a.verdict === 'correct') correct++;
      else if (a.verdict === 'edited') edited++;
      else if (a.verdict === 'rejected') rejected++;
    }
    return { all: scopedReviewed.length, correct, edited, rejected, handled: scopedHandled.length };
  }, [scopedReviewed, scopedHandled]);

  const effectiveVerdict: VerdictFilter = errorFilter !== 'all' && verdictFilter === 'handled' ? 'all' : verdictFilter;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = effectiveVerdict === 'handled' ? scopedHandled : scopedReviewed;
    return base.filter((a) => {
      if (effectiveVerdict !== 'all' && effectiveVerdict !== 'handled' && a.verdict !== effectiveVerdict) {
        return false;
      }
      if (actionFilter !== 'all' && a.actionType !== actionFilter) return false;
      if (errorFilter !== 'all' && a.errorCategory !== errorFilter) return false;
      return matchesSearch(a, q);
    });
  }, [effectiveVerdict, scopedHandled, scopedReviewed, actionFilter, errorFilter, search]);

  const chips: Array<{ key: VerdictFilter; label: string; count: number; accent?: string }> = [
    { key: 'all', label: 'All Checked', count: counts.all },
    { key: 'correct', label: 'Correct', count: counts.correct, accent: 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20' },
    { key: 'edited', label: 'Edited', count: counts.edited, accent: 'border-amber-500/30 text-amber-700 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' },
    { key: 'rejected', label: 'Wrong', count: counts.rejected, accent: 'border-rose-500/30 text-rose-700 dark:text-rose-300 bg-rose-500/10 hover:bg-rose-500/20' },
    ...(counts.handled > 0
      ? [{ key: 'handled' as const, label: 'Already Handled', count: counts.handled, accent: 'border-slate-500/30 text-slate-700 dark:text-slate-300 bg-slate-500/10 hover:bg-slate-500/20' }]
      : []),
  ];

  const errorLabel = errorFilter !== 'all' ? copilotMistakeLabel(errorFilter) : null;

  return (
    <div className="space-y-4">
      {/* Filter & Search Bar */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {chips.map((ch) => {
              const active = effectiveVerdict === ch.key;
              return (
                <button
                  key={ch.key}
                  type="button"
                  onClick={() => setVerdictFilter(ch.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-primary text-primary-foreground border-primary'
                      : ch.accent || 'bg-background text-muted-foreground border-border hover:bg-muted'
                  }`}
                >
                  <span>{ch.label}</span>
                  <span className="text-[10px] opacity-80">({ch.count})</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onOpenRules}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Accuracy &amp; Rules →</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={actionFilter}
            onChange={(e) => onActionFilterChange(e.target.value as MessengerAiActionType | 'all')}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground"
          >
            <option value="all">All action types</option>
            {(Object.keys(ACTION_TYPE_META) as MessengerAiActionType[]).map((key) => (
              <option key={key} value={key}>
                {ACTION_TYPE_META[key].label}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer, reviewer, message, or note..."
              className="h-8 text-xs pl-8"
            />
          </div>

          {agentFilter && onClearAgentFilter && (
            <button
              type="button"
              onClick={onClearAgentFilter}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 hover:bg-emerald-500/20"
            >
              <span>Checked (7d) by: {agentFilter}</span>
              <X className="w-3 h-3" />
            </button>
          )}

          {errorLabel && (
            <button
              type="button"
              onClick={() => onErrorFilterChange('all')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/25 hover:bg-rose-500/20"
            >
              <span>Mistake: {errorLabel}</span>
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {agentFilter ? (
          <p className="text-[11px] text-muted-foreground">
            Showing all {scopedReviewed.length} self-checked item(s) by {agentFilter} in the last 7 days.
          </p>
        ) : (
          totalReviewed > reviewed.length &&
          effectiveVerdict !== 'handled' && (
            <p className="text-[11px] text-muted-foreground">
              Showing latest {reviewed.length} of {totalReviewed} checked items.
            </p>
          )
        )}
      </div>

      {/* Checked Cards */}
      {visible.length === 0 ? (
        <div className="border-2 border-dashed border-border rounded-2xl p-10 text-center space-y-2">
          <CheckCircle2 className="w-9 h-9 text-muted-foreground mx-auto opacity-60" />
          <div className="font-bold text-sm">No checked items match these filters</div>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Checks reviewed by staff or auto-graded from Sales activity will appear here with what the AI proposed and what was actually applied.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {visible.map((a) => {
            const meta = ACTION_TYPE_META[a.actionType] || ACTION_TYPE_META.order_edit_items;
            const badge = VERDICT_BADGE[a.verdict ?? 'handled'];
            const confPct = Math.round(a.confidence * 100);
            const errorMeta = a.errorCategory ? copilotMistakeLabel(a.errorCategory) : null;

            return (
              <div key={a.id} className="border border-border rounded-2xl bg-card p-3.5 sm:p-4 space-y-3 text-xs shadow-2xs">
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta.badgeClass}`}>
                        {meta.shortLabel}
                      </span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge.className}`}>
                        {badge.label}
                      </span>
                      {a.status === 'undone' && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25">
                          Undone
                        </span>
                      )}
                      <span className="font-bold text-sm text-foreground truncate">
                        {a.customerName || `Chat ${a.psid.slice(-4)}`}
                      </span>
                      <span className="text-[10px] text-muted-foreground">({confPct}% conf.)</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Created {formatManilaDateTime(a.createdAt)} • Checked by{' '}
                      <strong className="text-foreground">{a.reviewedByName || 'Unknown'}</strong> •{' '}
                      {formatManilaDateTime(a.reviewedAt)}
                    </div>
                    {a.summaryTaglish && (
                      <div className="text-[11px] font-medium text-foreground/90">{a.summaryTaglish}</div>
                    )}
                  </div>

                  <Link
                    href={`/dashboard/chat?psid=${encodeURIComponent(a.psid)}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-muted/70 hover:bg-muted border border-border text-[11px] font-semibold shrink-0"
                  >
                    <span>Open Chat</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>

                {/* Customer Message Burst */}
                <div className="bg-muted/40 border border-border/60 rounded-xl p-2.5 space-y-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Customer Message Burst
                  </div>
                  <p className="text-[11px] text-foreground whitespace-pre-wrap leading-relaxed">
                    &ldquo;{a.chatExcerpt}&rdquo;
                  </p>
                  {a.attachmentUrl && <MessengerAiPhotoPreview url={a.attachmentUrl} />}
                </div>

                {/* AI Proposed */}
                <div className="bg-blue-500/5 border border-blue-500/20 rounded-xl p-2.5 space-y-1 text-[11px]">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300 flex items-center gap-1">
                    <Sparkles className="w-3 h-3" /> AI Proposed
                  </div>
                  <MessengerAiPayloadSummary payload={a.proposedPayload} hasAttachment={Boolean(a.attachmentUrl)} />
                  {a.aiReasoning && (
                    <div className="text-[10px] text-muted-foreground pt-0.5">AI note: {a.aiReasoning}</div>
                  )}
                </div>

                {/* Final Applied (when edited) */}
                {a.verdict === 'edited' && a.finalPayload && (
                  <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-2.5 space-y-1 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        Final Applied (Corrected)
                      </span>
                      {a.diffFields && a.diffFields.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {a.diffFields.map((df) => (
                            <span
                              key={df}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-200 font-semibold"
                            >
                              {copilotMistakeLabel(df)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <MessengerAiPayloadSummary payload={a.finalPayload} hasAttachment={Boolean(a.attachmentUrl)} />
                  </div>
                )}

                {/* Result / Note Footer */}
                {(a.appliedSummary || errorMeta || a.staffNote) && (
                  <div className="border-t border-border/70 pt-2 space-y-1 text-[11px]">
                    {a.appliedSummary && (
                      <div className="text-foreground/90 font-medium">{a.appliedSummary}</div>
                    )}
                    {errorMeta && (
                      <div>
                        <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                          Mistake reason: {errorMeta}
                        </span>
                      </div>
                    )}
                    {a.staffNote && (
                      <div className="text-muted-foreground bg-muted/30 rounded-lg px-2.5 py-1.5">
                        Note: {a.staffNote}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
