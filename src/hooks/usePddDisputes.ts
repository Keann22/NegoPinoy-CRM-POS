'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PddClaimStatus, PddDisputeClaim, PddDisputeKpis, PddFaultParty } from '@/types';

export function usePddDisputes() {
  const [claims, setClaims] = useState<PddDisputeClaim[]>([]);
  const [kpis, setKpis] = useState<PddDisputeKpis>({
    openCount: 0,
    phpAtRisk: 0,
    urgentUnder48hCount: 0,
    phpRecovered: 0,
  });
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/pdd/disputes', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load PDD disputes');
      setClaims(data.claims || []);
      if (data.kpis) setKpis(data.kpis);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load PDD disputes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const updateClaim = useCallback(
    async (
      id: string,
      patch: {
        status?: PddClaimStatus;
        faultParty?: PddFaultParty;
        refundedAmountPhp?: number;
        disputeNotes?: string;
      }
    ) => {
      setSavingId(id);
      try {
        const res = await fetch('/api/inventory/pdd/disputes', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, ...patch }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to update claim');
        setClaims(data.claims || []);
        if (data.kpis) setKpis(data.kpis);
      } finally {
        setSavingId(null);
      }
    },
    []
  );

  return { claims, kpis, loading, savingId, error, refresh, updateClaim };
}
