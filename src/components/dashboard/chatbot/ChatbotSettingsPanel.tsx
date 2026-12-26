'use client';

import React, { useEffect, useState } from 'react';
import { Lock, Save, Send, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import type {
  ChatbotCheckerStats7d,
  ChatbotSettings,
  ChatbotTopic,
  ChatbotTopicRule,
  MessengerDeliveryStatus,
} from '@/types';
import { HandoverWatchSettingsCard } from './handover-watch-settings-card';
import { EscalationHandoffSettingsCard, draftOnlyHandoffWarning } from './escalation-handoff-settings-card';
import { StaffScheduleSettingsCard } from './staff-schedule-settings-card';
import { AnswerCheckerSettingsCard } from './answer-checker-settings-card';
import { CommentAiSettingsCard } from './comment-ai-settings-card';
import { FollowupSettingsCard } from './followup-settings-card';
import { ShopLinkSettingsCard } from './shop-link-settings-card';

interface Props {
  settings: ChatbotSettings;
  rules: ChatbotTopicRule[];
  todayAiCallCount: number;
  checkerStats7d?: ChatbotCheckerStats7d;
  deliveryStatus?: MessengerDeliveryStatus;
  busyId: string | null;
  onSaveSettings: (patch: Partial<ChatbotSettings>) => Promise<void>;
  onUpdateRule: (
    topic: ChatbotTopic,
    patch: { enabled?: boolean; mode?: 'draft_only' | 'auto_send'; minConfidence?: number }
  ) => Promise<void>;
}

export function ChatbotSettingsPanel({
  settings,
  rules,
  todayAiCallCount,
  checkerStats7d,
  deliveryStatus,
  busyId,
  onSaveSettings,
  onUpdateRule,
}: Props) {
  const { toast } = useToast();
  const [preorderNote, setPreorderNote] = useState(settings.preorderLeadTimeNote);
  const [policyPrompt, setPolicyPrompt] = useState(settings.storePolicyPrompt);
  const [maxCalls, setMaxCalls] = useState(settings.maxDailyAiCalls);
  const [pauseHours, setPauseHours] = useState(settings.humanPauseHours);
  const [quietSec, setQuietSec] = useState(settings.quietWindowSeconds);
  const [testPsid, setTestPsid] = useState('');
  const [testingSend, setTestingSend] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the form when saved settings arrive
    setPreorderNote(settings.preorderLeadTimeNote);
    setPolicyPrompt(settings.storePolicyPrompt);
    setMaxCalls(settings.maxDailyAiCalls);
    setPauseHours(settings.humanPauseHours);
    setQuietSec(settings.quietWindowSeconds);
  }, [settings]);

  const handleSaveText = async () => {
    try {
      await onSaveSettings({
        preorderLeadTimeNote: preorderNote,
        storePolicyPrompt: policyPrompt,
        maxDailyAiCalls: maxCalls,
        humanPauseHours: pauseHours,
        quietWindowSeconds: quietSec,
      });
      toast({ title: 'Chatbot settings saved' });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Save failed', description: err instanceof Error ? err.message : String(err) });
    }
  };

  const pancakeReady = Boolean(deliveryStatus?.pancakeConfigured);

  const handleToggleAutoSend = async (next: boolean) => {
    if (next) {
      const promptMsg = pancakeReady
        ? 'Master Auto-Send warning: Only enable Master Auto-Send AFTER Test Send via Pancake API succeeds and shadow accuracy checks pass. Continue?'
        : 'Meta Send permission warning: Only enable Master Auto-Send AFTER Facebook approves pages_messaging and Test Send succeeds. Continue?';
      const ok = window.confirm(promptMsg);
      if (!ok) return;
      const draftOnlyWarning = draftOnlyHandoffWarning(settings, rules);
      if (draftOnlyWarning && !window.confirm(`${draftOnlyWarning}\n\nTurn on Master Auto-Send anyway?`)) return;
    }
    await onSaveSettings({ autoSendEnabled: next });
  };

  const handleTestMetaSend = async () => {
    if (!testPsid.trim()) return;
    setTestingSend(true);
    try {
      const res = await fetch('/api/chatbot/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test_send', psid: testPsid.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Messenger send failed');
      const via = json.channel === 'pancake' ? 'Pancake API' : 'Meta Graph API';
      toast({
        title: `Test Send succeeded via ${via}!`,
        description: json.messageId ? `Delivered (mid: ${String(json.messageId).slice(0, 28)})` : 'Message delivered to test PSID.',
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Test Send failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingSend(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Delivery Channel Status Banner */}
      {pancakeReady ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200">
          <Send className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">
              Pancake API Ready (Page {deliveryStatus?.pancakePageId}) — {settings.autoSendEnabled ? 'Master Auto-Send ON' : 'Draft & Copy Mode Active'}
            </div>
            <p className="mt-0.5">
              Replies send through Pancake&apos;s official API (no extra per-message Pancake fee; webhook{' '}
              {deliveryStatus?.webhookSecretConfigured ? 'secret configured' : 'secret not set yet'}). Keep{' '}
              <b>Master Auto-Send</b> OFF until Test Send and shadow accuracy checks pass.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          <Lock className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Pancake Token Not Set Yet — Draft &amp; Copy Mode Active</div>
            <p className="mt-0.5">
              Add <code>PANCAKE_PAGE_ACCESS_TOKEN</code> (and <code>PANCAKE_WEBHOOK_SECRET</code>) in Vercel /{' '}
              <code>.env.local</code>, or wait for Meta <code>pages_messaging</code> approval. No customer replies are
              sent automatically while <b>Master Auto-Send</b> is OFF.
            </p>
          </div>
        </div>
      )}

      {/* Master Switches */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
          <div>
            <div className="font-bold text-sm">Rollout &amp; Meta Transfer Switches</div>
            <div className="text-xs text-muted-foreground">
              Today&apos;s AI usage: <b>{todayAiCallCount}</b> / {settings.maxDailyAiCalls} calls
            </div>
          </div>
          <Button size="sm" onClick={() => void handleSaveText()} disabled={busyId === 'settings'}>
            <Save className="w-3.5 h-3.5 mr-1.5" /> Save Config
          </Button>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold">Only Fire After Meta AI Transfer</div>
              <div className="text-[11px] text-muted-foreground">Stay silent while Meta AI owns the chat</div>
            </div>
            <Switch
              checked={settings.onlyAfterMetaTransfer}
              onCheckedChange={(v) => void onSaveSettings({ onlyAfterMetaTransfer: v })}
            />
          </div>

          <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold">Background Shadow Scan</div>
              <div className="text-[11px] text-muted-foreground">Auto-draft transferred threads on cron</div>
            </div>
            <Switch
              checked={settings.shadowScanEnabled}
              onCheckedChange={(v) => void onSaveSettings({ shadowScanEnabled: v })}
            />
          </div>

          <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5 text-rose-600" /> Master Auto-Send
              </div>
              <div className="text-[11px] text-muted-foreground">
                {pancakeReady ? 'Keep OFF until Test Send & shadow checks pass' : 'Keep OFF until Meta approves send'}
              </div>
            </div>
            <Switch checked={settings.autoSendEnabled} onCheckedChange={(v) => void handleToggleAutoSend(v)} />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3 pt-1">
          <label className="text-xs space-y-1">
            <span className="font-semibold">Daily AI Call Cap</span>
            <input type="number" value={maxCalls} onChange={(e) => setMaxCalls(Number(e.target.value) || 300)} className="w-full px-3 py-1.5 rounded-lg border border-input bg-background" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-semibold">Keep Chat / Hard Escalation Pause (Hours)</span>
            <input type="number" value={pauseHours} onChange={(e) => setPauseHours(Number(e.target.value) || 12)} className="w-full px-3 py-1.5 rounded-lg border border-input bg-background" />
            <span className="block text-[10px] text-muted-foreground">
              Routine human replies cool down in 30 min; this applies to &ldquo;I&apos;ll keep this chat&rdquo; &amp; hard escalations.
            </span>
          </label>
          <label className="text-xs space-y-1">
            <span className="font-semibold">Burst Quiet Window (Seconds)</span>
            <input type="number" value={quietSec} onChange={(e) => setQuietSec(Number(e.target.value) || 30)} className="w-full px-3 py-1.5 rounded-lg border border-input bg-background" />
          </label>
        </div>

        <label className="block text-xs space-y-1">
          <span className="font-semibold">Zero-Shelf Pre-Order Wording (Lean Inventory Rule)</span>
          <input
            type="text"
            value={preorderNote}
            onChange={(e) => setPreorderNote(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-input bg-background"
          />
        </label>

        <label className="block text-xs space-y-1">
          <span className="font-semibold">Store Policy Prompt (GCash, COD, Lay-away, Shipping)</span>
          <textarea
            value={policyPrompt}
            onChange={(e) => setPolicyPrompt(e.target.value)}
            rows={5}
            className="w-full px-3 py-2 rounded-xl border border-input bg-background"
          />
        </label>
      </Card>

      {/* Per-Topic Mode Table */}
      <Card className="p-4 space-y-3">
        <div className="font-bold text-sm">Per-Topic Rollout Rules</div>
        <div className="space-y-2">
          {rules.map((r) => (
            <div key={r.topic} className="p-3 rounded-xl border border-border flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="max-w-lg">
                <div className="font-semibold flex items-center gap-2">
                  {r.label}
                  <Badge variant="outline" className="text-[10px]">min {Math.round(r.minConfidence * 100)}%</Badge>
                </div>
                <div className="text-[11px] text-muted-foreground">{r.description}</div>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <span>Enabled</span>
                  <Switch
                    checked={r.enabled}
                    disabled={busyId === r.topic}
                    onCheckedChange={(v) => void onUpdateRule(r.topic, { enabled: v })}
                  />
                </label>
                <select
                  value={r.mode}
                  disabled={busyId === r.topic}
                  onChange={(e) => void onUpdateRule(r.topic, { mode: e.target.value as 'draft_only' | 'auto_send' })}
                  className="px-2.5 py-1.5 rounded-lg border border-input bg-background text-xs"
                >
                  <option value="draft_only">Draft &amp; Copy Only</option>
                  <option value="auto_send">Auto-Send (when Master ON)</option>
                </select>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Messenger Send Diagnostic */}
      <Card className="p-4 space-y-2">
        <div className="font-bold text-sm">Messenger Test Send (Owner Test PSID Only)</div>
        <p className="text-xs text-muted-foreground">
          Active channel: <b>{pancakeReady ? `Pancake API (Page ${deliveryStatus?.pancakePageId})` : 'Meta Graph API (fallback)'}</b>.
          Send 1 test message to your own PSID before enabling Master Auto-Send.
        </p>
        <div className="flex gap-2 max-w-md">
          <input
            type="text"
            value={testPsid}
            onChange={(e) => setTestPsid(e.target.value)}
            placeholder="Paste owner test PSID..."
            className="flex-1 text-xs px-3 py-2 rounded-xl border border-input bg-background"
          />
          <Button size="sm" variant="outline" onClick={() => void handleTestMetaSend()} disabled={testingSend || !testPsid.trim()}>
            <Send className="w-3.5 h-3.5 mr-1" /> Test Send
          </Button>
        </div>
      </Card>

      <EscalationHandoffSettingsCard
        settings={settings}
        rules={rules}
        busyId={busyId}
        testPsid={testPsid}
        onSaveSettings={onSaveSettings}
      />

      <StaffScheduleSettingsCard
        settings={settings}
        busyId={busyId}
        onSaveSettings={onSaveSettings}
      />

      <AnswerCheckerSettingsCard
        settings={settings}
        checkerStats7d={checkerStats7d}
        busyId={busyId}
        onSaveSettings={onSaveSettings}
      />

      <CommentAiSettingsCard
        settings={settings}
        busyId={busyId}
        onSaveSettings={onSaveSettings}
      />

      <FollowupSettingsCard
        settings={settings}
        busyId={busyId}
        onSaveSettings={onSaveSettings}
      />

      <ShopLinkSettingsCard
        settings={settings}
        onSaveSettings={onSaveSettings}
      />

      <HandoverWatchSettingsCard />
    </div>
  );
}
