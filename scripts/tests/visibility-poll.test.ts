/**
 * Unit tests for visibility-aware dashboard polling helpers.
 * Run: npx tsx scripts/tests/visibility-poll.test.ts
 */
import assert from 'node:assert/strict';
import { isTabVisible, startVisibilityPoll, startVisibilityResume } from '@/lib/visibility-poll';

type Listener = () => void;

function withMockBrowserEnv(
  initialVisibility: 'visible' | 'hidden',
  fn: (ctl: {
    setVisibility: (v: 'visible' | 'hidden') => void;
    emitVisibility: () => void;
    emitFocus: () => void;
    docListenerCount: () => number;
    winListenerCount: () => number;
  }) => Promise<void>
) {
  const g = globalThis as unknown as {
    document?: {
      visibilityState: string;
      addEventListener: (ev: string, cb: Listener) => void;
      removeEventListener: (ev: string, cb: Listener) => void;
    };
    window?: {
      addEventListener: (ev: string, cb: Listener) => void;
      removeEventListener: (ev: string, cb: Listener) => void;
    };
  };
  const origDoc = g.document;
  const origWin = g.window;

  let visState: string = initialVisibility;
  const docListeners = new Map<string, Set<Listener>>();
  const winListeners = new Map<string, Set<Listener>>();

  g.document = {
    get visibilityState() {
      return visState;
    },
    addEventListener(ev: string, cb: Listener) {
      const set = docListeners.get(ev) ?? new Set<Listener>();
      set.add(cb);
      docListeners.set(ev, set);
    },
    removeEventListener(ev: string, cb: Listener) {
      docListeners.get(ev)?.delete(cb);
    },
  };
  g.window = {
    addEventListener(ev: string, cb: Listener) {
      const set = winListeners.get(ev) ?? new Set<Listener>();
      set.add(cb);
      winListeners.set(ev, set);
    },
    removeEventListener(ev: string, cb: Listener) {
      winListeners.get(ev)?.delete(cb);
    },
  };

  return fn({
    setVisibility: (v) => {
      visState = v;
    },
    emitVisibility: () => {
      for (const cb of docListeners.get('visibilitychange') ?? []) cb();
    },
    emitFocus: () => {
      for (const cb of winListeners.get('focus') ?? []) cb();
    },
    docListenerCount: () => docListeners.get('visibilitychange')?.size ?? 0,
    winListenerCount: () => winListeners.get('focus')?.size ?? 0,
  }).finally(() => {
    g.document = origDoc;
    g.window = origWin;
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run() {
  let unhandledCount = 0;
  const onUnhandled = () => {
    unhandledCount++;
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    // 1. Immediate run fires when visible; hidden interval ticks are skipped
    await withMockBrowserEnv('visible', async (ctl) => {
      assert.equal(isTabVisible(), true);
      let calls = 0;
      const stop = startVisibilityPoll(() => {
        calls++;
      }, 35, { immediate: true, minResumeGapMs: 80 });
      assert.equal(calls, 1);

      // Switching hidden -> visible BEFORE minResumeGapMs does NOT fire
      ctl.setVisibility('hidden');
      assert.equal(isTabVisible(), false);
      await wait(30);
      ctl.setVisibility('visible');
      ctl.emitVisibility();
      assert.equal(calls, 1, 'hidden->visible before minResumeGapMs must not fire');

      // Wait while hidden across multiple intervals, then resume after minResumeGapMs
      ctl.setVisibility('hidden');
      await wait(90);
      assert.equal(calls, 1, 'should not poll while tab is hidden');

      ctl.setVisibility('visible');
      ctl.emitVisibility();
      assert.equal(calls, 2, 'should resume once after minResumeGapMs');

      // Rapid duplicate visibilitychange within minResumeGapMs is suppressed
      ctl.emitVisibility();
      assert.equal(calls, 2, 'rapid visibilitychange within minResumeGapMs must be ignored');

      stop();
      assert.equal(ctl.docListenerCount(), 0);
      await wait(60);
      assert.equal(calls, 2, 'cleanup stops interval');
    });

    // 2. Opening while hidden skips immediate fetch, then fetches on first switch to visible
    await withMockBrowserEnv('hidden', async (ctl) => {
      let calls = 0;
      const stop = startVisibilityPoll(() => {
        calls++;
      }, 1000, { immediate: true, minResumeGapMs: 500 });
      assert.equal(calls, 0);

      ctl.setVisibility('visible');
      ctl.emitVisibility();
      assert.equal(calls, 1);
      stop();
    });

    // 3. Rapid focus events within minResumeGapMs are suppressed when onFocus: true
    await withMockBrowserEnv('visible', async (ctl) => {
      let calls = 0;
      const stop = startVisibilityPoll(() => {
        calls++;
      }, 1000, { immediate: true, onFocus: true, minResumeGapMs: 80 });
      assert.equal(calls, 1);
      assert.equal(ctl.winListenerCount(), 1);

      ctl.emitFocus();
      ctl.emitFocus();
      assert.equal(calls, 1, 'focus within minResumeGapMs suppressed');

      await wait(95);
      ctl.emitFocus();
      assert.equal(calls, 2, 'focus after minResumeGapMs triggers');

      stop();
      assert.equal(ctl.winListenerCount(), 0);
    });

    // 4. initialDelayMs fires once when visible; early resume cancels initialTimer (no double-fetch)
    await withMockBrowserEnv('visible', async (ctl) => {
      let calls = 0;
      const stop = startVisibilityPoll(() => {
        calls++;
      }, 1000, { initialDelayMs: 60, minResumeGapMs: 100 });
      assert.equal(calls, 0);

      await wait(80);
      assert.equal(calls, 1, 'initialDelayMs fires once when visible');
      stop();

      // Early resume before initialDelayMs must cancel initialTimer
      let earlyCalls = 0;
      const stopEarly = startVisibilityPoll(() => {
        earlyCalls++;
      }, 1000, { initialDelayMs: 60, onFocus: true, minResumeGapMs: 100 });
      ctl.emitFocus();
      assert.equal(earlyCalls, 1, 'early resume fires immediately');
      await wait(85);
      assert.equal(earlyCalls, 1, 'cancelled initialTimer must not double-fetch');
      stopEarly();
    });

    // 5. initialDelayMs while hidden stays at 0 past delay, then fires on first visible
    await withMockBrowserEnv('hidden', async (ctl) => {
      let calls = 0;
      const stop = startVisibilityPoll(() => {
        calls++;
      }, 1000, { initialDelayMs: 30, minResumeGapMs: 100 });
      await wait(55);
      assert.equal(calls, 0, 'initialDelayMs must not fire while hidden');

      ctl.setVisibility('visible');
      ctl.emitVisibility();
      assert.equal(calls, 1, 'fires once when tab becomes visible');
      stop();
    });

    // 6. onResume resets interval so an interval tick does not collide right after resume
    await withMockBrowserEnv('visible', async (ctl) => {
      let calls = 0;
      const stop = startVisibilityPoll(() => {
        calls++;
      }, 90, { immediate: true, minResumeGapMs: 40 });
      assert.equal(calls, 1);

      ctl.setVisibility('hidden');
      await wait(75);
      ctl.setVisibility('visible');
      ctl.emitVisibility();
      assert.equal(calls, 2, 'resume triggers catch-up run');

      // 35ms later would have hit the old 90ms interval (75+35=110ms), but reset interval waits full 90ms
      await wait(35);
      assert.equal(calls, 2, 'interval must be reset by resume catch-up');

      await wait(70);
      assert.equal(calls, 3, 'next interval fires after full intervalMs');
      stop();
    });

    // 7. Rejected promises and synchronous throws in fn are swallowed cleanly
    await withMockBrowserEnv('visible', async (ctl) => {
      const stopReject = startVisibilityPoll(
        () => Promise.reject(new Error('offline')),
        1000,
        { immediate: true }
      );
      const stopThrow = startVisibilityResume(
        () => {
          throw new Error('sync boom');
        },
        { immediate: true, onFocus: true, minResumeGapMs: 0 }
      );
      ctl.emitFocus();
      await wait(25);
      stopReject();
      stopThrow();
      assert.equal(unhandledCount, 0, 'must not leak unhandled rejections');
    });

    // 8. startVisibilityResume lifecycle: hidden skip, first visible, throttle, and cleanup
    await withMockBrowserEnv('hidden', async (ctl) => {
      let calls = 0;
      const stop = startVisibilityResume(
        () => {
          calls++;
        },
        { immediate: true, onFocus: true, minResumeGapMs: 60 }
      );
      assert.equal(calls, 0);
      assert.equal(ctl.docListenerCount(), 1);
      assert.equal(ctl.winListenerCount(), 1);

      ctl.setVisibility('visible');
      ctl.emitVisibility();
      assert.equal(calls, 1, 'fires on first visibility');

      ctl.emitVisibility();
      ctl.emitFocus();
      assert.equal(calls, 1, 'rapid visibility/focus within minResumeGapMs suppressed');

      await wait(75);
      ctl.emitFocus();
      assert.equal(calls, 2, 'fires again after minResumeGapMs');

      stop();
      assert.equal(ctl.docListenerCount(), 0);
      assert.equal(ctl.winListenerCount(), 0);
    });

    console.log('VISIBILITY_POLL_TESTS_PASSED');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
