import assert from 'node:assert/strict';
import { isSupersededWholeOrderRts, stripBoxTrackingAndRemittance } from '../../src/lib/services/customer-returns/customer-return-rts';

const baseCase = {
  status: 'open',
  source: 'rts',
  partial: false,
  arrived_at: null,
  checked_at: null,
  decided_at: null,
  restocked_at: null,
  outcome_done_at: null,
  replacement_order_id: null,
};

// 1. Delivered/paid order statuses supersede an open, un-arrived whole-order RTS case.
assert.equal(isSupersededWholeOrderRts(baseCase, 'Completed'), true);
assert.equal(isSupersededWholeOrderRts(baseCase, 'Delivered'), true);
assert.equal(isSupersededWholeOrderRts(baseCase, 'Payment Received (COD)'), true);

// 2. Partial multi-box RTS cases (like Return #53) must NEVER be superseded.
assert.equal(isSupersededWholeOrderRts({ ...baseCase, partial: true }, 'Completed'), false);

// 3. Cases with any physical arrival, check, decision, or execution must NEVER be superseded.
assert.equal(isSupersededWholeOrderRts({ ...baseCase, arrived_at: '2026-12-02T00:00:00Z' }, 'Completed'), false);
assert.equal(isSupersededWholeOrderRts({ ...baseCase, checked_at: '2026-12-02T00:00:00Z' }, 'Completed'), false);
assert.equal(isSupersededWholeOrderRts({ ...baseCase, decided_at: '2026-12-02T00:00:00Z' }, 'Completed'), false);
assert.equal(isSupersededWholeOrderRts({ ...baseCase, restocked_at: '2026-12-02T00:00:00Z' }, 'Completed'), false);
assert.equal(isSupersededWholeOrderRts({ ...baseCase, outcome_done_at: '2026-12-02T00:00:00Z' }, 'Completed'), false);
assert.equal(isSupersededWholeOrderRts({ ...baseCase, replacement_order_id: 'ord-1' }, 'Completed'), false);

// 4. Non-RTS or already-closed cases must return false.
assert.equal(isSupersededWholeOrderRts({ ...baseCase, source: 'damage_report' }, 'Completed'), false);
assert.equal(isSupersededWholeOrderRts({ ...baseCase, source: 'shipped_back' }, 'Completed'), false);
assert.equal(isSupersededWholeOrderRts({ ...baseCase, status: 'closed' }, 'Completed'), false);

// 5. Non-delivered order statuses must return false.
for (const status of ['Returned', 'Shipped', 'For Shipping', 'Packed', 'Cancelled', null, undefined]) {
  assert.equal(isSupersededWholeOrderRts(baseCase, status), false, `expected false for status=${String(status)}`);
}

// 6. stripBoxTrackingAndRemittance clears tracking & stale RTS remittance fields while keeping box items.
const cleanBoxes = [{ id: 'b1', name: 'Box 1', items: [{ id: 'i1', quantity: 1 }] }];
const cleanOut = stripBoxTrackingAndRemittance(cleanBoxes);
assert.equal(cleanOut.boxesChanged, false);
assert.deepEqual(cleanOut.archived, []);

const dirtyBoxes = [
  { id: 'b1', name: 'Box 1', tracking_number: 'SPEPH1-B1', remittance_status: 'rts', cod_remitted: 0, sf_refunded: 45, items: [{ id: 'i1', quantity: 1 }] },
  { id: 'b2', name: 'Box 2', tracking_number: 'SPEPH1-B2', items: [{ id: 'i2', quantity: 2 }] },
];
const dirtyOut = stripBoxTrackingAndRemittance(dirtyBoxes);
assert.equal(dirtyOut.boxesChanged, true);
assert.deepEqual(dirtyOut.archived, ['SPEPH1-B1', 'SPEPH1-B2']);
assert.deepEqual(dirtyOut.nextBoxesConfig, [
  { id: 'b1', name: 'Box 1', items: [{ id: 'i1', quantity: 1 }] },
  { id: 'b2', name: 'Box 2', items: [{ id: 'i2', quantity: 2 }] },
]);

console.log('RTS_DELIVERED_SAFEGUARD_TESTS_PASSED');
