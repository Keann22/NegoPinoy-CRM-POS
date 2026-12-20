import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { detectPddTrackingStage, isStageForward } from '../../src/lib/pdd-status-mapper';
import type { CapturedPddOrder } from '../../src/types';

function makeOrder(overrides: Partial<CapturedPddOrder> = {}): CapturedPddOrder {
  return {
    platform: 'Pinduoduo',
    platformOrderNo: '261201-123456789012345',
    chinaTrackingNos: [],
    phTrackingNos: [],
    statusText: null,
    latestEvent: null,
    traceEvents: [],
    isDelivered: false,
    isCancelledOrRefunded: false,
    ...overrides,
  };
}

// 1. PDD completion status detection (English & Chinese)
for (const label of [
  'Awaiting review',
  '待评价',
  '交易成功',
  '交易已完成',
  '订单已完成',
  'Transaction successful',
  'Order completed',
]) {
  const res = detectPddTrackingStage(makeOrder({ statusText: label }), [], []);
  assert.equal(res.stage, 'delivered', `Expected "${label}" to map to delivered`);
  assert.equal(res.isCancelled, false, `Expected "${label}" not to be cancelled`);
}
console.log('✓ detectPddTrackingStage maps English/Chinese completion labels to delivered');

// 2. China consolidator warehouse guard
for (const cnEvent of ['集运仓已签收', '集运仓已完成', 'Warehouse order completed']) {
  const res = detectPddTrackingStage(makeOrder({ latestEvent: cnEvent }), [], []);
  assert.notEqual(res.stage, 'delivered', `Expected "${cnEvent}" NOT to map to delivered`);
}
console.log('✓ detectPddTrackingStage gates China warehouse events away from delivered');

// 3. PH leg delivery & plain English J&T delivery
for (const phEvent of ['菲律宾马尼拉已签收', 'Your parcel has been delivered']) {
  const res = detectPddTrackingStage(makeOrder({ latestEvent: phEvent }), [], []);
  assert.equal(res.stage, 'delivered', `Expected "${phEvent}" to map to delivered`);
}
console.log('✓ detectPddTrackingStage detects PH leg & J&T English delivery');

// 4. Cancelled vs Refunded
{
  const cancelled = detectPddTrackingStage(makeOrder({ statusText: '交易关闭' }), [], ['JT1234567890123']);
  assert.equal(cancelled.isCancelled, true);
  assert.equal(cancelled.stage, null);

  const refunded = detectPddTrackingStage(
    makeOrder({ statusText: 'Refunded', isCancelledOrRefunded: true }),
    [],
    ['JT1234567890123']
  );
  assert.equal(refunded.isCancelled, false);
  assert.equal(refunded.isRefunded, true);
  assert.equal(refunded.stage, 'shipped_by_seller');
}
console.log('✓ detectPddTrackingStage distinguishes cancelled vs refunded');

// 5. Forward-only stage guard
assert.equal(isStageForward('delivered', 'shipped_by_seller'), false);
assert.equal(isStageForward('shipped_by_seller', 'delivered'), true);
assert.equal(isStageForward(null, 'shipped_by_seller'), true);
console.log('✓ isStageForward never regresses delivered -> earlier stage');

// Load extension bag-store.js + order-store.js in VM context (matching Chrome importScripts)
const extDir = path.resolve(__dirname, '../../extensions/pdd-sync');
const bagCode = fs.readFileSync(path.join(extDir, 'bag-store.js'), 'utf8');
const orderCode = fs.readFileSync(path.join(extDir, 'order-store.js'), 'utf8');
const ctx: Record<string, any> = { module: { exports: {} }, exports: {} };
vm.createContext(ctx);
vm.runInContext(bagCode, ctx);
vm.runInContext(orderCode, ctx);
const {
  CHUNK_SIZE,
  BAG_CHUNK_SIZE,
  MAX_STORED_ORDERS,
  orderStorageKey,
  orderFingerprint,
  buildSyncChunks,
  buildBagChunks,
  mergeOrders,
} = ctx.module.exports;

