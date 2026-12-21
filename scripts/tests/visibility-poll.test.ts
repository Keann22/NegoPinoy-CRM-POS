/**
 * Unit tests for visibility-aware dashboard polling helper.
 * Run: npx tsx scripts/tests/visibility-poll.test.ts
 */
import assert from 'node:assert/strict';
import { isTabVisible, startVisibilityPoll } from '@/lib/visibility-poll';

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
  // 1. Immediate run fires when visible; hidden interval ticks are skipped
  await withMockBrowserEnv('visible', async (ctl) => {
    assert.equal(isTabVisible(), true);
    let calls = 0;
    const stop = startVisibilityPoll(() => {
      calls++;
    }, 35, { immediate: true, minResumeGapMs: 40 });
    assert.equal(calls, 1);

    ctl.setVisibility('hidden');
    assert.equal(isTabVisible(), false);
    await wait(90);
    assert.equal(calls, 1, 'should not poll while tab is hidden');

    // 2. Switching to visible before minResumeGapMs does NOT fire (already past 40ms here, test fresh run)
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

  // 3. Opening while hidden skips immediate fetch, then fetches on first switch to visible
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

  // 4. Rapid focus events within minResumeGapMs are suppressed when onFocus: true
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

  console.log('VISIBILITY_POLL_TESTS_PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
