'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MyChatbotReport, RecentBotChatCandidate } from '@/types/chatbot-reports.types';

/** Recent bot-touched chats for the Report Bot dialog (the reporter's own customers first). */
export function useRecentBotChats(enabled: boolean, search: string) {
  const [chats, setChats] = useState<RecentBotChatCandidate[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ mode: 'recent_chats' });
        if (search.trim().length >= 2) qs.set('q', search.trim());
        const res = await fetch(`/api/chatbot/reports?${qs.toString()}`, { cache: 'no-store' });
        const json = (await res.json()) as { chats?: RecentBotChatCandidate[] };
        if (!cancelled && res.ok) setChats(json.chats || []);
      } catch {
        // The chat is optional: reporting still works without the list.
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, search ? 300 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, search]);

  return { chats, loading };
}

/** The signed-in staff member's own recent reports and what the owners did with them. */
export function useMyBotReports(enabled: boolean) {
  const [reports, setReports] = useState<MyChatbotReport[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch('/api/chatbot/reports?mode=mine', { cache: 'no-store' })
      .then(async (res) => {
        const json = (await res.json()) as { reports?: MyChatbotReport[] };
        if (!cancelled && res.ok) setReports(json.reports || []);
      })
      .catch(() => {
        // Non-blocking.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { reports, reload };
}
