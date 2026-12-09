'use client';

import { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import type {
  CopilotActionPayload,
  HandledReason,
  MessengerAiAction,
  MessengerAiActionType,
  MessengerAiDashboardData,
  MessengerAiErrorCategory,
  MessengerAiVerdict,
} from '@/types';

const POPUP_REFRESH_MS = 90_000;
const QUEUE_REFRESH_MS = 60_000;
const MESSENGER_AI_UPDATED_EVENT = 'messenger-ai-updated';

type UpdateSource = 'popup' | 'queue' | 'dashboard';

/** Tell the other Messenger AI lists in this tab to refresh (the sender already did). */
function broadcastUpdate(source: UpdateSource | null = null) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MESSENGER_AI_UPDATED_EVENT, { detail: { source } }));
  }
}

/** Refresh every Messenger AI list in this tab (e.g. after a card was claimed or hidden). */
export function notifyMessengerAiChanged() {
  broadcastUpdate(null);
}

function onUpdateFromOthers(self: UpdateSource, handler: () => void) {
  const listener = (e: Event) => {
    const source = (e as CustomEvent<{ source?: UpdateSource | null }>).detail?.source;
    if (source !== self) handler();
  };
  window.addEventListener(MESSENGER_AI_UPDATED_EVENT, listener);
  return () => window.removeEventListener(MESSENGER_AI_UPDATED_EVENT, listener);
}

export interface ReviewActionInput {
  actionId: string;
  verdict: MessengerAiVerdict;
  finalPayload?: CopilotActionPayload;
  errorCategory?: MessengerAiErrorCategory | null;
  staffNote?: string | null;
  /** Set for "Already handled": the card closes with no lesson and verdict is ignored. */
  handledReason?: HandledReason;
  /** "Done — AI is right": graded correct, nothing applied in the CRM. */
  checkOnly?: boolean;
  /** Saved through the real CRM form. */
  appliedVia?: 'form';
  formResult?: { paymentIds?: string[]; transferId?: string | null; orderId?: string | null; summary?: string | null };
}

