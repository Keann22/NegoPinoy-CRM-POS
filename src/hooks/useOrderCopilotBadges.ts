'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useUserProfile } from '@/hooks/useUserProfile';
import { startVisibilityResume } from '@/lib/visibility-poll';
import type { OrderCopilotBadge } from '@/lib/services/messenger-ai/messenger-order-badges';

export function useOrderCopilotBadges() {
  const { userProfile } = useUserProfile();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const canSee = roles.some((r) => r === 'sales' || r === 'owner' || r === 'admin');

  const [badgesByOrderId, setBadgesByOrderId] = useState<Record<string, OrderCopilotBadge[]>>({});
  const [allPendingOrderIds, setAllPendingOrderIds] = useState<string[]>([]);

  const refresh = useCallback(async () => {
    if (!canSee) return;
    try {
      const res = await fetch('/api/messenger-ai/for-orders', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        badgesByOrderId?: Record<string, OrderCopilotBadge[]>;
        allPendingOrderIds?: string[];
      };
      setBadgesByOrderId(data.badgesByOrderId ?? {});
      setAllPendingOrderIds(data.allPendingOrderIds ?? []);
    } catch {
      // Quietly ignore transient network errors on badge polling.
    }
  }, [canSee]);

  useEffect(() => {
    if (!canSee) return;
    const onChanged = () => {
      void refresh();
    };
    const stopResume = startVisibilityResume(refresh, { immediate: true, minResumeGapMs: 30_000 });
    window.addEventListener('messenger-ai-updated', onChanged);
    return () => {
      stopResume();
      window.removeEventListener('messenger-ai-updated', onChanged);
    };
  }, [canSee, refresh]);

  const pendingOrderIdSet = useMemo(() => new Set(allPendingOrderIds), [allPendingOrderIds]);

  return {
    canSeeCopilot: canSee,
    badgesByOrderId,
    pendingOrderIdSet,
    pendingCount: allPendingOrderIds.length,
    refreshBadges: refresh,
  };
}
