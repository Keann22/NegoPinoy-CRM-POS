'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { formatDateParam } from '@/lib/services/report-orders-service';
import type { SalesPerformanceReportData } from '@/types';

export function useSalesPerformance(date: DateRange | undefined, enabled: boolean = true) {
  const fromStr = date?.from ? formatDateParam(date.from) : null;
  const toStr = date?.from ? formatDateParam(date.to || date.from) : null;
  const rangeKey = enabled && fromStr && toStr ? `${fromStr}:${toStr}` : null;

  const [reloadTick, setReloadTick] = useState(0);
  const [state, setState] = useState<{
    loadedToken: string | null;
    data: SalesPerformanceReportData | null;
    error: string | null;
  }>({ loadedToken: null, data: null, error: null });

  const requestToken = rangeKey ? `${rangeKey}:${reloadTick}` : null;

  useEffect(() => {
    if (!requestToken || !fromStr || !toStr) return;
    let cancelled = false;
    const params = new URLSearchParams({ from: fromStr, to: toStr });
    fetch(`/api/reports/sales-performance?${params.toString()}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = (await res.json()) as SalesPerformanceReportData & { error?: string };
        if (!res.ok) throw new Error(json.error || 'Failed to load Sales Scorecard');
        return json;
      })
      .then((json) => {
        if (!cancelled) {
          setState({ loadedToken: requestToken, data: json, error: null });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setState((prev) => ({
            loadedToken: requestToken,
            data: prev.data,
            error: err instanceof Error ? err.message : 'Failed to load Sales Scorecard',
          }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [requestToken, fromStr, toStr]);

  const reload = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  const isLoading = Boolean(requestToken && state.loadedToken !== requestToken);

  return { data: state.data, isLoading, error: state.error, reload };
}
