export interface VisibilityPollOptions {
  /** Run immediately on start if the tab is visible (if hidden, waits until visible). */
  immediate?: boolean;
  /** Delay the first run by N ms (if hidden when it fires, waits until visible). */
  initialDelayMs?: number;
  /** Minimum ms between resume/focus triggers and the last run. */
  minResumeGapMs?: number;
  /** Also listen to window `focus` events (throttled by `minResumeGapMs`). */
  onFocus?: boolean;
}

/** True when running on the server or when the browser tab is visible. */
export function isTabVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

/**
 * Polls `fn` on `intervalMs` ONLY while the tab is visible, and triggers a
 * rate-limited catch-up run when the user returns to the tab.
 */
export function startVisibilityPoll(
  fn: () => unknown,
  intervalMs: number,
  options: VisibilityPollOptions = {}
): () => void {
  const {
    immediate = false,
    initialDelayMs,
    minResumeGapMs = Math.min(intervalMs, 30_000),
    onFocus = false,
  } = options;

  let lastRunAt = !immediate && initialDelayMs === undefined ? Date.now() : 0;
  let stopped = false;

  const runNow = () => {
    if (stopped || !isTabVisible()) return;
    lastRunAt = Date.now();
    void fn();
  };

  let initialTimer: ReturnType<typeof setTimeout> | undefined;
  if (initialDelayMs !== undefined) {
    initialTimer = setTimeout(runNow, initialDelayMs);
  } else if (immediate) {
    runNow();
  }

  const interval = setInterval(runNow, intervalMs);

  const onResume = () => {
    if (stopped || !isTabVisible()) return;
    if (Date.now() - lastRunAt < minResumeGapMs) return;
    runNow();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onResume);
  }
  if (onFocus && typeof window !== 'undefined') {
    window.addEventListener('focus', onResume);
  }

  return () => {
    stopped = true;
    if (initialTimer !== undefined) clearTimeout(initialTimer);
    clearInterval(interval);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onResume);
    }
    if (onFocus && typeof window !== 'undefined') {
      window.removeEventListener('focus', onResume);
    }
  };
}
