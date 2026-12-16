'use client';

import React, { useEffect, useState } from 'react';
import { MessageSquareText, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import type { ChatbotSettings } from '@/types';

interface Props {
  settings: ChatbotSettings;
  busyId: string | null;
  onSaveSettings: (patch: Partial<ChatbotSettings>) => Promise<void>;
}

export function CommentAiSettingsCard({ settings, busyId, onSaveSettings }: Props) {
  const { toast } = useToast();
  const [minConf, setMinConf] = useState(Math.round((settings.commentMinConfidence ?? 0.8) * 100));
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    setMinConf(Math.round((settings.commentMinConfidence ?? 0.8) * 100));
  }, [settings.commentMinConfidence]);

  const handleSyncDraftDryRun = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/chat/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync', generateDrafts: true }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        syncResult?: { syncedCount?: number; error?: string };
        processed?: number;
      };
      if (!res.ok || !json.ok || json.syncResult?.error) {
        throw new Error(json.error || json.syncResult?.error || 'Sync failed');
      }
      toast({
        title: `Synced ${json.syncResult?.syncedCount ?? 0} comment thread(s)`,
        description: `Generated ${json.processed ?? 0} AI public+PM draft(s) in Live Chat → Comments.`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Comment sync failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <div>
          <div className="font-bold text-sm flex items-center gap-1.5">
            <MessageSquareText className="w-4 h-4 text-blue-600" />
            Facebook Post Comment AI (Public Reply + Private PM)
          </div>
          <div className="text-xs text-muted-foreground">
            Drafts both a public comment reply and a Messenger PM (when customer asks price or says &ldquo;mine&rdquo;). Auto-send only runs when <b>Master Auto-Send</b> is ON.
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={() => void handleSyncDraftDryRun()} disabled={syncing}>
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${syncing ? 'animate-spin' : ''}`} />
          Sync &amp; Draft Comments
        </Button>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Comment AI Drafting</div>
            <div className="text-[11px] text-muted-foreground">Generate Public + PM drafts for new comments</div>
          </div>
          <Switch
            checked={settings.commentAiEnabled}
            disabled={busyId === 'settings'}
            onCheckedChange={(v) => void onSaveSettings({ commentAiEnabled: v })}
          />
        </div>

        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Auto-Reply Publicly</div>
            <div className="text-[11px] text-muted-foreground">Requires Master Auto-Send ON</div>
          </div>
          <Switch
            checked={settings.commentAutoReplyPublic}
            disabled={busyId === 'settings'}
            onCheckedChange={(v) => void onSaveSettings({ commentAutoReplyPublic: v })}
          />
        </div>

        <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Auto-Send Private PM</div>
            <div className="text-[11px] text-muted-foreground">Requires Master Auto-Send ON</div>
          </div>
          <Switch
            checked={settings.commentAutoSendPm}
            disabled={busyId === 'settings'}
            onCheckedChange={(v) => void onSaveSettings({ commentAutoSendPm: v })}
          />
        </div>
      </div>

      <div className="flex items-center gap-3 text-xs">
        <label className="flex items-center gap-2">
          <span className="font-semibold">Min Comment AI Confidence (%):</span>
          <input
            type="number"
            min={50}
            max={99}
            value={minConf}
            onChange={(e) => setMinConf(Number(e.target.value) || 80)}
            className="w-20 px-2.5 py-1 rounded-lg border border-input bg-background"
          />
        </label>
        <Button
          size="sm"
          variant="secondary"
          disabled={busyId === 'settings'}
          onClick={() => void onSaveSettings({ commentMinConfidence: Math.max(0.5, Math.min(0.99, minConf / 100)) })}
        >
          Save Confidence
        </Button>
      </div>
    </Card>
  );
}
