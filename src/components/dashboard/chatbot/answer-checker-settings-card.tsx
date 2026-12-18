'use client';

import React, { useEffect, useState } from 'react';
import { Save, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { useUserProfile } from '@/hooks/useUserProfile';
import type { AnswerCheckerMode, ChatbotCheckerStats7d, ChatbotSettings } from '@/types';

interface Props {
  settings: ChatbotSettings;
  checkerStats7d?: ChatbotCheckerStats7d;
  busyId: string | null;
  onSaveSettings: (patch: Partial<ChatbotSettings>) => Promise<void>;
}

const MODES: Array<{ value: AnswerCheckerMode; label: string; desc: string }> = [
  { value: 'off', label: 'Off', desc: 'Skip all answer checks' },
  { value: 'shadow', label: 'Shadow (label only)', desc: 'Labels drafts only, blocks nothing' },
  { value: 'enforce', label: 'On (block wrong answers)', desc: 'Holds flagged replies before sending' },
];

export function AnswerCheckerSettingsCard({ settings, checkerStats7d, busyId, onSaveSettings }: Props) {
  const { toast } = useToast();
  const { userProfile } = useUserProfile();
  const isOwnerOrAdmin =
    Boolean(userProfile?.roles?.includes('Owner') || userProfile?.roles?.includes('Admin'));
  const [dailyCapText, setDailyCapText] = useState(String(settings.answerCheckerDailyCap));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs daily cap when settings reload
    setDailyCapText(String(settings.answerCheckerDailyCap));
  }, [settings.answerCheckerDailyCap]);

  if (!isOwnerOrAdmin) return null;

  const handleModeChange = async (next: AnswerCheckerMode) => {
    if (next === settings.answerCheckerMode) return;
    if (next === 'enforce') {
      const ok = window.confirm(
        'Switch Answer Checker to On (enforce)? Flagged replies will be held and sent to Sales as a soft handoff instead of going to the customer.'
      );
      if (!ok) return;
    }
    try {
      await onSaveSettings({ answerCheckerMode: next });
      toast({ title: `Answer Checker set to ${next}` });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Save failed',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleSaveCap = async () => {
    const parsed = Number(dailyCapText);
    const clamped = Math.max(10, Math.min(2000, Math.round(Number.isFinite(parsed) && parsed > 0 ? parsed : 300)));
    setDailyCapText(String(clamped));
    try {
      await onSaveSettings({ answerCheckerDailyCap: clamped });
      toast({ title: 'Answer Checker daily cap saved' });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Save failed',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <div>
          <div className="font-bold text-sm flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Answer Checker (Second Check Before Sending)</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Checks prices, policy numbers, stock, and promises with free rules + one short Flash call.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs flex items-center gap-1.5">
            <span className="text-muted-foreground">Daily AI Cap</span>
            <input
              type="number"
              min={10}
              max={2000}
              value={dailyCapText}
              onChange={(e) => setDailyCapText(e.target.value)}
              className="w-20 px-2 py-1 rounded-lg border border-input bg-background text-xs"
            />
          </label>
          <Button size="sm" variant="outline" onClick={() => void handleSaveCap()} disabled={busyId === 'settings'}>
            <Save className="w-3.5 h-3.5 mr-1" /> Save
          </Button>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {MODES.map((m) => {
          const active = settings.answerCheckerMode === m.value;
          return (
            <button
              key={m.value}
              type="button"
              disabled={busyId === 'settings'}
              onClick={() => void handleModeChange(m.value)}
              className={`text-left p-3 rounded-xl border transition-colors ${
                active
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border bg-background hover:bg-muted/50 text-muted-foreground'
              }`}
            >
              <div className="text-xs font-bold text-foreground">{m.label}</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">{m.desc}</div>
            </button>
          );
        })}
      </div>

      <p className="text-[11px] text-muted-foreground">
        On: a reply the checker flags is not sent; the customer gets the holding reply and the agent gets the draft
        with the reason.
      </p>

      {checkerStats7d && (
        <div className="rounded-xl bg-muted/40 border border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
          <b>Last 7 days:</b> {checkerStats7d.checkedCount} checked · {checkerStats7d.heldCount} held ·{' '}
          {checkerStats7d.fixCount} fix · {checkerStats7d.aiCallsCount} AI calls ·{' '}
          {checkerStats7d.tokensIn.toLocaleString('en-PH')} in / {checkerStats7d.tokensOut.toLocaleString('en-PH')} out
          tokens · est. ₱{checkerStats7d.estimatedCostPhp.toFixed(2)}
          {typeof checkerStats7d.todayAiCallsCount === 'number' && (
            <> · Today: {checkerStats7d.todayAiCallsCount} / {settings.answerCheckerDailyCap} AI calls</>
          )}
        </div>
      )}
    </Card>
  );
}
