import assert from 'node:assert/strict';
import { applyOwedReplacements } from '@/lib/priority/owed-replacements';
import { matchMissingForOrderItem } from '@/lib/priority/priority-item-display';
import type { MissingItem } from '@/lib/priority/priority-rules';
import {
  attachShelfStockToMissing,
  summarizeOrderIssueStep,
} from '@/lib/services/order-priority-status-service';
import {
  missingItems,
  type PriorityBorrowRow,
  type PriorityEventRow,
  type PriorityIssueRow,
  type PriorityPoiRow,
  type PrioritySourceRow,
  type ProductRefRow,
} from '@/lib/services/priority-list-helpers';
import type { OwedReplacement } from '@/lib/services/supplier-return-service';

const NOW = new Date('2026-12-04T07:00:00.000Z');
const ORDER_ID = '11111111-1111-4111-8111-111111111111';

function makeMissing(overrides: Partial<MissingItem> & { productId: string; state: MissingItem['state'] }): MissingItem {
  return {
    name: `Product ${overrides.productId}`,
    qty: 2,
    since: '2026-12-01T00:00:00.000Z',
    eta: null,
    stageLabel: null,
    decision: null,
    borrowedFor: null,
    ...overrides,
  };
}

// 1. summarizeOrderIssueStep: recheck, precedence, >30d non-stale, and non-issue orders
{
  const recheck = summarizeOrderIssueStep(
    'Picked (with issue)',
    [],
    '2026-12-01T00:00:00.000Z',
    '2026-11-01T00:00:00.000Z',
    NOW
  );
  assert.equal(recheck.step, 'recheck');
  assert.equal(recheck.owner, 'warehouse');
  assert.ok(recheck.daysLate >= 2);

  const nonIssue = summarizeOrderIssueStep(
    'Processing',
    [],
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z',
    NOW
  );
  assert.equal(nonIssue.step, null);
  assert.equal(nonIssue.owner, null);
  assert.equal(nonIssue.daysLate, 0);

  // Precedence: decide > remove_item > buy > supplier_return > transit_late > in_transit > arrived
  const mixed = [
    makeMissing({ productId: 'p-arrived', state: 'arrived' }),
    makeMissing({ productId: 'p-transit', state: 'in_transit', eta: '2026-12-10T00:00:00.000Z' }),
    makeMissing({ productId: 'p-buy', state: 'buy', since: '2026-10-01T00:00:00.000Z' }),
    makeMissing({ productId: 'p-decide', state: 'decide', since: '2026-10-01T00:00:00.000Z' }),
  ];
  const oldestPriority = summarizeOrderIssueStep(
    'Picked (with issue)',
    mixed,
    '2026-10-01T00:00:00.000Z',
    '2026-10-01T00:00:00.000Z',
    NOW
  );
  // Must stay 'decide' (never overridden to 'stale' even when >30d old)
  assert.equal(oldestPriority.step, 'decide');
  assert.equal(oldestPriority.owner, 'sales');
  assert.ok(oldestPriority.daysLate > 30);

  const withoutDecide = mixed.filter((m) => m.state !== 'decide');
  const buyerPriority = summarizeOrderIssueStep(
    'Picked (with issue)',
    withoutDecide,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z',
    NOW
  );
  assert.equal(buyerPriority.step, 'buy');
  assert.equal(buyerPriority.owner, 'buyer');
}

// 2. attachShelfStockToMissing: enough, partial, zero/missing
{
  const items = [
    makeMissing({ productId: 'p1', state: 'buy', qty: 3 }),
    makeMissing({ productId: 'p2', state: 'buy', qty: 3 }),
    makeMissing({ productId: 'p3', state: 'decide', qty: 2 }),
  ];
  const stock = new Map<string, number>([
    ['p1', 5],
    ['p2', 2],
  ]);
  const enriched = attachShelfStockToMissing(items, stock);
  assert.equal(enriched[0].shelfStock, 5);
  assert.equal(enriched[0].hasEnoughShelfStock, true);
  assert.equal(enriched[0].hasPartialShelfStock, false);

  assert.equal(enriched[1].shelfStock, 2);
  assert.equal(enriched[1].hasEnoughShelfStock, false);
  assert.equal(enriched[1].hasPartialShelfStock, true);

  assert.equal(enriched[2].shelfStock, 0);
  assert.equal(enriched[2].hasEnoughShelfStock, false);
  assert.equal(enriched[2].hasPartialShelfStock, false);
}

