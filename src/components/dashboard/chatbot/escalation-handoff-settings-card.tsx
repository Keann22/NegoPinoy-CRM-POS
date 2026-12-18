'use client';

import React, { useEffect, useState } from 'react';
import { MessageSquareReply, Save, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import type { ChatbotSettings, ChatbotTopicRule } from '@/types';

/**
 * With "Hand Off Draft-Only Topics" ON, every topic left in Draft & Copy Only gets the holding reply
 * (once per chat) once Master Auto-Send is ON. If no topic is on Auto-Send, the bot never answers a chat itself.
 */
export function draftOnlyHandoffWarning(settings: ChatbotSettings, rules: ChatbotTopicRule[]): string | null {
  if (!settings.escalateDraftOnlyTopics) return null;
  const enabled = rules.filter((r) => r.enabled);
  const draftOnly = enabled.filter((r) => r.mode === 'draft_only');
  if (enabled.length === 0 || draftOnly.length === 0) return null;
  // Soft handover (2026-12-18): no pause; one holding reply, then quiet on those topics until an agent replies.
  const pause = 'stays quiet on those topics until an agent replies (it still answers Auto-Send topics)';
  if (draftOnly.length === enabled.length) {
    return `All ${enabled.length} topics are Draft & Copy Only. With Master Auto-Send ON, the chatbot will not answer any chat itself: every chat Meta hands over gets the holding reply once, then the bot stays quiet until an agent replies. Set some topics to Auto-Send first, or turn off "Hand Off Draft-Only Topics".`;
  }
  return `${draftOnly.length} of ${enabled.length} topics are Draft & Copy Only (${draftOnly.map((r) => r.label).join(', ')}). With Master Auto-Send ON, chats on those topics get the holding reply (once) instead of an answer, and the bot ${pause}.`;
}

interface Props {
  settings: ChatbotSettings;
  rules: ChatbotTopicRule[];
  busyId: string | null;
  testPsid: string;
  onSaveSettings: (patch: Partial<ChatbotSettings>) => Promise<void>;
}

export function EscalationHandoffSettingsCard({ settings, rules, busyId, testPsid, onSaveSettings }: Props) {
  const draftOnlyWarning = draftOnlyHandoffWarning(settings, rules);
  const { toast } = useToast();
  const [holdingMsg, setHoldingMsg] = useState(settings.escalationHandoffMessage);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs textarea when saved settings reload
    setHoldingMsg(settings.escalationHandoffMessage);
  }, [settings.escalationHandoffMessage]);

  const handleSaveMessage = async () => {
    try {
      await onSaveSettings({ escalationHandoffMessage: holdingMsg });
      toast({ title: 'Escalation holding message saved' });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Save failed',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleTestHandoff = async () => {
    if (!testPsid.trim()) return;
    setTesting(true);
    try {
      const res = await fetch('/api/chatbot/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test_escalation_handoff', psid: testPsid.trim() }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        handoffMeta?: {
          holdingReplySent?: boolean;
          messageId?: string | null;
          copilotActionId?: string | null;
          telegramSent?: boolean;
          error?: string | null;
        };
      };
      if (!res.ok || !json.success) throw new Error(json.error || 'Test escalation handoff failed');
      const parts: string[] = [];
      if (json.handoffMeta?.holdingReplySent) parts.push('Holding reply sent');
      else if (!settings.escalationHandoffSendEnabled) parts.push('Holding reply switch is OFF (skipped)');
      if (json.handoffMeta?.copilotActionId) parts.push('Copilot card created');
      if (json.handoffMeta?.telegramSent) parts.push('Telegram ping sent');
      toast({
        title: 'Test Escalation Handoff succeeded!',
        description: parts.length > 0 ? parts.join(' · ') : 'Handoff checks completed.',
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Test Escalation Handoff failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <div>
          <div className="font-bold text-sm flex items-center gap-2">
            <MessageSquareReply className="w-4 h-4 text-indigo-600" />
            <span>Escalation Handoff (When AI Cannot Answer)</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Only fires when <b>Master Auto-Send</b> is ON. Sends a polite holding reply, pauses the bot, and puts a
            &ldquo;Needs Reply&rdquo; card in the left-side floating bar &amp; AI Checks.
          </p>
        </div>
        <Button size="sm" onClick={() => void handleSaveMessage()} disabled={busyId === 'settings'}>
          <Save className="w-3.5 h-3.5 mr-1.5" /> Save Message
        </Button>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Send Polite Holding Reply</div>
            <div className="text-[11px] text-muted-foreground">Tell customer sales will check &amp; pause bot</div>
          </div>
          <Switch
            checked={settings.escalationHandoffSendEnabled}
            onCheckedChange={(v) => void onSaveSettings({ escalationHandoffSendEnabled: v })}
          />
        </div>

        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Hand Off Draft-Only Topics</div>
            <div className="text-[11px] text-muted-foreground">Also hand off topics left in Draft &amp; Copy Only</div>
          </div>
          <Switch
            checked={settings.escalateDraftOnlyTopics}
            onCheckedChange={(v) => void onSaveSettings({ escalateDraftOnlyTopics: v })}
          />
        </div>

        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Telegram Escalation Ping</div>
            <div className="text-[11px] text-muted-foreground">Optional instant alert in Telegram</div>
          </div>
          <Switch
            checked={settings.escalationTelegramEnabled}
            onCheckedChange={(v) => void onSaveSettings({ escalationTelegramEnabled: v })}
          />
        </div>
      </div>

      {draftOnlyWarning && (
        <p className="text-[11px] rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 px-3 py-2">
          {draftOnlyWarning}
        </p>
      )}

      <label className="block text-xs space-y-1">
        <span className="font-semibold">Default Holding Reply (Taglish)</span>
        <textarea
          value={holdingMsg}
          onChange={(e) => setHoldingMsg(e.target.value)}
          rows={2}
          className="w-full px-3 py-2 rounded-xl border border-input bg-background"
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
        <span className="text-muted-foreground">
          Test the handoff (holding reply + a card only you see) on your Test Send PSID above. The test never
          pauses the bot and adds no handover alert.
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void handleTestHandoff()}
          disabled={testing || !testPsid.trim()}
        >
          <Send className="w-3.5 h-3.5 mr-1" />
          {testing ? 'Testing...' : 'Test Escalation Handoff'}
        </Button>
      </div>
    </Card>
  );
}
