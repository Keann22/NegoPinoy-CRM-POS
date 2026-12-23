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

export interface VisibilityResumeOptions {
  /** Run immediately on start if the tab is visible (if hidden, waits until visible). */
  immediate?: boolean;
  /** Minimum ms between resume/focus triggers and the last run. Default 30_000. */
  minResumeGapMs?: number;
  /** Also listen to window `focus` events (throttled by `minResumeGapMs`). */
  onFocus?: boolean;
}

/** True when running on the server or when the browser tab is visible. */
export function isTabVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

function safeCall(fn: () => unknown): void {
  try {
    Promise.resolve(fn()).catch(() => {
      // Background poll/resume; callers handle their own UI error state.
    });
  } catch {
    // Swallow synchronous throws so timers/listeners never crash the page.
  }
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
  let initialTimer: ReturnType<typeof setTimeout> | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;

  const clearInitial = () => {
    if (initialTimer !== undefined) {
      clearTimeout(initialTimer);
      initialTimer = undefined;
    }
  };

  const restartInterval = () => {
    if (interval !== undefined) clearInterval(interval);
    if (!stopped) {
      interval = setInterval(() => runNow(false), intervalMs);
    }
  };

  const runNow = (resetInterval = false) => {
    if (stopped || !isTabVisible()) return;
    clearInitial();
    lastRunAt = Date.now();
    if (resetInterval) restartInterval();
    safeCall(fn);
  };

  if (initialDelayMs !== undefined) {
    initialTimer = setTimeout(() => runNow(true), initialDelayMs);
  } else if (immediate) {
    runNow(false);
  }

  restartInterval();

  const onResume = () => {
    if (stopped || !isTabVisible()) return;
    if (Date.now() - lastRunAt < minResumeGapMs) return;
    runNow(true);
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onResume);
  }
  if (onFocus && typeof window !== 'undefined') {
    window.addEventListener('focus', onResume);
  }

  return () => {
    stopped = true;
    clearInitial();
    if (interval !== undefined) clearInterval(interval);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onResume);
    }
    if (onFocus && typeof window !== 'undefined') {
      window.removeEventListener('focus', onResume);
    }
  };
}

/**
 * Runs `fn` on tab resume / window focus, throttled by `minResumeGapMs`.
 */
export function startVisibilityResume(
  fn: () => unknown,
  options: VisibilityResumeOptions = {}
): () => void {
  const {
    immediate = false,
    minResumeGapMs = 30_000,
    onFocus = false,
  } = options;

  let lastRunAt = immediate ? 0 : Date.now();
  let stopped = false;

  const runNow = () => {
    if (stopped || !isTabVisible()) return;
    lastRunAt = Date.now();
    safeCall(fn);
  };

  if (immediate) {
    runNow();
  }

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
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onResume);
    }
    if (onFocus && typeof window !== 'undefined') {
      window.removeEventListener('focus', onResume);
    }
  };
}