// 3. matchMissingForOrderItem: direct match, bundle component match, deduplication
{
  const missing = attachShelfStockToMissing(
    [
      makeMissing({ productId: 'prod-direct', state: 'buy', qty: 1 }),
      makeMissing({ productId: 'comp-a', state: 'arrived', qty: 1 }),
    ],
    new Map([['comp-a', 4]])
  );

  const directMatched = matchMissingForOrderItem(
    { productId: 'prod-direct', issues: [] },
    missing
  );
  assert.deepEqual(
    directMatched.map((m) => m.productId),
    ['prod-direct']
  );

  const bundleMatched = matchMissingForOrderItem(
    {
      productId: 'bundle-1',
      issues: [{ product_id: 'comp-a' }, { product_id: 'comp-a' }],
    },
    missing
  );
  assert.deepEqual(
    bundleMatched.map((m) => m.productId),
    ['comp-a']
  );
}

// 4. End-to-end pure pipeline: missingItems + applyOwedReplacements + attachShelfStockToMissing
{
  const issues: PriorityIssueRow[] = [
    { order_id: ORDER_ID, product_id: 'p-decide', status: 'open', out_of_stock_qty: 1, created_at: '2026-12-03T01:00:00.000Z' },
    { order_id: ORDER_ID, product_id: 'p-buy', status: 'open', out_of_stock_qty: 2, created_at: '2026-12-03T01:00:00.000Z' },
    { order_id: ORDER_ID, product_id: 'p-transit', status: 'open', out_of_stock_qty: 1, created_at: '2026-12-02T01:00:00.000Z' },
    { order_id: ORDER_ID, product_id: 'p-late', status: 'open', out_of_stock_qty: 1, created_at: '2026-11-28T01:00:00.000Z' },
    { order_id: ORDER_ID, product_id: 'p-arrived', status: 'open', out_of_stock_qty: 1, created_at: '2026-12-01T01:00:00.000Z' },
    { order_id: ORDER_ID, product_id: 'p-remove', status: 'open', out_of_stock_qty: 1, created_at: '2026-12-02T01:00:00.000Z' },
    { order_id: ORDER_ID, product_id: 'p-owed', status: 'open', out_of_stock_qty: 1, created_at: '2026-12-02T01:00:00.000Z' },
  ];

  const sources: PrioritySourceRow[] = [
    { order_id: ORDER_ID, purchase_order_item_id: 'poi-buy', created_at: '2026-12-03T02:00:00.000Z' },
    { order_id: ORDER_ID, purchase_order_item_id: 'poi-transit', created_at: '2026-12-02T02:00:00.000Z' },
    { order_id: ORDER_ID, purchase_order_item_id: 'poi-late', created_at: '2026-11-28T02:00:00.000Z' },
    { order_id: ORDER_ID, purchase_order_item_id: 'poi-arrived', created_at: '2026-12-01T02:00:00.000Z' },
  ];

  const poiById = new Map<string, PriorityPoiRow>([
    ['poi-buy', { id: 'poi-buy', product_id: 'p-buy', expected_qty: 2, received_qty: 0, status: 'pending_receipt', created_at: '2026-12-03T02:00:00.000Z', purchase_orders: { notes: 'STAFF_DRAFT', created_at: '2026-12-03T02:00:00.000Z', tracking_route: null, tracking_stage: null, expected_arrival: null } }],
    ['poi-transit', { id: 'poi-transit', product_id: 'p-transit', expected_qty: 1, received_qty: 0, status: 'pending_receipt', created_at: '2026-12-02T02:00:00.000Z', purchase_orders: { notes: null, created_at: '2026-12-02T02:00:00.000Z', tracking_route: 'pdd_direct', tracking_stage: 'ph_hub', expected_arrival: '2026-12-08T00:00:00.000Z' } }],
    ['poi-late', { id: 'poi-late', product_id: 'p-late', expected_qty: 1, received_qty: 0, status: 'pending_receipt', created_at: '2026-11-28T02:00:00.000Z', purchase_orders: { notes: null, created_at: '2026-11-28T02:00:00.000Z', tracking_route: null, tracking_stage: null, expected_arrival: '2026-12-01T00:00:00.000Z' } }],
    ['poi-arrived', { id: 'poi-arrived', product_id: 'p-arrived', expected_qty: 1, received_qty: 1, status: 'received', created_at: '2026-12-01T02:00:00.000Z', purchase_orders: { notes: null, created_at: '2026-12-01T02:00:00.000Z', tracking_route: null, tracking_stage: null, expected_arrival: null } }],
  ]);

  const receivedAt = new Map<string, string>([['poi-arrived', '2026-12-03T10:00:00.000Z']]);
  const productById = new Map<string, ProductRefRow>(
    issues.map((i) => [i.product_id!, { id: i.product_id!, name: `Name ${i.product_id}` }])
  );
  const events: PriorityEventRow[] = [
    { order_id: ORDER_ID, kind: 'os_decision', note: 'Customer will wait for restock', hold_until: null, send_date: null, reason_code: 'wait', product_id: 'p-owed', created_by_name: 'Czary', created_at: '2026-12-02T03:00:00.000Z' },
    { order_id: ORDER_ID, kind: 'os_decision', note: 'Send the rest first', hold_until: null, send_date: null, reason_code: 'carry_over', product_id: 'p-remove', created_by_name: 'Czary', created_at: '2026-12-02T04:00:00.000Z' },
  ];
  const borrows: PriorityBorrowRow[] = [
    { id: 'b1', product_id: 'p-decide', from_order_id: ORDER_ID, to_order_id: '22222222-2222-4222-8222-222222222222', created_by_name: 'Jas', created_at: '2026-12-03T01:01:00.000Z' },
  ];
  const owed = new Map<string, OwedReplacement>([
    ['p-owed', { qty: 1, dueAt: '2026-12-06T00:00:00.000Z', returnNos: [12] }],
  ]);

  const raw = applyOwedReplacements(
    missingItems(issues, sources, poiById, receivedAt, productById, events, borrows, NOW),
    owed
  );
  const enriched = attachShelfStockToMissing(raw, new Map([['p-arrived', 3], ['p-buy', 1]]));
  const byId = new Map(enriched.map((m) => [m.productId, m]));

  assert.equal(byId.get('p-decide')?.state, 'decide');
  assert.equal(byId.get('p-decide')?.borrowedFor?.byName, 'Jas');
  assert.equal(byId.get('p-buy')?.state, 'buy');
  assert.equal(byId.get('p-buy')?.hasPartialShelfStock, true);
  assert.equal(byId.get('p-transit')?.state, 'in_transit');
  assert.equal(byId.get('p-late')?.state, 'transit_late');
  assert.equal(byId.get('p-arrived')?.state, 'arrived');
  assert.equal(byId.get('p-arrived')?.hasEnoughShelfStock, true);
  assert.equal(byId.get('p-remove')?.state, 'remove_item');
  assert.equal(byId.get('p-remove')?.decision?.note, 'Send the rest first');
  assert.equal(byId.get('p-owed')?.state, 'supplier_return');
  assert.equal(byId.get('p-owed')?.decision?.note, 'Customer will wait for restock');
}

console.log('order-priority-status.test.ts: all assertions passed');
