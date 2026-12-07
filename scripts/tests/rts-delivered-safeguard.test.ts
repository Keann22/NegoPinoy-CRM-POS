import assert from 'node:assert/strict';
import { isSupersededWholeOrderRts } from '../../src/lib/services/customer-returns/customer-return-rts';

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

console.log('RTS_DELIVERED_SAFEGUARD_TESTS_PASSED');
