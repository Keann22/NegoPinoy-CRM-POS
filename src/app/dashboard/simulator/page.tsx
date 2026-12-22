'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Bot, Lock, RefreshCw, Send, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useChatbotHub } from '@/hooks/useChatbotHub';
import type { ChatbotReply } from '@/types';
import { ChatbotKnowledgePanel } from '@/components/dashboard/chatbot/ChatbotKnowledgePanel';
import { ChatbotPersonaPanel } from '@/components/dashboard/chatbot/ChatbotPersonaPanel';
import { ChatbotSettingsPanel } from '@/components/dashboard/chatbot/ChatbotSettingsPanel';
import { ChatbotShadowQueuePanel } from '@/components/dashboard/chatbot/ChatbotShadowQueuePanel';
import { ChatbotSimulatorPanel } from '@/components/dashboard/chatbot/ChatbotSimulatorPanel';
import { ChatbotReportsPanel } from '@/components/dashboard/chatbot/ChatbotReportsPanel';

type HubTab = 'simulator' | 'shadow' | 'reports' | 'persona' | 'knowledge' | 'settings';

function SimulatorPageInner() {
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get('tab');
  const { toast } = useToast();
  const {
    data,
    verifiedFaqs,
    pendingFaqs,
    loading,
    scanning,
    busyId,
    error,
    reload,
    scanNow,
    reviewReply,
    replyAction,
    saveSettings,
    updateRule,
    saveFaq,
    seedDefaults,
    dismissPending,
    deleteVerified,
  } = useChatbotHub();

  const [tab, setTab] = useState<HubTab>(() =>
    initialTabParam && ['simulator', 'shadow', 'reports', 'persona', 'knowledge', 'settings'].includes(initialTabParam)
      ? (initialTabParam as HubTab)
      : 'simulator'
  );

  useEffect(() => {
    if (initialTabParam && ['simulator', 'shadow', 'reports', 'persona', 'knowledge', 'settings'].includes(initialTabParam)) {
      setTab(initialTabParam as HubTab);
    }
  }, [initialTabParam]);

  const handleScan = async () => {
    try {
      const res = await scanNow();
      if (res.creditError) {
        toast({ variant: 'destructive', title: 'Gemini credits depleted', description: res.creditError });
        return;
      }
      toast({
        title: `Scanned ${res.scannedThreads} transferred chat(s)`,
        description: `Drafts: ${res.draftsCreated} • Skipped Meta-owned: ${res.skippedMetaOwned} • Paired staff replies: ${res.shadowPaired}`,
      });
      setTab('shadow');
    } catch (err) {
      toast({ variant: 'destructive', title: 'Scan failed', description: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleCopy = async (r: ChatbotReply) => {
    const text = r.editedReply || r.draftReply;
    await navigator.clipboard.writeText(text);
    await replyAction('mark_copied', r.id);
    toast({ title: 'Copied reply for Meta Business Suite' });
  };

  const handleCreateOrder = async (replyId: string) => {
    try {
      const res = await replyAction('create_order', replyId);
      if (!res.success) return;
      toast({ title: `Created POS Order ${res.shortId || ''}` });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Order creation failed', description: err instanceof Error ? err.message : String(err) });
    }
  };

  const unreviewedCount = data?.replies.filter((r) => !r.verdict && r.status !== 'dismissed').length ?? 0;

  return (
    <div className="max-w-7xl mx-auto py-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Bot className="w-6 h-6 text-blue-600" />
            AI Chatbot &amp; Persona Studio
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            &ldquo;Wais na Nanay&rdquo; Buying Assistant — activates after Meta AI transfers a chat, with live catalog, photo search &amp; order lookup.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => void handleScan()} disabled={scanning}>
            <Sparkles className={`w-4 h-4 mr-1.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning...' : 'Scan Transferred Chats'}
          </Button>
        </div>
      </div>

      {/* Live Delivery Status Notice */}
      {data && (
        data.settings.autoSendEnabled && data.deliveryStatus?.pancakeConfigured ? (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200">
            <Send className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <b>Live Auto-Send ON (via Pancake):</b> Approved topics reply automatically in Messenger. Draft-only topics, escalations, and sent replies are logged in <b>Reply Log &amp; Accuracy</b> for review.
            </span>
          </div>
        ) : data.settings.autoSendEnabled && !data.deliveryStatus?.pancakeConfigured ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <b>Auto-Send ON (delivery channel not configured):</b> Replies remain as drafts in <b>Reply Log &amp; Accuracy</b> until Pancake or Meta Send is configured under <b>Settings &amp; Auto-Send</b>.
            </span>
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-xl border border-blue-500/25 bg-blue-500/5 px-3.5 py-2.5 text-xs text-blue-900 dark:text-blue-200">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <b>Draft &amp; Copy mode (Auto-Send OFF):</b> No messages are sent automatically to customers — review or copy drafts from <b>Reply Log &amp; Accuracy</b> or Live Chat, or enable Master Auto-Send under <b>Settings &amp; Auto-Send</b>.
            </span>
          </div>
        )
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
        {[
          { key: 'simulator' as const, label: 'Live Simulator' },
          { key: 'shadow' as const, label: `Reply Log & Accuracy (${unreviewedCount})` },
          { key: 'reports' as const, label: 'Bot Reports' },
          { key: 'persona' as const, label: 'Wais na Nanay Persona' },
          { key: 'knowledge' as const, label: `Knowledge & FAQs (${pendingFaqs.length} pending)` },
          { key: 'settings' as const, label: 'Settings & Auto-Send' },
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

      {tab === 'simulator' && <ChatbotSimulatorPanel onSaveFaq={saveFaq} />}

      {tab === 'shadow' && data && (
        <ChatbotShadowQueuePanel
          replies={data.replies}
          accuracyByTopic={data.accuracyByTopic}
          checkerStats7d={data.checkerStats7d}
          busyId={busyId}
          onCopy={handleCopy}
          onCreateOrder={handleCreateOrder}
          onReview={reviewReply}
        />
      )}

      {tab === 'reports' && <ChatbotReportsPanel onSaveFaq={saveFaq} />}

      {tab === 'persona' && data && (
        <ChatbotPersonaPanel
          settings={data.settings}
          busy={busyId === 'settings'}
          onSave={saveSettings}
        />
      )}

      {tab === 'knowledge' && (
        <ChatbotKnowledgePanel
          verified={verifiedFaqs}
          pending={pendingFaqs}
          busyId={busyId}
          onSaveFaq={saveFaq}
          onSeedDefaults={seedDefaults}
          onDismissPending={dismissPending}
          onDeleteVerified={deleteVerified}
        />
      )}

      {tab === 'settings' && data && (
        <ChatbotSettingsPanel
          settings={data.settings}
          rules={data.rules}
          todayAiCallCount={data.todayAiCallCount}
          checkerStats7d={data.checkerStats7d}
          deliveryStatus={data.deliveryStatus}
          busyId={busyId}
          onSaveSettings={saveSettings}
          onUpdateRule={updateRule}
        />
      )}
    </div>
  );
}

export default function SimulatorPage() {
  return (
    <Suspense fallback={<div className="max-w-7xl mx-auto py-4 text-xs text-muted-foreground">Loading...</div>}>
      <SimulatorPageInner />
    </Suspense>
  );
}