async function postReview(input: ReviewActionInput) {
  const res = await fetch('/api/messenger-ai/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    appliedSummary?: string | null;
    draftReply?: string | null;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Failed to save review');
  return data;
}

/** enabled=false (e.g. Inventory-only staff) never polls the pop-up endpoint. */
export function useMessengerAiPopup(enabled = true) {
  const [actions, setActions] = useState<MessengerAiAction[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await fetch('/api/messenger-ai?view=popup', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { actions?: MessengerAiAction[] };
      setActions(data.actions || []);
    } catch {
      // Background poll; keep UI calm on transient errors.
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the pop-up list from the API on mount
    void reload();
    const timer = setInterval(() => void reload(), POPUP_REFRESH_MS);
    const stop = onUpdateFromOthers('popup', () => void reload());
    const onVis = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [reload, enabled]);

  const reviewAction = useCallback(async (input: ReviewActionInput) => {
    setBusyId(input.actionId);
    try {
      const data = await postReview(input);
      // Keep the card busy until the list no longer has it, so it can't be tapped twice.
      await reload();
      broadcastUpdate('popup');
      return data;
    } finally {
      setBusyId(null);
    }
  }, [reload]);

  return { actions: enabled ? actions : [], busyId, reviewAction, reload };
}

/*
 * One shared AI Checks queue per browser tab. The sidebar badge, the Dashboard tab
 * count and the AI Checks list all read it, so the page polls the server once a
 * minute instead of once per component (each poll re-checks up to 50 cards).
 */
interface QueueSnapshot {
  actions: MessengerAiAction[];
  loaded: boolean;
}

const EMPTY_QUEUE: QueueSnapshot = { actions: [], loaded: false };
let queueSnapshot: QueueSnapshot = EMPTY_QUEUE;
const queueListeners = new Set<() => void>();
let queueInflight: Promise<void> | null = null;
let queueRefetchAfterInflight = false;
let queueStopPolling: (() => void) | null = null;

function setQueueSnapshot(next: QueueSnapshot) {
  queueSnapshot = next;
  queueListeners.forEach((l) => l());
}

function fetchQueue(): Promise<void> {
  if (queueInflight) {
    // A review or scan finished while a poll was running: fetch again after it.
    queueRefetchAfterInflight = true;
    return queueInflight;
  }
  queueInflight = (async () => {
    try {
      const res = await fetch('/api/messenger-ai?view=queue', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { actions?: MessengerAiAction[] };
        if (queueListeners.size > 0) setQueueSnapshot({ actions: data.actions || [], loaded: true });
      } else if (!queueSnapshot.loaded) {
        setQueueSnapshot({ ...queueSnapshot, loaded: true });
      }
    } catch {
      if (!queueSnapshot.loaded) setQueueSnapshot({ ...queueSnapshot, loaded: true });
    } finally {
      queueInflight = null;
    }
    if (queueRefetchAfterInflight) {
      queueRefetchAfterInflight = false;
      await fetchQueue();
    }
  })();
  return queueInflight;
}

function subscribeQueue(listener: () => void) {
  queueListeners.add(listener);
  if (queueListeners.size === 1) {
    void fetchQueue();
    const timer = setInterval(() => void fetchQueue(), QUEUE_REFRESH_MS);
    const stop = onUpdateFromOthers('queue', () => void fetchQueue());
    const onVis = () => {
      if (document.visibilityState === 'visible') void fetchQueue();
    };
    document.addEventListener('visibilitychange', onVis);
    queueStopPolling = () => {
      clearInterval(timer);
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }
  return () => {
    queueListeners.delete(listener);
    if (queueListeners.size === 0) {
      queueStopPolling?.();
      queueStopPolling = null;
      // Forget the list, so another account signing in on this tab never sees it.
      queueSnapshot = EMPTY_QUEUE;
    }
  };
}

const noopSubscribe = () => () => {};
const getQueueSnapshot = () => queueSnapshot;
const getEmptyQueue = () => EMPTY_QUEUE;

export function useMessengerAiQueue(enabled = true) {
  const snapshot = useSyncExternalStore(
    enabled ? subscribeQueue : noopSubscribe,
    enabled ? getQueueSnapshot : getEmptyQueue,
    getEmptyQueue
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = useCallback(() => fetchQueue(), []);

  const reviewAction = useCallback(async (input: ReviewActionInput) => {
    setBusyId(input.actionId);
    try {
      const data = await postReview(input);
      // Keep the card busy until the list no longer has it, so it can't be tapped twice.
      await fetchQueue();
      broadcastUpdate('queue');
      return data;
    } finally {
      setBusyId(null);
    }
  }, []);

  return {
    actions: snapshot.actions,
    loading: enabled && !snapshot.loaded,
    busyId,
    reviewAction,
    reload,
  };
}

export function useMessengerAiDashboard() {
  const [data, setData] = useState<MessengerAiDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/messenger-ai?view=dashboard', { cache: 'no-store' });
      const json = (await res.json()) as MessengerAiDashboardData & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to load Copilot dashboard');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the dashboard from the API on mount
    void reload();
    const stop = onUpdateFromOthers('dashboard', () => void reload());
    const onVis = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [reload]);

  const scanNow = useCallback(
    async (opts?: { maxBursts?: number; quietSeconds?: number; lookbackHours?: number }) => {
      setScanning(true);
      setError(null);
      try {
        const res = await fetch('/api/messenger-ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // No lookbackHours by default: the server scans the last 2 hours (owner, 2026-11-28).
          body: JSON.stringify(opts || { maxBursts: 6, quietSeconds: 0 }),
        });
        const json = (await res.json()) as {
          scannedBursts: number;
          trivialSkipped: number;
          actionsCreated: number;
          noActionCount: number;
          creditError?: string;
          error?: string;
        };
        if (!res.ok) throw new Error(json.error || 'Scan failed');
        await reload();
        broadcastUpdate('dashboard');
        return json;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Scan failed';
        setError(msg);
        throw err;
      } finally {
        setScanning(false);
      }
    },
    [reload]
  );

  const reviewAction = useCallback(async (input: ReviewActionInput) => {
    setBusyId(input.actionId);
    try {
      const res = await postReview(input);
      await reload();
      broadcastUpdate('dashboard');
      return res;
    } finally {
      setBusyId(null);
    }
  }, [reload]);

  const patchRules = useCallback(
    async (payload: Record<string, unknown>) => {
      const res = await fetch('/api/messenger-ai/rules', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Update failed');
      await reload();
      // A rule change (e.g. Sales Pop-up ON) changes what the pop-up and AI Checks show.
      broadcastUpdate('dashboard');
    },
    [reload]
  );

  const dismissStale = useCallback(
    async (olderThanHours: number = 24) => {
      const res = await fetch('/api/messenger-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss_stale', olderThanHours }),
      });
      const json = (await res.json()) as { dismissedCount?: number; error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to clear stale checks');
      await reload();
      broadcastUpdate('dashboard');
      return json.dismissedCount ?? 0;
    },
    [reload]
  );

  const gradeFromSales = useCallback(async () => {
    const res = await fetch('/api/messenger-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'grade_from_sales' }),
    });
    const json = (await res.json()) as {
      checked?: number;
      matchedCorrect?: number;
      matchedEdited?: number;
      skipped?: number;
      error?: string;
    };
    if (!res.ok) throw new Error(json.error || 'Failed to grade from Sales activity');
    await reload();
    broadcastUpdate('dashboard');
    return {
      checked: json.checked ?? 0,
      matchedCorrect: json.matchedCorrect ?? 0,
      matchedEdited: json.matchedEdited ?? 0,
      skipped: json.skipped ?? 0,
    };
  }, [reload]);

  return {
    data,
    loading,
    scanning,
    busyId,
    error,
    reload,
    scanNow,
    dismissStale,
    gradeFromSales,
    reviewAction,
    updateRule: (actionType: MessengerAiActionType, patch: Record<string, unknown>) =>
      patchRules({ kind: 'rule', actionType, ...patch }),
    setAutoScan: (enabled: boolean) => patchRules({ kind: 'auto_scan', enabled }),
    toggleLesson: (lessonId: string, active: boolean) =>
      patchRules({ kind: 'lesson_toggle', lessonId, active }),
    deleteLesson: (lessonId: string) => patchRules({ kind: 'lesson_delete', lessonId }),
    addAlias: (phrase: string, productId: string, productName: string) =>
      patchRules({ kind: 'alias_add', phrase, productId, productName }),
    deleteAlias: (aliasId: string) => patchRules({ kind: 'alias_delete', aliasId }),
  };
}
