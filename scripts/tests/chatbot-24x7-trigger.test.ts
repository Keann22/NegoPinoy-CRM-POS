import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeMetaSyncBackstopPlan,
  computeRealtimeWaitPlan,
  shouldSkipRealtimeTrigger,
} from '../../src/lib/services/chatbot/chatbot-webhook-trigger';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('skips when latest customer message is already processed', () => {
  const res = shouldSkipRealtimeTrigger({
    latestProcessedAt: '2026-12-20T04:00:00.000Z',
    latestFbMid: 'mid.1',
    triggerMessageId: 'mid.1',
  });
  assert.equal(res, 'already_processed');
});

test('skips when superseded by a newer fb_mid', () => {
  const res = shouldSkipRealtimeTrigger({
    latestProcessedAt: null,
    latestFbMid: 'mid.2',
    triggerMessageId: 'mid.1',
  });
  assert.equal(res, 'superseded_by_newer_mid');
});

test('ignores minor clock skew when fb_mid matches the triggering message', () => {
  const res = shouldSkipRealtimeTrigger({
    latestProcessedAt: null,
    latestFbMid: 'mid.1',
    latestCreatedAt: '2026-12-20T04:05:00.000Z',
    triggerMessageId: 'mid.1',
    triggerCreatedAt: '2026-12-20T04:04:00.000Z',
  });
  assert.equal(res, null);
});

test('skips when fb_mid is absent and superseded by a newer created_at timestamp', () => {
  const res = shouldSkipRealtimeTrigger({
    latestProcessedAt: null,
    latestFbMid: null,
    latestCreatedAt: '2026-12-20T04:05:00.000Z',
    triggerMessageId: 'mid.1',
    triggerCreatedAt: '2026-12-20T04:04:00.000Z',
  });
  assert.equal(res, 'superseded_by_newer_timestamp');
});

test('proceeds when fb_mid matches and row is unprocessed', () => {
  const res = shouldSkipRealtimeTrigger({
    latestProcessedAt: null,
    latestFbMid: 'mid.1',
    latestCreatedAt: '2026-12-20T04:04:00.000Z',
    triggerMessageId: 'mid.1',
    triggerCreatedAt: '2026-12-20T04:04:00.000Z',
  });
  assert.equal(res, null);
});

test('proceeds when no latest row is present yet', () => {
  const res = shouldSkipRealtimeTrigger({
    latestProcessedAt: null,
    latestFbMid: null,
    latestCreatedAt: null,
    triggerMessageId: 'mid.1',
    triggerCreatedAt: '2026-12-20T04:04:00.000Z',
  });
  assert.equal(res, null);
});

test('computeRealtimeWaitPlan covers quietWindowSeconds 0..45 without skipping and rejects > 45', () => {
  for (const q of [0, 15, 25, 30, 45]) {
    const plan = computeRealtimeWaitPlan(q);
    assert.equal(plan.skipReason, null);
    assert.ok(
      plan.waitMs / 1000 + plan.quietGraceSeconds >= q,
      `quiet=${q}: ${plan.waitMs / 1000} + ${plan.quietGraceSeconds} < ${q}`
    );
    assert.ok(
      plan.waitMs + plan.scanTimeBudgetMs <= 50_000,
      `quiet=${q}: waitMs+scanTimeBudgetMs=${plan.waitMs + plan.scanTimeBudgetMs} > 50_000`
    );
  }
  const tooLong = computeRealtimeWaitPlan(60);
  assert.equal(tooLong.skipReason, 'quiet_window_too_long');
});

test('middleware OPEN_PATHS covers /api/cron/ and cron routes use fail-closed verifyCronBearer', () => {
  const mw = fs.readFileSync(path.join(process.cwd(), 'src/middleware.ts'), 'utf8');
  assert.match(mw, /OPEN_PATHS\s*=\s*\[[^\]]*'\/api\/cron\/'/);

  for (const rel of ['src/app/api/cron/chatbot-scan/route.ts', 'src/app/api/cron/recount-reminder/route.ts']) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.match(src, /from '@\/lib\/auth\/cron-auth'/, `${rel} must import verifyCronBearer`);
    assert.match(src, /verifyCronBearer\(req\)/, `${rel} must call verifyCronBearer(req)`);
  }
});

