'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { ChatThreadPancakeBadge, CustomerPancakeContext } from '@/types';

export function useChatPancakeContext(selectedPsid: string | null, threadPsids: string[]) {
  const [badges, setBadges] = useState<Record<string, ChatThreadPancakeBadge>>({});
  const [context, setContext] = useState<CustomerPancakeContext | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const activePsidRef = useRef<string | null>(selectedPsid);
  const abortRef = useRef<AbortController | null>(null);

  const psidsKey = useMemo(() => threadPsids.slice(0, 60).join(','), [threadPsids]);

  useEffect(() => {
    if (!psidsKey) return;
    let cancelled = false;
    fetch(`/api/chat/pancake-context?batchPsids=${encodeURIComponent(psidsKey)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { badges?: Record<string, ChatThreadPancakeBadge> } | null) => {
        if (!cancelled && json?.badges) {
          setBadges((prev) => ({ ...prev, ...json.badges }));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [psidsKey]);

  const loadContext = useCallback(async (psid: string, refresh = false) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoadingContext(true);
    try {
      const res = await fetch(
        `/api/chat/pancake-context?psid=${encodeURIComponent(psid)}&refresh=${refresh ? '1' : '0'}`,
        { signal: ctrl.signal }
      );
      if (!res.ok || activePsidRef.current !== psid) return;
      const json = (await res.json()) as { context?: CustomerPancakeContext };
      if (json.context && activePsidRef.current === psid) {
        setContext(json.context);
        setBadges((prev) => ({
          ...prev,
          [psid]: {
            fromAd: json.context!.fromAd,
            adCampaignName:
              json.context!.latestAd?.campaignName || json.context!.latestAd?.adTitle || null,
            commentCount: json.context!.commentCount,
          },
        }));
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        // keep existing UI state
      }
    } finally {
      if (activePsidRef.current === psid) {
        setLoadingContext(false);
      }
    }
  }, []);

  useEffect(() => {
    activePsidRef.current = selectedPsid;
    abortRef.current?.abort();
    setContext(null);
    if (!selectedPsid) {
      setLoadingContext(false);
      return;
    }
    void loadContext(selectedPsid, false);
  }, [selectedPsid, loadContext]);

  const refreshContext = useCallback(() => {
    if (selectedPsid) return loadContext(selectedPsid, true);
    return Promise.resolve();
  }, [selectedPsid, loadContext]);

  return {
    badges,
    pancakeContext: context,
    loadingPancakeContext: loadingContext,
    refreshPancakeContext: refreshContext,
  };
}
