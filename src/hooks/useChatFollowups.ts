'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';
import type {
  ChatFollowup,
  ChatFollowupAnswer,
  FollowupPerformanceSummary,
} from '@/types/chat-followups.types';

const API = '/api/chatbot/followups';

/** Follow-ups due for the signed-in sales agent + settings default for Stage 2 photo attachment. */
export async function fetchDueFollowupsWithConfig(): Promise<{
  followups: ChatFollowup[];
  defaultIncludePhoto: boolean;
  autoSendActive: boolean;
}> {
  try {
    const res = await fetch(API, { cache: 'no-store' });
    if (!res.ok) return { followups: [], defaultIncludePhoto: true, autoSendActive: false };
    const json = (await res.json()) as {
      followups?: ChatFollowup[];
      defaultIncludePhoto?: boolean;
      autoSendActive?: boolean;
    };
    return {
      followups: json.followups || [],
      defaultIncludePhoto: json.defaultIncludePhoto !== false,
      autoSendActive: Boolean(json.autoSendActive),
    };
  } catch {
    return { followups: [], defaultIncludePhoto: true, autoSendActive: false };
  }
}

export async function fetchDueFollowups(): Promise<ChatFollowup[]> {
  return (await fetchDueFollowupsWithConfig()).followups;
}

export async function answerFollowup(id: string, answer: ChatFollowupAnswer): Promise<void> {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, answer }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Could not save');
}

export async function sendFollowupViaPancakeClient(
  id: string,
  draft: string,
  includePhoto: boolean
): Promise<{ photoSent?: boolean; channel?: string }> {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'send_pancake', id, draft, includePhoto }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Could not send via Pancake');
  return json;
}

export async function fetchFollowupSummary(days = 30): Promise<{
  summary: FollowupPerformanceSummary | null;
  error: string | null;
}> {
  try {
    const res = await fetch(`${API}?stats=1&days=${days}`, { cache: 'no-store' });
    const json = (await res.json().catch(() => ({}))) as {
      summary?: FollowupPerformanceSummary;
      error?: string;
    };
    if (!res.ok) {
      return { summary: null, error: json.error || `Failed to load stats (HTTP ${res.status})` };
    }
    return { summary: json.summary ?? null, error: null };
  } catch (e) {
    return { summary: null, error: e instanceof Error ? e.message : 'Failed to load follow-up stats' };
  }
}

const FOLLOWUP_REFRESH_MS = 5 * 60 * 1000;
const INITIAL_DELAY_MS = 2_000;

interface DueFollowupsSnapshot {
  followups: ChatFollowup[];
  defaultIncludePhoto: boolean;
  autoSendActive: boolean;
  loaded: boolean;
}

const EMPTY_DUE_SNAPSHOT: DueFollowupsSnapshot = {
  followups: [],
  defaultIncludePhoto: true,
  autoSendActive: false,
  loaded: false,
};

let dueSnapshot: DueFollowupsSnapshot = EMPTY_DUE_SNAPSHOT;
const dueListeners = new Set<() => void>();
let dueInflight: Promise<void> | null = null;
let dueRefetchAfterInflight = false;
let dueStopPolling: (() => void) | null = null;

function setDueSnapshot(next: DueFollowupsSnapshot) {
  dueSnapshot = next;
  dueListeners.forEach((l) => l());
}

function fetchDueStore(): Promise<void> {
  if (dueInflight) {
    dueRefetchAfterInflight = true;
    return dueInflight;
  }
  dueInflight = (async () => {
    try {
      const res = await fetchDueFollowupsWithConfig();
      if (dueListeners.size > 0) {
        setDueSnapshot({
          followups: res.followups,
          defaultIncludePhoto: res.defaultIncludePhoto,
          autoSendActive: res.autoSendActive,
          loaded: true,
        });
      }
    } catch {
      if (!dueSnapshot.loaded && dueListeners.size > 0) {
        setDueSnapshot({ ...dueSnapshot, loaded: true });
      }
    } finally {
      dueInflight = null;
    }
    if (dueRefetchAfterInflight) {
      dueRefetchAfterInflight = false;
      await fetchDueStore();
    }
  })();
  return dueInflight;
}

function subscribeDueStore(listener: () => void) {
  dueListeners.add(listener);
  if (dueListeners.size === 1) {
    const initial = setTimeout(() => { void fetchDueStore(); }, INITIAL_DELAY_MS);
    const timer = setInterval(() => void fetchDueStore(), FOLLOWUP_REFRESH_MS);
    const onVis = () => {
      if (document.visibilityState === 'visible') void fetchDueStore();
    };
    document.addEventListener('visibilitychange', onVis);
    dueStopPolling = () => {
      clearTimeout(initial);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }
  return () => {
    dueListeners.delete(listener);
    if (dueListeners.size === 0) {
      dueStopPolling?.();
      dueStopPolling = null;
      dueSnapshot = EMPTY_DUE_SNAPSHOT;
    }
  };
}

const noopSubscribe = () => () => {};
const getDueSnapshot = () => dueSnapshot;
const getEmptyDueSnapshot = () => EMPTY_DUE_SNAPSHOT;

/**
 * Shared follow-up store used by both ChatFollowupPopup and the Sales Messenger Desk
 * so due follow-ups are fetched once per browser tab.
 */
export function useDueFollowups(enabled = true) {
  const snapshot = useSyncExternalStore(
    enabled ? subscribeDueStore : noopSubscribe,
    enabled ? getDueSnapshot : getEmptyDueSnapshot,
    getEmptyDueSnapshot
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = useCallback(() => fetchDueStore(), []);

  const answer = useCallback(async (id: string, choice: ChatFollowupAnswer) => {
    setBusyId(id);
    try {
      await answerFollowup(id, choice);
      await fetchDueStore();
    } catch (e) {
      await fetchDueStore();
      throw e;
    } finally {
      setBusyId(null);
    }
  }, []);

  const sendPancake = useCallback(async (id: string, draft: string, includePhoto: boolean) => {
    setBusyId(id);
    try {
      const res = await sendFollowupViaPancakeClient(id, draft, includePhoto);
      await fetchDueStore();
      return res;
    } catch (e) {
      await fetchDueStore();
      throw e;
    } finally {
      setBusyId(null);
    }
  }, []);

  return {
    followups: snapshot.followups,
    defaultIncludePhoto: snapshot.defaultIncludePhoto,
    autoSendActive: snapshot.autoSendActive,
    loading: enabled && !snapshot.loaded,
    busyId,
    reload,
    answer,
    sendPancake,
  };
}
