'use client';

import { useCallback, useEffect, useState } from 'react';
import type { BuyerNeedsMemory, ChatbotReply } from '@/types';

interface ChatDraftSessionInfo {
  botPaused: boolean;
  pausedUntil: string | null;
  pausedReason?: string | null;
  buyerNeeds: BuyerNeedsMemory;
  metaThreadState: string;
}

export function useChatDraft(psid: string | null) {
  const [draft, setDraft] = useState<ChatbotReply | null>(null);
  const [sessionInfo, setSessionInfo] = useState<ChatDraftSessionInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);

  const fetchDraft = useCallback(async (targetPsid: string | null) => {
    if (!targetPsid) {
      setDraft(null);
      setSessionInfo(null);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/chatbot/replies?psid=${encodeURIComponent(targetPsid)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        reply: ChatbotReply | null;
        session: ChatDraftSessionInfo | null;
      };
      setDraft(json.reply ?? null);
      setSessionInfo(json.session ?? null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchDraft(psid);
  }, [psid, fetchDraft]);

  const generateDraft = useCallback(async () => {
    if (!psid) return;
    setGenerating(true);
    try {
      const res = await fetch('/api/chatbot/replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate_for_psid', psid }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not generate draft');
      setDraft(json.reply ?? null);
      setSessionInfo(json.session ?? null);
    } finally {
      setGenerating(false);
    }
  }, [psid]);

  const markCopied = useCallback(async () => {
    if (!draft) return;
    await fetch('/api/chatbot/replies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_copied', replyId: draft.id }),
    });
    setDraft((prev) => (prev ? { ...prev, status: 'copied' } : null));
  }, [draft]);

  const dismissDraft = useCallback(async () => {
    if (!draft) return;
    await fetch('/api/chatbot/replies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'dismiss', replyId: draft.id }),
    });
    setDraft(null);
  }, [draft]);

  const togglePause = useCallback(
    async (paused: boolean) => {
      if (!psid) return;
      await fetch('/api/chatbot/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ psid, botPaused: paused }),
      });
      setSessionInfo((prev) =>
        prev ? { ...prev, botPaused: paused, pausedUntil: null, pausedReason: paused ? 'Manually paused' : null } : prev
      );
    },
    [psid]
  );

  return {
    draft,
    sessionInfo,
    loading,
    generating,
    refreshDraft: () => fetchDraft(psid),
    generateDraft,
    markCopied,
    dismissDraft,
    togglePause,
  };
}
