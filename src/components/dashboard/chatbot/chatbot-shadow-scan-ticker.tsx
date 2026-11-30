'use client';

import { useEffect } from 'react';

const TICK_MS = 2 * 60_000;
/** When shadow mode is off, check back rarely in case an owner turns it on. */
const OFF_TICK_MS = 15 * 60_000;

/**
 * Invisible: while this tab is open and visible, asks the server to run the
 * chatbot shadow scan. The server runs it at most once per 2 minutes overall.
 */
export function ChatbotShadowScanTicker() {
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (ms: number) => {
      if (!stopped) timer = setTimeout(tick, ms + Math.random() * 20_000);
    };

    async function tick() {
      if (document.visibilityState !== 'visible') return schedule(TICK_MS);
      let next = TICK_MS;
      try {
        const res = await fetch('/api/chatbot/auto-scan', { method: 'POST', cache: 'no-store' });
        if (res.status === 403) return; // not a staff session
        const data = (await res.json().catch(() => null)) as { reason?: string } | null;
        if (data?.reason === 'shadow_off') next = OFF_TICK_MS;
      } catch {
        // offline or deploy in progress: try again next tick
      }
      schedule(next);
    }

    schedule(30_000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  return null;
}
