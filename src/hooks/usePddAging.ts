'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AgingRadarResponse, AgingRadarTab } from '@/types';

const EMPTY_COUNTS: Record<AgingRadarTab, number> = {
  all_open: 0,
  overdue_eta: 0,
  no_tracking_3d: 0,
  partial_split_waiting: 0,
  in_ph_bag_pending: 0,
  on_track: 0,
  box_missing: 0,
};

export function usePddAging() {
  const [data, setData] = useState<AgingRadarResponse>({ counts: EMPTY_COUNTS, rows: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/pdd/aging', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load aging radar');
      setData(json);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load aging radar');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const linkTracking = useCallback(
    async (input: {
      poIds: string[];
      phTrackingNo?: string | null;
      chinaTrackingNo?: string | null;
      platformOrderNo?: string | null;
      courier?: string | null;
    }) => {
      setSaving(true);
      try {
        const res = await fetch('/api/inventory/pdd/aging', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to link tracking');
        await refresh();
        return json;
      } finally {
        setSaving(false);
      }
    },
    [refresh]
  );

  return { data, loading, saving, error, refresh, linkTracking };
}