// 6. buildSyncChunks with 250 PDD orders -> 10 chunks of 25 (none dropped past #200)
{
  const orders = Array.from({ length: 250 }, (_, i) => ({
    platform: 'Pinduoduo',
    platformOrderNo: `261201-${String(100000000000 + i)}`,
    chinaTrackingNos: [`JT${String(100000000000 + i)}`],
    phTrackingNos: [],
    traceEvents: [],
    statusText: 'Shipped',
  }));
  const chunks = buildSyncChunks(orders, {});
  assert.equal(CHUNK_SIZE, 25);
  assert.equal(chunks.length, 10);
  assert.equal(chunks.flat().length, 250);
}
console.log('✓ buildSyncChunks includes all 250 orders across 10 chunks (no 200-order drop)');

// 7. buildSyncChunks keeps multi-item Shopee cart orders together & includes whole order on 1 item change
{
  const itemA = { platform: 'Shopee', platformOrderNo: 'SHP001', goodsId: '1', skuId: '11', qty: 1, unitPricePhp: 100 };
  const itemB = { platform: 'Shopee', platformOrderNo: 'SHP001', goodsId: '1', skuId: '12', qty: 2, unitPricePhp: 200 };
  const other = { platform: 'Shopee', platformOrderNo: 'SHP002', goodsId: '2', skuId: '21', qty: 1, unitPricePhp: 50 };
  const fps = {
    [orderStorageKey(itemA)]: orderFingerprint(itemA),
    [orderStorageKey(itemB)]: orderFingerprint({ ...itemB, qty: 1 }), // changed!
    [orderStorageKey(other)]: orderFingerprint(other),
  };
  const chunks = buildSyncChunks([itemA, itemB, other], fps);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].length, 2);
  assert.equal(
    JSON.stringify(chunks[0].map((o: any) => o.skuId).sort()),
    JSON.stringify(['11', '12'])
  );
}
console.log('✓ buildSyncChunks keeps multi-item Shopee cart together when one item changes');

// 8. buildBagChunks with 120 dirty bags -> 3 chunks (50, 50, 20), none dropped past #100
{
  const bags = Array.from({ length: 120 }, (_, i) => ({
    phTrackingNos: [`91066426${String(1000 + i)}`],
    chinaTrackingNos: [],
    platformOrderNos: [],
    traceEvents: [],
  }));
  const bagChunks = buildBagChunks(bags, {});
  assert.equal(BAG_CHUNK_SIZE, 50);
  assert.equal(
    JSON.stringify(bagChunks.map((c: any[]) => c.length)),
    JSON.stringify([50, 50, 20])
  );
}
console.log('✓ buildBagChunks chunks all 120 bags into [50, 50, 20] without dropping past #100');

// 9. mergeOrders prunes >600 entries keeping most-recent lastSeenAt
{
  const existing: Record<string, any> = {};
  for (let i = 0; i < 610; i++) {
    const key = `261101-${String(100000000000 + i)}`;
    existing[key] = {
      platform: 'Pinduoduo',
      platformOrderNo: key,
      lastSeenAt: new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString(),
    };
  }
  const merged = mergeOrders(existing, [
    { platform: 'Pinduoduo', platformOrderNo: '261220-999999999999', statusText: 'Awaiting review' },
  ]);
  const keys = Object.keys(merged);
  assert.equal(keys.length, MAX_STORED_ORDERS);
  assert.ok(merged['261220-999999999999'], 'Expected newest order to be retained');
  assert.equal(merged['261101-100000000000'], undefined, 'Expected oldest order to be pruned');
}
console.log('✓ mergeOrders prunes >600 entries keeping the 600 most-recent');

console.log('\nAll PDD status & sync chunking tests passed.');
