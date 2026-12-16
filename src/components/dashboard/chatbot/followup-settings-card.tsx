'use client';

import React, { useEffect, useState } from 'react';
import { MessageCircleHeart, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { fetchFollowupSummary } from '@/hooks/useChatFollowups';
import type { ChatbotSettings } from '@/types';
import type { FollowupPerformanceSummary } from '@/types/chat-followups.types';

interface Props {
  settings: ChatbotSettings;
  busyId: string | null;
  onSaveSettings: (patch: Partial<ChatbotSettings>) => Promise<void>;
}

export function FollowupSettingsCard({ settings, busyId, onSaveSettings }: Props) {
  const [summary, setSummary] = useState<FollowupPerformanceSummary | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  const loadStats = async () => {
    setLoadingStats(true);
    try {
      const res = await fetchFollowupSummary(30);
      setSummary(res.summary);
      setStatsError(res.error);
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    void loadStats();
  }, []);

  const handleToggleAutoSend = (next: boolean) => {
    if (next) {
      const msg = settings.autoSendEnabled
        ? 'Enable Auto-Send Follow-Ups? Due Touch 1/2/3 messages (and Touch 2 photos if enabled) will be sent automatically via Pancake between 8 AM and 9 PM PHT.'
        : 'Enable Auto-Send Follow-Ups? Note: Master Auto-Send is currently OFF, so follow-ups will stay in Draft & Copy mode until Master Auto-Send is also turned ON. Continue?';
      if (!window.confirm(msg)) return;
    }
    void onSaveSettings({ followupAutoSendEnabled: next });
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <div>
          <div className="font-bold text-sm flex items-center gap-1.5">
            <MessageCircleHeart className="w-4 h-4 text-pink-600" />
            Option A Follow-Ups (Tailored Product Pick via Pancake)
          </div>
          <div className="text-xs text-muted-foreground">
            Touch 1 (2–3h check-in) → Touch 2 (10–20h tailored in-stock pick + photo) → Touch 3 (high-intent only, 6h+ gap).
            <b> Product links are disabled until reviewed.</b>
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={() => void loadStats()} disabled={loadingStats}>
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loadingStats ? 'animate-spin' : ''}`} />
          Refresh Stats
        </Button>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Auto-Send Follow-Ups</div>
            <div className="text-[11px] text-muted-foreground">Requires Master Auto-Send ON (8 AM–9 PM PHT)</div>
            {settings.followupAutoSendEnabled && !settings.autoSendEnabled && (
              <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
                Paused until Master Auto-Send is turned ON above.
              </div>
            )}
          </div>
          <Switch
            checked={settings.followupAutoSendEnabled}
            disabled={busyId === 'settings'}
            onCheckedChange={handleToggleAutoSend}
          />
        </div>

        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Touch 3 (High-Intent Only)</div>
            <div className="text-[11px] text-muted-foreground">3rd nudge for ready/deciding/budget leads</div>
          </div>
          <Switch
            checked={settings.followupStage3Enabled}
            disabled={busyId === 'settings'}
            onCheckedChange={(v) => void onSaveSettings({ followupStage3Enabled: v })}
          />
        </div>

        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Attach Photo on Touch 2</div>
            <div className="text-[11px] text-muted-foreground">Send catalog photo of tailored pick via Pancake</div>
          </div>
          <Switch
            checked={settings.followupIncludeProductPhoto}
            disabled={busyId === 'settings'}
            onCheckedChange={(v) => void onSaveSettings({ followupIncludeProductPhoto: v })}
          />
        </div>
      </div>

      {statsError && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive flex items-center justify-between gap-2">
          <span>Could not load follow-up ROI stats: {statsError}</span>
          <Button size="sm" variant="outline" onClick={() => void loadStats()} disabled={loadingStats}>
            Retry
          </Button>
        </div>
      )}

      {summary && (
        <div className="rounded-xl border border-border overflow-hidden">
          <div className="px-3 py-2 bg-muted/40 text-xs font-semibold flex items-center justify-between">
            <span>Last {summary.days} Days Follow-Up ROI (Sent via Pancake / Manual)</span>
            <span className="text-muted-foreground font-normal">
              {summary.totalSent} sent · {summary.totalReplied} replied · {summary.totalOrders7d} orders (₱{summary.totalRevenue7d.toLocaleString('en-PH')})
            </span>
          </div>
          <div className="divide-y divide-border text-xs">
            {summary.stages.map((s) => (
              <div key={s.stage} className="grid grid-cols-5 gap-2 px-3 py-2 items-center">
                <span className="col-span-2 font-medium">{s.label}</span>
                <span>{s.sent} sent</span>
                <span>{s.replied} replied ({s.replyRatePct}%)</span>
                <span className="text-right font-medium">
                  {s.orders7d} ord ({s.conv7dPct}%) · ₱{s.revenue7d.toLocaleString('en-PH')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
