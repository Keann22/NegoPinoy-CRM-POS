'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Clock, ExternalLink, MessageSquareWarning } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { usePopupSnooze } from '@/hooks/usePopupSnooze';
import { useToast } from '@/hooks/use-toast';
import { useUserProfile } from '@/hooks/useUserProfile';
import { FLOATING_PILL_PRIORITY, FloatingPill } from '@/components/dashboard/floating-pill-stack';
import type { HandoverAlertKind } from '@/lib/chatbot/handover-watch-clock';

interface HandoverAlert {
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

export function HandoverWatchPopup() {
  const { toast } = useToast();
  const { userProfile } = useUserProfile();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const isManagement = roles.some((r) => r === 'owner' || r === 'admin');
  const canSee = isManagement || roles.some((r) => r === 'sales');
  const [alerts, setAlerts] = useState<HandoverAlert[]>([]);
  const [missed, setMissed] = useState<HandoverAlert[]>([]);
  const [showMissed, setShowMissed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!canSee) return;
    try {
      const res = await fetch('/api/chatbot/handover-watch', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        popupsEnabled?: boolean;
        alerts?: HandoverAlert[];
        missedHandovers?: HandoverAlert[];
      };
      if (data.popupsEnabled) {
        setAlerts(data.alerts ?? []);
        setMissed(data.missedHandovers ?? []);
      } else {
        setAlerts([]);
        setMissed([]);
      }
    } catch {
      // Quietly ignore transient network errors.
    }
  }, [canSee]);

  const { minimized, setMinimized } = usePopupSnooze('handover-watch', load);

  useEffect(() => {
    if (!canSee) return;
    void load();
    const timer = setInterval(() => void load(), 120_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [canSee, load]);

  if (!canSee || (alerts.length === 0 && missed.length === 0)) return null;
  const totalCount = alerts.length > 0 ? alerts.length : missed.length;
  const showMissedList = showMissed || alerts.length === 0;

  const dismiss = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch('/api/chatbot/handover-watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss', id }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(json?.error || 'Could not dismiss alert');
      await load();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not dismiss alert',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyId(null);
    }
  };

  if (minimized) {
    return (
      <FloatingPill priority={FLOATING_PILL_PRIORITY.handoverWatch}>
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="inline-flex items-center gap-2 rounded-full bg-amber-600 px-4 py-2 text-sm font-semibold text-white shadow-lg hover:bg-amber-700"
        >
          <MessageSquareWarning className="h-4 w-4" />{' '}
          {alerts.length > 0
            ? `${alerts.length} handover alert${alerts.length === 1 ? '' : 's'}`
            : `${missed.length} missed handover${missed.length === 1 ? '' : 's'}`}
        </button>
      </FloatingPill>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) setMinimized(true); }}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[85dvh] overflow-y-auto p-4 rounded-xl space-y-3">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base text-amber-700 dark:text-amber-300">
            <MessageSquareWarning className="h-5 w-5 shrink-0" /> Unanswered Handover Watch ({totalCount})
          </DialogTitle>
          <DialogDescription className="text-xs">
            Chats handed over by Meta AI or escalated by the CRM chatbot that still need a reply or an order.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2.5 text-xs">
          {alerts.slice(0, 10).map((a) => (
            <div key={a.id} className="rounded-xl border p-3 space-y-2 bg-card">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-bold text-sm truncate">{a.customerName || `Chat ${a.psid.slice(-4)}`}</span>
                  {a.source === 'crm_chatbot' && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 shrink-0">
                      Chatbot Escalation
                    </span>
                  )}
                </div>
                {a.assignedAgentName && <span className="text-muted-foreground shrink-0">{a.assignedAgentName}</span>}
              </div>
              {a.source === 'crm_chatbot' && a.escalationReason && (
                <div className="text-[11px] text-muted-foreground">{a.escalationReason}</div>
              )}
              <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-200 font-medium">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span>{a.alertKind !== 'none' ? ALERT_LABELS[a.alertKind] : ''}</span>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Link
                  href={`/dashboard/chat?psid=${encodeURIComponent(a.psid)}`}
                  onClick={() => setMinimized(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-primary text-primary-foreground px-3 py-1.5 font-semibold"
                >
                  Open Chat <ExternalLink className="h-3 w-3" />
                </Link>
                {isManagement && (
                  <Button type="button" size="sm" variant="outline" disabled={busyId === a.id} onClick={() => void dismiss(a.id)}>
                    Dismiss
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
        {missed.length > 0 && (
          <div className="border-t pt-2.5 space-y-2 text-xs">
            {alerts.length > 0 && (
              <button
                type="button"
                onClick={() => setShowMissed((v) => !v)}
                className="text-xs font-semibold text-muted-foreground hover:text-foreground"
              >
                {showMissedList ? 'Hide' : 'Show'} missed handovers (&gt; 7 days) ({missed.length})
              </button>
            )}
            {showMissedList &&
              missed.slice(0, 15).map((a) => (
                <div key={a.id} className="rounded-lg border p-2.5 flex items-center justify-between gap-2 bg-muted/30">
                  <div className="min-w-0">
                    <div className="font-semibold truncate flex items-center gap-1.5">
                      <span className="truncate">{a.customerName || `Chat ${a.psid.slice(-4)}`}</span>
                      {a.source === 'crm_chatbot' && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 shrink-0">
                          Chatbot Escalation
                        </span>
                      )}
                    </div>
                    {a.source === 'crm_chatbot' && a.escalationReason && (
                      <div className="text-[11px] text-muted-foreground truncate">{a.escalationReason}</div>
                    )}
                    <div className="text-[11px] text-muted-foreground">
                      {a.assignedAgentName || 'Unassigned'} · {a.alertKind !== 'none' ? ALERT_LABELS[a.alertKind] : ''}
                    </div>
                  </div>
                  {isManagement && (
                    <Button type="button" size="sm" variant="ghost" disabled={busyId === a.id} onClick={() => void dismiss(a.id)}>
                      Dismiss
                    </Button>
                  )}
                </div>
              ))}
          </div>
        )}
        <Button variant="ghost" className="w-full" onClick={() => setMinimized(true)}>
          Later
        </Button>
      </DialogContent>
    </Dialog>
  );
}
