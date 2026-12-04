'use client';

import { useCallback, useEffect, useState } from 'react';
import type { OrderPriorityIssueContext } from '@/types';

interface LoadedStatus {
  key: string;
  data: OrderPriorityIssueContext | null;
}

/**
 * Fetches single-order Priority List OS resolution status (To buy, Bought/ETA,
 * Arrived, live shelf stock, borrowed info, and sales decisions/comments).
 * Only fetches when `enabled` is true so normal orders incur zero extra requests.
 */
export function useOrderPriorityStatus(orderId: string, enabled: boolean) {
  const [loaded, setLoaded] = useState<LoadedStatus | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const refetchPriority = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  const active = enabled && Boolean(orderId);
  const requestKey = `${orderId}:${reloadTick}`;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;

    fetch(`/api/priority/order-status?orderId=${encodeURIComponent(orderId)}`, { cache: 'no-store' })
      .then(async (res) => (res.ok ? ((await res.json()) as OrderPriorityIssueContext) : null))
      .catch((err) => {
        console.error('Failed to load order priority status:', err);
        return null;
      })
      .then((data) => {
        if (!cancelled) setLoaded({ key: requestKey, data });
      });

    return () => {
      cancelled = true;
    };
  }, [active, orderId, requestKey]);

  // Keep the last result on screen while a refetch is in flight (no flicker after Decide).
  const sameOrder = Boolean(loaded?.key.startsWith(`${orderId}:`));
  const priorityStatus = active && sameOrder ? loaded?.data ?? null : null;
  const isLoadingPriority = active && loaded?.key !== requestKey;

  return { priorityStatus, isLoadingPriority, refetchPriority };
}
