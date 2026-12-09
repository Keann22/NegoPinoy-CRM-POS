'use client';

import React, { useEffect, useState } from 'react';
import { Lock, Save, Send, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { HandoverWatchSettingsCard } from './handover-watch-settings-card';
import type { ChatbotSettings, ChatbotTopic, ChatbotTopicRule } from '@/types';

interface Props {
  settings: ChatbotSettings;
  rules: ChatbotTopicRule[];
  todayAiCallCount: number;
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

  const handleToggleAutoSend = async (next: boolean) => {
    if (next) {
      const ok = window.confirm(
        'Meta Send permission warning: Only enable Master Auto-Send AFTER Facebook approves pages_messaging and Test Meta Send succeeds. Continue?'
      );
      if (!ok) return;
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
        body: JSON.stringify({ action: 'test_meta_send', psid: testPsid.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Meta Send failed');
      toast({ title: 'Meta Send succeeded!', description: 'Message delivered to test PSID.' });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Meta Send check failed (expected while pending)',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingSend(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Meta Pending Banner */}
      <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          <div className="font-bold">Meta Send Permission Pending — Draft &amp; Copy Mode Active</div>
          <p className="mt-0.5">
            No customer replies are sent to Facebook automatically while <b>Master Auto-Send</b> is OFF.
            Staff copy drafts from the Shadow Queue or Live Chat into Meta Business Suite.
          </p>
        </div>
      </div>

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
              <div className="text-[11px] text-muted-foreground">Keep OFF until Meta approves send</div>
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
            <span className="font-semibold">Human Takeover Pause (Hours)</span>
            <input type="number" value={pauseHours} onChange={(e) => setPauseHours(Number(e.target.value) || 12)} className="w-full px-3 py-1.5 rounded-lg border border-input bg-background" />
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

      {/* Meta Diagnostic */}
      <Card className="p-4 space-y-2">
        <div className="font-bold text-sm">Meta Send Diagnostic (Owner Test PSID Only)</div>
        <p className="text-xs text-muted-foreground">
          Use this once Meta approves <code>pages_messaging</code> to verify live delivery before turning on Master Auto-Send.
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

      <HandoverWatchSettingsCard />
    </div>
  );
}