test('facebook-webhook triggers direct webhook messages and keeps sync_messages action without per-webhook sync storm', () => {
  const syncSrc = fs.readFileSync(
    path.join(process.cwd(), 'supabase/functions/facebook-webhook/sync.ts'),
    'utf8'
  );
  assert.match(syncSrc, /export interface SyncedCustomerEvent/);
  assert.match(syncSrc, /insertedCustomerEvents/);

  const idxSrc = fs.readFileSync(
    path.join(process.cwd(), 'supabase/functions/facebook-webhook/index.ts'),
    'utf8'
  );
  assert.match(idxSrc, /triggerVercelChatbotScan\(psid,\s*info\.messageId,\s*info\.createdAt\)/);
  assert.match(idxSrc, /body\.action === "sync_messages"/);
  assert.doesNotMatch(idxSrc, /syncRes\.insertedCustomerEvents/);
});

test('cron chatbot-scan includes Meta sync_messages backstop and keeps deadline <= 45s', () => {
  const routeSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/app/api/cron/chatbot-scan/route.ts'),
    'utf8'
  );
  assert.match(routeSrc, /action:\s*'sync_messages'/);
  const deadlineMatch = routeSrc.match(/const deadlineMs = Date\.now\(\) \+ (\d[\d_]*);/);
  assert.ok(deadlineMatch, 'deadlineMs must be defined');
  const budgetMs = Number(deadlineMatch[1].replace(/_/g, ''));
  assert.ok(budgetMs <= 45_000, `deadlineMs budget ${budgetMs} must be <= 45000`);
});

test('scanAndAnalyzeBursts initializes startedAt before gradePendingChecksFromSales', () => {
  const copilotSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/lib/services/messenger-ai/messenger-copilot-service.ts'),
    'utf8'
  );
  const fnIdx = copilotSrc.indexOf('export async function scanAndAnalyzeBursts');
  const startedIdx = copilotSrc.indexOf('const startedAt = Date.now();', fnIdx);
  const gradeIdx = copilotSrc.indexOf('await gradePendingChecksFromSales', fnIdx);
  assert.ok(fnIdx >= 0 && startedIdx > fnIdx && gradeIdx > startedIdx);
});

test('computeMetaSyncBackstopPlan scales convLimit on gaps and 5-minute sweeps', () => {
  const nonSweepNow = 60_000 * 101; // minute 101 (not divisible by 5)
  const sweepNow = 60_000 * 100; // minute 100 (divisible by 5)

  const deepGap = computeMetaSyncBackstopPlan({
    latestLogMs: nonSweepNow - 10_000,
    lastAutoScanMs: nonSweepNow - 3 * 60_000,
    nowMs: nonSweepNow,
  });
  assert.deepEqual(deepGap, { shouldSync: true, convLimit: 20, reason: 'deep_gap' });

  const periodicSweep = computeMetaSyncBackstopPlan({
    latestLogMs: sweepNow - 10_000,
    lastAutoScanMs: sweepNow - 60_000,
    nowMs: sweepNow,
  });
  assert.deepEqual(periodicSweep, { shouldSync: true, convLimit: 20, reason: 'periodic_sweep' });

  const normal = computeMetaSyncBackstopPlan({
    latestLogMs: nonSweepNow - 50_000,
    lastAutoScanMs: nonSweepNow - 60_000,
    nowMs: nonSweepNow,
  });
  assert.deepEqual(normal, { shouldSync: true, convLimit: 8, reason: 'normal' });

  const fresh = computeMetaSyncBackstopPlan({
    latestLogMs: nonSweepNow - 15_000,
    lastAutoScanMs: nonSweepNow - 60_000,
    nowMs: nonSweepNow,
  });
  assert.deepEqual(fresh, { shouldSync: false, convLimit: 0, reason: 'fresh' });
});

test('sync.ts accepts convLimit (clamped to 25) and chatbot-scan passes convLimit and checks error', () => {
  const syncSrc = fs.readFileSync(
    path.join(process.cwd(), 'supabase/functions/facebook-webhook/sync.ts'),
    'utf8'
  );
  assert.match(syncSrc, /convLimit\?:\s*number/);
  assert.match(syncSrc, /Math\.min\(\s*25,/);
  assert.match(syncSrc, /limit=\$\{effectiveConvLimit\}/);

  const routeSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/app/api/cron/chatbot-scan/route.ts'),
    'utf8'
  );
  assert.match(routeSrc, /computeMetaSyncBackstopPlan/);
  assert.match(routeSrc, /convLimit:\s*syncPlan\.convLimit/);
  assert.match(routeSrc, /if\s*\(res\.error\)/);
});

console.log(`\n${passed}/13 tests passed.`);
