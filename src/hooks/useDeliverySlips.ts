import { useCallback, useEffect, useState } from 'react';
import type { DeliverySlipDaysOption, DeliverySlipItem } from '@/types';

export function useDeliverySlips(refreshKey = 0) {
  const [days, setDays] = useState<DeliverySlipDaysOption>('7');
  const [slips, setSlips] = useState<DeliverySlipItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/receive/delivery-slips?days=${encodeURIComponent(days)}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load delivery slips');
      setSlips(data.slips || []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load delivery slips');
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  return { days, setDays, slips, loading, error, reload: load };
}
