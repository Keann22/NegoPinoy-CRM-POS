'use client';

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
}> {
  try {
    const res = await fetch(API, { cache: 'no-store' });
    if (!res.ok) return { followups: [], defaultIncludePhoto: true };
    const json = (await res.json()) as {
      followups?: ChatFollowup[];
      defaultIncludePhoto?: boolean;
    };
    return {
      followups: json.followups || [],
      defaultIncludePhoto: json.defaultIncludePhoto !== false,
    };
  } catch {
    return { followups: [], defaultIncludePhoto: true };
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
