'use client';

import { useState, useEffect, useCallback } from 'react';
import type { IrregularCountMonitorReport } from '@/types/inventory-guardian.types';
import { useToast } from '@/hooks/use-toast';

/** A monitor flag to mark Reviewed / sent to Recount. */
export interface IrregularFlagRef {
  id: string;
  flaggedAt: string;
  productId?: string | null;
}

// Jas sees this on her Recount pop-up and page. Blind count: never the earlier
// counts, the shelf number, or who counted (she would copy the number).
const RECOUNT_MESSAGE = 'Please recount this item on the 3C shelf.';

export function useIrregularCountMonitor(days = 14, enabled = true) {
  const [report, setReport] = useState<IrregularCountMonitorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const { toast } = useToast();

  const fetchReport = useCallback(async () => {
    if (!enabled) return;
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/inventory/irregular-counts?days=${days}`);
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `Failed to load irregular count monitor (${res.status})`);
      }
      const data: IrregularCountMonitorReport = await res.json();
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [days, enabled]);

  useEffect(() => {
    if (enabled) {
      fetchReport();
    }
  }, [enabled, fetchReport]);

  const setBusy = (id: string, on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const saveReview = async (flags: IrregularFlagRef[], outcome: 'reviewed' | 'recount') => {
    const res = await fetch('/api/inventory/irregular-counts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flags, outcome }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error || 'Failed to save review');
  };

  const markReviewed = useCallback(
    async (flag: IrregularFlagRef) => {
      setBusy(flag.id, true);
      try {
        await saveReview([flag], 'reviewed');
        await fetchReport();
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Could not mark reviewed',
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setBusy(flag.id, false);
      }
    },
    [fetchReport, toast]
  );

  /** Queues a blind recount for Jas; with a flag, also marks it handled ("Sent to Recount"). */
  const requestRecount = useCallback(
    async (productId: string, productName: string, flag?: IrregularFlagRef) => {
      if (!productId) return;
      const busyKey = flag?.id || productId;
      setBusy(busyKey, true);
      try {
        const res = await fetch('/api/inventory/recount-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'create', productId, message: RECOUNT_MESSAGE }),
        });
        const data = await res.json();
        if (!res.ok || data.error) {
          throw new Error(data.error || 'Failed to queue recount');
        }
        if (flag) await saveReview([flag], 'recount');
        toast({
          title: data.alreadyOpen ? 'Already in Recount' : 'Sent to Recount',
          description: data.alreadyOpen
            ? `${productName} already has an open recount request.`
            : `${productName} queued for Jas to recount on 3C.`,
        });
        await fetchReport();
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Recount request failed',
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setBusy(busyKey, false);
      }
    },
    [fetchReport, toast]
  );

  return {
    report,
    loading,
    error,
    refresh: fetchReport,
    busyIds,
    markReviewed,
    requestRecount,
  };
}
