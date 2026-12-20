import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { shouldSkipRealtimeTrigger } from '../../src/lib/services/chatbot/chatbot-webhook-trigger';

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

test('skips when superseded by a newer created_at timestamp', () => {
  const res = shouldSkipRealtimeTrigger({
    latestProcessedAt: null,
    latestFbMid: 'mid.1',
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

test('middleware OPEN_PATHS covers /api/cron/chatbot-scan', () => {
  const mw = fs.readFileSync(path.join(process.cwd(), 'src/middleware.ts'), 'utf8');
  assert.match(mw, /OPEN_PATHS\s*=\s*\[[^\]]*'\/api\/cron\/'/);
});

console.log(`\n${passed}/6 tests passed.`);
