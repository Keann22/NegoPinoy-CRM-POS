'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  BookPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CheckerVerdictBadge } from '@/components/dashboard/chatbot/CheckerVerdictBadge';
import { useToast } from '@/hooks/use-toast';
import { useChatbotReports } from '@/hooks/useChatbotReports';
import {
  CHATBOT_REPORT_CATEGORIES,
  categoryLabel,
  formatReportsForAiBatch,
} from '@/lib/chatbot/chatbot-report-rules';
import type { AnswerProblem } from '@/types';
import type { ChatbotIssueReport, ChatbotReportStatus } from '@/types/chatbot-reports.types';

interface Props {
  onSaveFaq: (input: { question: string; answer: string }) => Promise<void>;
}

export function ChatbotReportsPanel({ onSaveFaq }: Props) {
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<'open' | 'fixed' | 'dismissed' | 'all'>('open');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const { reports, summary, loading, busyId, error, reload, updateReport } = useChatbotReports(
    statusFilter,
    categoryFilter
  );

  const [expandedChatId, setExpandedChatId] = useState<string | null>(null);
  const [fixNoteById, setFixNoteById] = useState<Record<string, string>>({});
  const [faqDraft, setFaqDraft] = useState<{ reportId: string; q: string; a: string } | null>(null);

  const handleCopyForAi = async () => {
    const text = formatReportsForAiBatch(reports);
    await navigator.clipboard.writeText(text);
    toast({
      title: `Copied ${reports.length} report(s) for AI`,
      description: 'Phone numbers, emails, and 12+ digit references were masked.',
    });
  };

  const handleUpdate = async (r: ChatbotIssueReport, status: ChatbotReportStatus) => {
    try {
      await updateReport(r.id, status, fixNoteById[r.id] ?? undefined);
      toast({ title: status === 'fixed' ? 'Marked Fixed' : status === 'dismissed' ? 'Dismissed' : 'Reopened' });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Update failed',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const openFaqForm = (r: ChatbotIssueReport) => {
    const lastCustomerMsg = [...r.chatSnapshot].reverse().find((m) => m.senderType === 'customer')?.text || '';
    setFaqDraft({
      reportId: r.id,
      q: lastCustomerMsg.slice(0, 200),
      a: r.note || '',
    });
  };

  const submitFaq = async () => {
    if (!faqDraft || !faqDraft.q.trim() || !faqDraft.a.trim()) return;
    try {
      await onSaveFaq({ question: faqDraft.q.trim(), answer: faqDraft.a.trim() });
      toast({ title: 'Saved to Verified FAQs' });
      setFaqDraft(null);
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not save FAQ',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Pattern summary strip */}
      <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant={summary.openCount > 0 ? 'destructive' : 'secondary'}>
            {summary.openCount} Open
          </Badge>
          <Badge variant="outline">{summary.fixed7dCount} Fixed (7d)</Badge>
          {summary.topCategories.slice(0, 4).map((tc) => (
            <button
              key={tc.category}
              type="button"
              onClick={() => setCategoryFilter((prev) => (prev === tc.category ? 'all' : tc.category))}
              className={`text-[11px] px-2.5 py-0.5 rounded-full border transition-colors ${
                categoryFilter === tc.category
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-muted/50 text-foreground border-border hover:bg-muted'
              }`}
            >
              {tc.count} {categoryLabel(tc.category)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            disabled={reports.length === 0}
            onClick={() => void handleCopyForAi()}
          >
            <Copy className="w-3.5 h-3.5 mr-1.5" /> Copy Reports for AI
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={() => void reload()}>
            Refresh
          </Button>
        </div>
      </Card>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(['open', 'fixed', 'dismissed', 'all'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1 rounded-lg text-xs font-medium capitalize ${
                statusFilter === st
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted/60 text-muted-foreground hover:bg-muted'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs"
        >
          <option value="all">All categories</option>
          {CHATBOT_REPORT_CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <Card className="p-6 text-center text-xs text-muted-foreground">Loading chatbot reports...</Card>
      ) : reports.length === 0 ? (
        <Card className="p-6 text-center text-xs text-muted-foreground">
          No {statusFilter === 'all' ? '' : statusFilter} chatbot reports found.
        </Card>
      ) : (
        <div className="space-y-3">
          {reports.map((r) => {
            const isExpanded = expandedChatId === r.id;
            const isBusy = busyId === r.id;
            return (
              <Card key={r.id} className="p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary">{categoryLabel(r.category)}</Badge>
                    <Badge variant={r.status === 'fixed' ? 'default' : 'outline'} className="capitalize">
                      {r.status}
                    </Badge>
                    <span className="font-semibold text-foreground">
                      {r.customerName || 'General suggestion'}
                    </span>
                    <span className="text-muted-foreground">
                      · by {r.reporterName} ·{' '}
                      {new Date(r.createdAt).toLocaleString('en-PH', {
                        timeZone: 'Asia/Manila',
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      PHT
                    </span>
                  </div>

                  {r.psid && (
                    <Link
                      href={`/dashboard/chat?psid=${encodeURIComponent(r.psid)}`}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline"
                    >
                      Open Live Chat <ExternalLink className="w-3 h-3" />
                    </Link>
                  )}
                </div>

                {r.note && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-foreground whitespace-pre-wrap">
                    <span className="font-semibold">Staff note: </span>
                    {r.note}
                  </div>
                )}

                {r.screenshotSignedUrl && (
                  <div className="space-y-1">
                    <a
                      href={r.screenshotSignedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-600 hover:underline"
                    >
                      <ImageIcon className="w-3.5 h-3.5" /> View attached screenshot
                    </a>
                    <div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={r.screenshotSignedUrl}
                        alt="Reported chat screenshot"
                        className="max-h-56 rounded-lg border border-border object-contain bg-black/5"
                      />
                    </div>
                  </div>
                )}

                {r.botReplySnapshot && (
                  <div className="rounded-lg border border-border bg-muted/30 p-2.5 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-semibold text-muted-foreground">
                        {r.botReplySnapshot.topic === 'follow_up' ? 'Follow-up message:' : 'Bot reply:'}
                      </span>
                      <Badge variant="outline" className="text-[10px]">{r.botReplySnapshot.topic}</Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {Math.round(r.botReplySnapshot.confidence * 100)}%
                      </Badge>
                      <CheckerVerdictBadge
                        verdict={r.botReplySnapshot.checkerVerdict as 'ok' | 'fix' | 'hold' | null}
                        problems={
                          r.botReplySnapshot.checkerProblems?.map((p): AnswerProblem => ({
                            code: p.code || 'issue',
                            detail: p.detail || '',
                            severity: 'warn',
                            layer: 'ai',
                          })) ?? null
                        }
                      />
                      {r.botReplySnapshot.matchedProductNames.length > 0 && (
                        <span className="text-muted-foreground truncate">
                          Matched: {r.botReplySnapshot.matchedProductNames.join(', ')}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap text-foreground/90">{r.botReplySnapshot.draftReply}</p>
                  </div>
                )}

                {r.chatSnapshot.length > 0 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setExpandedChatId(isExpanded ? null : r.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      {isExpanded ? 'Hide' : 'Show'} attached chat ({r.chatSnapshot.length} messages)
                    </button>
                    {isExpanded && (
                      <div className="mt-1.5 rounded-lg border border-border bg-background p-2.5 space-y-1 max-h-56 overflow-y-auto">
                        {r.chatSnapshot.map((m, i) => (
                          <div key={i} className="text-[11px]">
                            <span className="font-semibold">
                              {m.senderType === 'customer' ? 'Customer' : m.sentByBot ? 'Our bot' : 'Page'}:{' '}
                            </span>
                            <span className="whitespace-pre-wrap text-muted-foreground">{m.text}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {faqDraft?.reportId === r.id && (
                  <div className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-3 space-y-2">
                    <div className="font-semibold text-[11px]">Save as Verified FAQ</div>
                    <input
                      value={faqDraft.q}
                      onChange={(e) => setFaqDraft({ ...faqDraft, q: e.target.value })}
                      placeholder="Customer question..."
                      className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-xs"
                    />
                    <textarea
                      value={faqDraft.a}
                      onChange={(e) => setFaqDraft({ ...faqDraft, a: e.target.value })}
                      rows={2}
                      placeholder="Correct Taglish answer..."
                      className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setFaqDraft(null)}>
                        Cancel
                      </Button>
                      <Button type="button" size="sm" onClick={() => void submitFaq()}>
                        Save FAQ
                      </Button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                  <input
                    value={fixNoteById[r.id] ?? r.resolutionNote ?? ''}
                    onChange={(e) => setFixNoteById((prev) => ({ ...prev, [r.id]: e.target.value }))}
                    placeholder="Note for the reporter (optional, sent with the bell)"
                    className="flex-1 min-w-[180px] h-7 rounded border border-input bg-background px-2 text-[11px]"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => openFaqForm(r)}>
                      <BookPlus className="w-3 h-3 mr-1" /> Save as FAQ
                    </Button>
                    {r.status !== 'fixed' && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 text-[11px]"
                        disabled={isBusy}
                        onClick={() => void handleUpdate(r, 'fixed')}
                      >
                        <CheckCircle2 className="w-3 h-3 mr-1" /> Mark Fixed
                      </Button>
                    )}
                    {r.status !== 'dismissed' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 text-[11px]"
                        disabled={isBusy}
                        onClick={() => void handleUpdate(r, 'dismissed')}
                      >
                        <XCircle className="w-3 h-3 mr-1" /> Dismiss
                      </Button>
                    )}
                    {(r.status === 'fixed' || r.status === 'dismissed') && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px]"
                        disabled={isBusy}
                        onClick={() => void handleUpdate(r, 'open')}
                      >
                        <RotateCcw className="w-3 h-3 mr-1" /> Reopen
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
