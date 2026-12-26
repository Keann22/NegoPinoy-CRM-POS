'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Clock, ExternalLink, MessageSquareWarning, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import type { HandoverAlertKind } from '@/lib/chatbot/handover-watch-clock';

interface HandoverWatchPreviewItem {
  id: string;
  psid: string;
  customerName: string | null;
  transferAt: string;
  assignedAgentName: string | null;
  alertKind: HandoverAlertKind;
  source?: 'meta_ai' | 'crm_chatbot';
  escalationReason?: string | null;
}

const ALERT_LABELS: Record<Exclude<HandoverAlertKind, 'none'>, string> = {
  owner_no_reply: 'No human reply within 2 shift hours',
  agent_no_order: 'Replied, but no order created yet',
  owner_no_order: 'Still no order the next morning',
};

export function HandoverWatchSettingsCard() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [popupsEnabled, setPopupsEnabled] = useState(false);
  const [alerts, setAlerts] = useState<HandoverWatchPreviewItem[]>([]);
  const [missed, setMissed] = useState<HandoverWatchPreviewItem[]>([]);
  const [showPreview, setShowPreview] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/chatbot/handover-watch?preview=1', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        popupsEnabled?: boolean;
        alerts?: HandoverWatchPreviewItem[];
        missedHandovers?: HandoverWatchPreviewItem[];
      };
      setPopupsEnabled(Boolean(data.popupsEnabled));
      setAlerts(data.alerts ?? []);
      setMissed(data.missedHandovers ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const togglePopups = async (enabled: boolean) => {
    setSaving(true);
    try {
      const res = await fetch('/api/chatbot/handover-watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_popups', enabled }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not update setting');
      setPopupsEnabled(enabled);
      toast({
        title: enabled ? 'Handover Watch pop-ups enabled' : 'Handover Watch back in Dry-Run Mode',
      });
      await load();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Update failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="font-bold text-sm flex items-center gap-2">
            <MessageSquareWarning className="w-4 h-4 text-amber-600" />
            <span>Unanswered Handover Watch</span>
            <Badge variant={popupsEnabled ? 'default' : 'secondary'} className="text-[10px]">
              {popupsEnabled ? 'Pop-ups Live' : 'Dry-Run Mode'}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Flags Meta AI handovers and CRM chatbot escalations with no human reply in 2 shift hours (8 AM–9 PM; pauses on Sundays &amp; scheduled off-days) or no order by 6 PM / next working morning.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Button type="button" size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <label className="flex items-center gap-2 text-xs font-semibold">
            <span>Show Pop-ups</span>
            <Switch checked={popupsEnabled} disabled={saving || loading} onCheckedChange={(v) => void togglePopups(v)} />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          Currently due: <b>{alerts.length}</b> recent alert(s)
          {missed.length > 0 ? ` · ${missed.length} older (> 7d)` : ''}
        </span>
        {(alerts.length > 0 || missed.length > 0) && (
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="font-semibold text-primary hover:underline"
          >
            {showPreview ? 'Hide dry-run preview' : 'Preview due handovers'}
          </button>
        )}
      </div>

      {showPreview && (alerts.length > 0 || missed.length > 0) && (
        <div className="space-y-1.5 max-h-60 overflow-y-auto border-t pt-2.5 text-xs">
          {[...alerts, ...missed].slice(0, 20).map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg border p-2 bg-muted/20">
              <div className="min-w-0">
                <div className="font-semibold truncate flex items-center gap-1.5">
                  <span className="truncate">{a.customerName || `Chat ${a.psid.slice(-4)}`}</span>
                  {a.source === 'crm_chatbot' && (
                    <Badge variant="outline" className="text-[10px] bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25 shrink-0">
                      Chatbot Escalation
                    </Badge>
                  )}
                  {a.assignedAgentName ? <span className="font-normal text-muted-foreground"> · {a.assignedAgentName}</span> : null}
                </div>
                <div className="text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1">
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>{a.alertKind !== 'none' ? ALERT_LABELS[a.alertKind] : ''}</span>
                </div>
              </div>
              <Link
                href={`/dashboard/chat?psid=${encodeURIComponent(a.psid)}`}
                className="shrink-0 inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-[11px] font-semibold hover:bg-muted"
              >
                <span>Open Chat</span>
                <ExternalLink className="w-3 h-3" />
              </Link>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
