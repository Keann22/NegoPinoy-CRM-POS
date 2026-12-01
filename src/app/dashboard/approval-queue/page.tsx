'use client';

import React, { useEffect, useState } from 'react';
import { Bot, CheckCheck, RefreshCw, Sparkles, Info, Power, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useMessengerAiDashboard } from '@/hooks/useMessengerAiActions';
import { MessengerAiAccuracyPanel } from '@/components/dashboard/messenger-ai/messenger-ai-accuracy-panel';
import { MessengerAiQueuePanel } from '@/components/dashboard/messenger-ai/messenger-ai-queue-panel';

type TabKey = 'pending' | 'rules' | 'lessons';

export default function ApprovalQueuePage() {
  const { toast } = useToast();
  const {
    data, loading, scanning, busyId, error, reload, scanNow, dismissStale, gradeFromSales,
    reviewAction, updateRule, setAutoScan, toggleLesson, deleteLesson, addAlias, deleteAlias,
  } = useMessengerAiDashboard();

  const [tab, setTab] = useState<TabKey>('pending');
  const [togglingScan, setTogglingScan] = useState(false);
  const [clearingStale, setClearingStale] = useState(false);
  const [gradingSales, setGradingSales] = useState(false);

  useEffect(() => {
    if (!data?.autoScanEnabled) return;
    const t = setInterval(() => void reload(), 60_000);
    return () => clearInterval(t);
  }, [data?.autoScanEnabled, reload]);

  const handleToggleAutoScan = async () => {
    if (!data) return;
    setTogglingScan(true);
    try {
      const next = !data.autoScanEnabled;
      await setAutoScan(next);
      toast({
        title: next ? 'Auto-Scan turned ON (every 90s)' : 'Auto-Scan turned OFF',
        description: next
          ? 'Incoming Messenger chats are scanned automatically in the background; Sales Pop-ups stay controlled per rule.'
          : 'Background auto-scan paused. You can still run manual Scan Recent Chats.',
      });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Could not update Auto-Scan', description: err instanceof Error ? err.message : String(err) });
    } finally {
      setTogglingScan(false);
    }
  };

  const handleScan = async () => {
    try {
      const res = await scanNow({ maxBursts: 6, quietSeconds: 0, lookbackHours: 2 });
      if (res.creditError) {
        toast({ variant: 'destructive', title: 'Gemini credits depleted', description: res.creditError });
        return;
      }
      toast({
        title: `Scanned ${res.scannedBursts} chat burst(s)`,
        description: `Created ${res.actionsCreated} check(s), ${res.noActionCount} non-action, ${res.trivialSkipped} trivial skipped.`,
      });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Scan failed', description: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleClearStale = async () => {
    if (
      !window.confirm(
        'Clear untouched pending checks older than 24 hours? They are marked superseded only — Accuracy % and Mistake Lessons are not affected.'
      )
    ) {
      return;
    }
    setClearingStale(true);
    try {
      const count = await dismissStale(24);
      toast({
        title: count > 0 ? `Cleared ${count} stale pending check(s)` : 'No stale pending checks (> 24h)',
        description:
          count > 0 ? 'Accuracy % and mistake lessons were kept untouched.' : undefined,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not clear stale checks',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setClearingStale(false);
    }
  };

  const handleGradeFromSales = async () => {
    setGradingSales(true);
    try {
      const res = await gradeFromSales();
      const totalGraded = res.matchedCorrect + res.matchedEdited;
      toast({
        title: totalGraded > 0
          ? `Graded ${totalGraded} check(s) from Sales activity`
          : 'No matching Sales actions found yet',
        description: `Checked ${res.checked}: ${res.matchedCorrect} correct, ${res.matchedEdited} corrected (lessons saved), ${res.skipped} still pending.`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not grade from Sales activity',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setGradingSales(false);
    }
  };

  const totalReviewed = data?.accuracyByAction.reduce((s, r) => s + r.totalReviewed, 0) ?? 0;
  const totalCorrect = data?.accuracyByAction.reduce((s, r) => s + r.correctCount, 0) ?? 0;
  const overallPct = totalReviewed > 0 ? `${Math.round((totalCorrect / totalReviewed) * 100)}%` : '—';

  return (
    <div className="max-w-6xl mx-auto py-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Bot className="w-6 h-6 text-blue-600" />
            Messenger AI Copilot &amp; Accuracy
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Native Gemini + Supabase Copilot (no n8n). Tests chat bursts in Approval First mode, tracks accuracy, and learns from every mistake.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={data?.autoScanEnabled ? 'default' : 'outline'}
            size="sm"
            onClick={() => void handleToggleAutoScan()}
            disabled={!data || togglingScan}
            className={data?.autoScanEnabled ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : undefined}
          >
            <Power className="w-4 h-4 mr-1.5" />
            {data?.autoScanEnabled ? 'Auto-Scan: ON (90s)' : 'Auto-Scan: OFF'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {(data?.pendingActions.length ?? 0) > 0 && (
            <>
              <Button variant="outline" size="sm" onClick={() => void handleGradeFromSales()} disabled={gradingSales}>
                <CheckCheck className={`w-4 h-4 mr-1.5 ${gradingSales ? 'animate-pulse' : ''}`} />
                {gradingSales ? 'Grading...' : 'Grade from Sales'}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void handleClearStale()} disabled={clearingStale}>
                <Trash2 className="w-4 h-4 mr-1.5" />
                {clearingStale ? 'Clearing...' : 'Clear Stale (> 24h)'}
              </Button>
            </>
          )}
          <Button size="sm" onClick={() => void handleScan()} disabled={scanning}>
            <Sparkles className={`w-4 h-4 mr-1.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning Chats...' : 'Scan Recent Chats'}
          </Button>
        </div>
      </div>

      {/* Meta Permission & Auto-Scan Notice */}
      <div className="flex items-start gap-2 rounded-xl border border-blue-500/25 bg-blue-500/5 px-3.5 py-2.5 text-xs text-blue-800 dark:text-blue-200">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          <b>Auto-Scan {data?.autoScanEnabled ? 'ON' : 'OFF'}</b>
          {data?.lastAutoScanAt
            ? ` (last run ${new Date(data.lastAutoScanAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`
            : ''}
          {' • '}
          <b>Meta Send permission pending:</b> No messages are sent automatically. Use <b>Copy Reply</b> to paste into Meta Business Suite / Messenger, and turn on <b>Sales Pop-up</b> under Accuracy &amp; Rollout Rules when ready for sales.
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="border border-border rounded-2xl p-3 bg-card">
          <div className="text-[10px] font-bold uppercase text-muted-foreground">Pending Checks</div>
          <div className="text-xl font-bold mt-0.5">{data?.pendingActions.length ?? 0}</div>
        </div>
        <div className="border border-border rounded-2xl p-3 bg-card">
          <div className="text-[10px] font-bold uppercase text-muted-foreground">Overall Accuracy</div>
          <div className="text-xl font-bold mt-0.5">{overallPct} <span className="text-xs font-normal text-muted-foreground">({totalReviewed} checked)</span></div>
        </div>
        <div className="border border-border rounded-2xl p-3 bg-card">
          <div className="text-[10px] font-bold uppercase text-muted-foreground">Active Lessons</div>
          <div className="text-xl font-bold mt-0.5">{data?.lessons.filter((l) => l.active).length ?? 0}</div>
        </div>
        <div className="border border-border rounded-2xl p-3 bg-card">
          <div className="text-[10px] font-bold uppercase text-muted-foreground">Product Aliases</div>
          <div className="text-xl font-bold mt-0.5">{data?.aliases.length ?? 0}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
        {[
          { key: 'pending' as const, label: `Pending Checks (${data?.pendingActions.length ?? 0})` },
          { key: 'rules' as const, label: 'Accuracy & Rollout Rules' },
          { key: 'lessons' as const, label: `Mistake Log & Aliases (${(data?.lessons.length ?? 0) + (data?.aliases.length ?? 0)})` },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
              tab === t.key ? 'bg-primary text-primary-foreground' : 'bg-muted/50 hover:bg-muted text-muted-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <div className="py-16 text-center text-xs text-muted-foreground">Loading Copilot dashboard...</div>
      ) : tab === 'pending' ? (
        <MessengerAiQueuePanel
          actions={data?.pendingActions ?? []}
          busyId={busyId}
          onReview={reviewAction}
          emptyHint="Click Scan Recent Chats above to analyze recent unanalyzed Messenger bursts and review what the Copilot proposes."
        />
      ) : data ? (
        <MessengerAiAccuracyPanel
          data={data}
          section={tab === 'rules' ? 'rules' : 'lessons'}
          onUpdateRule={updateRule}
          onToggleLesson={toggleLesson}
          onDeleteLesson={deleteLesson}
          onAddAlias={addAlias}
          onDeleteAlias={deleteAlias}
        />
      ) : null}
    </div>
  );
}
