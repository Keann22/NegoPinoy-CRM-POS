'use client';

import { useCallback, useEffect, useState } from 'react';
import { createOrderFromDraft } from '@/lib/chatbot/create-order-from-draft';
import type {
  ChatbotDashboardData,
  ChatbotSettings,
  ChatbotTopic,
  ChatbotVerdict,
  GoldKnowledgeItem,
  PendingFaqItem,
} from '@/types';

export function useChatbotHub() {
  const [data, setData] = useState<ChatbotDashboardData | null>(null);
  const [verifiedFaqs, setVerifiedFaqs] = useState<GoldKnowledgeItem[]>([]);
  const [pendingFaqs, setPendingFaqs] = useState<PendingFaqItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dashRes, kbRes] = await Promise.all([
        fetch('/api/chatbot/replies?view=dashboard', { cache: 'no-store' }),
        fetch('/api/chatbot/knowledge', { cache: 'no-store' }),
      ]);
      const dashJson = await dashRes.json();
      if (!dashRes.ok) throw new Error(dashJson.error || 'Failed to load chatbot dashboard.');
      setData(dashJson as ChatbotDashboardData);

      if (kbRes.ok) {
        const kbJson = (await kbRes.json()) as { verified?: GoldKnowledgeItem[]; pending?: PendingFaqItem[] };
        setVerifiedFaqs(kbJson.verified || []);
        setPendingFaqs(kbJson.pending || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the dashboard from the API on mount
    void reload();
  }, [reload]);

  const scanNow = useCallback(async () => {
    setScanning(true);
    try {
      const res = await fetch('/api/chatbot/replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scan', maxThreads: 8, lookbackHours: 48 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Scan failed');
      await reload();
      return json as {
        scannedThreads: number;
        draftsCreated: number;
        skippedMetaOwned: number;
        skippedHumanOwned: number;
        shadowPaired: number;
        creditError?: string;
      };
    } finally {
      setScanning(false);
    }
  }, [reload]);

  const reviewReply = useCallback(
    async (input: {
      replyId: string;
      verdict: ChatbotVerdict;
      editedReply?: string | null;
      reviewNote?: string | null;
      saveAsFaq?: boolean;
      saveAsExample?: boolean;
    }) => {
      setBusyId(input.replyId);
      try {
        const res = await fetch(`/api/chatbot/replies/${input.replyId}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Review failed');
        await reload();
      } finally {
        setBusyId(null);
      }
    },
    [reload]
  );

  const replyAction = useCallback(
    async (action: 'mark_copied' | 'dismiss' | 'create_order', replyId: string) => {
      setBusyId(replyId);
      try {
        if (action === 'create_order') {
          const created = await createOrderFromDraft(replyId);
          if (created) await reload();
          return created ?? { success: false };
        }
        const res = await fetch('/api/chatbot/replies', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, replyId }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Action failed');
        await reload();
        return json as { success: boolean; orderId?: string; shortId?: string };
      } finally {
        setBusyId(null);
      }
    },
    [reload]
  );

  const saveSettings = useCallback(
    async (settingsPatch: Partial<ChatbotSettings>) => {
      setBusyId('settings');
      try {
        const res = await fetch('/api/chatbot/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ settingsPatch }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not save settings');
        await reload();
      } finally {
        setBusyId(null);
      }
    },
    [reload]
  );

  const updateRule = useCallback(
    async (
      topic: ChatbotTopic,
      patch: { enabled?: boolean; mode?: 'draft_only' | 'auto_send'; minConfidence?: number }
    ) => {
      setBusyId(topic);
      try {
        const res = await fetch('/api/chatbot/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rulePatch: { topic, ...patch } }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not update rule');
        await reload();
      } finally {
        setBusyId(null);
      }
    },
    [reload]
  );

  const saveFaq = useCallback(
    async (input: { id?: string | null; pendingId?: string | null; question: string; answer: string }) => {
      setBusyId(input.pendingId || input.id || 'faq');
      try {
        const res = await fetch('/api/chatbot/knowledge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'save', ...input }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not save FAQ');
        await reload();
      } finally {
        setBusyId(null);
      }
    },
    [reload]
  );

  const seedDefaults = useCallback(async () => {
    setBusyId('seed_faqs');
    try {
      const res = await fetch('/api/chatbot/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'seed_defaults' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Seeding failed');
      await reload();
      return json as { inserted: number; updatedEmbeddings: number };
    } finally {
      setBusyId(null);
    }
  }, [reload]);

  const dismissPending = useCallback(
    async (pendingId: string) => {
      setBusyId(pendingId);
      try {
        const res = await fetch('/api/chatbot/knowledge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'dismiss_pending', pendingId }),
        });
        if (!res.ok) throw new Error('Dismiss failed');
        await reload();
      } finally {
        setBusyId(null);
      }
    },
    [reload]
  );

  const deleteVerified = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        const res = await fetch(`/api/chatbot/knowledge?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Delete failed');
        await reload();
      } finally {
        setBusyId(null);
      }
    },
    [reload]
  );

  return {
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
  };
}
