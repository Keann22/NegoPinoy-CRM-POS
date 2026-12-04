'use client';

import { useCallback, useEffect, useState } from 'react';
import type { OrderPriorityIssueContext } from '@/types';

/**
 * Fetches single-order Priority List OS resolution status (To buy, Bought/ETA,
 * Arrived, live shelf stock, borrowed info, and sales decisions/comments).
 * Only fetches when `enabled` is true so normal orders incur zero extra requests.
 */
export function useOrderPriorityStatus(orderId: string, enabled: boolean) {
  const [priorityStatus, setPriorityStatus] = useState<OrderPriorityIssueContext | null>(null);
  const [isLoadingPriority, setIsLoadingPriority] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const refetchPriority = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !orderId) {
      setPriorityStatus(null);
      setIsLoadingPriority(false);
      return;
    }

    let cancelled = false;
    setIsLoadingPriority(true);

    fetch(`/api/priority/order-status?orderId=${encodeURIComponent(orderId)}`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as OrderPriorityIssueContext;
      })
      .then((data) => {
        if (!cancelled) setPriorityStatus(data);
      })
      .catch((err) => {
        console.error('Failed to load order priority status:', err);
        if (!cancelled) setPriorityStatus(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingPriority(false);
      });

    return () => {
      cancelled = true;
    };
  }, [orderId, enabled, reloadTick]);

  return { priorityStatus, isLoadingPriority, refetchPriority };
}
