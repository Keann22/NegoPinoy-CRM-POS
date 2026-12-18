'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  ChatbotIssueReport,
  ChatbotReportsSummary,
  ChatbotReportStatus,
} from '@/types/chatbot-reports.types';

export function useChatbotReports(statusFilter: string, categoryFilter: string) {
  const [reports, setReports] = useState<ChatbotIssueReport[]>([]);
  const [summary, setSummary] = useState<ChatbotReportsSummary>({
    openCount: 0,
    fixed7dCount: 0,
    topCategories: [],
  });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        status: statusFilter || 'open',
        category: categoryFilter || 'all',
      });
      const res = await fetch(`/api/chatbot/reports?${qs.toString()}`, { cache: 'no-store' });
      const json = (await res.json()) as {
        reports?: ChatbotIssueReport[];
        summary?: ChatbotReportsSummary;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'Failed to load chatbot reports');
      setReports(json.reports || []);
      if (json.summary) setSummary(json.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const updateReport = useCallback(
    async (id: string, status: ChatbotReportStatus, resolutionNote?: string | null) => {
      setBusyId(id);
      try {
        const res = await fetch('/api/chatbot/reports', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, status, resolutionNote }),
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(json.error || 'Could not update report');
        await reload();
      } finally {
        setBusyId(null);
      }
    },
    [reload]
  );

  return {
    reports,
    summary,
    loading,
    busyId,
    error,
    reload,
    updateReport,
  };
}
