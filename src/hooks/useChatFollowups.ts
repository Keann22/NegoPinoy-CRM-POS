'use client';

import type { ChatFollowup, ChatFollowupAnswer } from '@/types/chat-followups.types';

const API = '/api/chatbot/followups';

/** Follow-ups due for the signed-in sales agent (24-hour window pop-up). */
export async function fetchDueFollowups(): Promise<ChatFollowup[]> {
  try {
    const res = await fetch(API, { cache: 'no-store' });
    if (!res.ok) return [];
    return (await res.json()).followups || [];
  } catch {
    return [];
  }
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
