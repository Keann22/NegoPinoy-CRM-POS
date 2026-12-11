import assert from 'node:assert/strict';
import { findStaleReceive, ReceiveConflictError, validateReceiveQuantities } from '../../src/lib/receive-stale-check';

const line = (over: Record<string, unknown> = {}) => ({
  id: 'poi-1',
  expected_qty: 10,
  received_qty: 0,
  status: 'pending_receipt',
  products: { name: 'Glass Pitcher', variant_name: null },
  ...over,
});

// Current screen: allowed (with or without seenRemainingQty).
assert.equal(findStaleReceive([{ itemId: 'poi-1', receivedQty: 10, seenRemainingQty: 10 }], [line()]), null);
assert.equal(findStaleReceive([{ itemId: 'poi-1', receivedQty: 10 }], [line()]), null, 'old callers still work');

// Over-delivery is still allowed when the screen is current.
assert.equal(findStaleReceive([{ itemId: 'poi-1', receivedQty: 12, seenRemainingQty: 10 }], [line()]), null);

// Someone received 4 from the other screen: a slip still showing 10 is refused.
const partly = findStaleReceive([{ itemId: 'poi-1', receivedQty: 10, seenRemainingQty: 10 }], [line({ received_qty: 4 })]);
assert.match(partly || '', /6 left now, your screen showed 10/);

// Already fully received from another account.
const done = findStaleReceive([{ itemId: 'poi-1', receivedQty: 10, seenRemainingQty: 10 }], [line({ received_qty: 10, status: 'received' })]);
assert.match(done || '', /already received/);

// Line deleted (e.g. split onto variants) or listed twice.
assert.match(findStaleReceive([{ itemId: 'gone', receivedQty: 1 }], [line()]) || '', /removed or changed/);
assert.match(
  findStaleReceive([{ itemId: 'poi-1', receivedQty: 1 }, { itemId: 'poi-1', receivedQty: 1 }], [line()]) || '',
  /listed twice/,
);

// ReceiveConflictError carries HTTP 409.
const conflict = new ReceiveConflictError('conflict');
assert.equal(conflict.status, 409);

// validateReceiveQuantities: positive whole numbers only.
assert.equal(validateReceiveQuantities([{ itemId: 'poi-1', receivedQty: 5 }], []), null);
assert.equal(
  validateReceiveQuantities(
    [{ itemId: 'poi-1', receivedQty: 5, variantCounts: [{ productId: 'v1', qty: 3 }, { productId: 'v2', qty: 2 }] }],
    [{ productId: 'u1', receivedQty: 1 }],
  ),
  null,
);
assert.ok(validateReceiveQuantities([{ itemId: 'poi-1', receivedQty: 0 }], []), 'zero rejected');
assert.ok(validateReceiveQuantities([{ itemId: 'poi-1', receivedQty: -2 }], []), 'negative rejected');
assert.ok(validateReceiveQuantities([{ itemId: 'poi-1', receivedQty: 2.5 }], []), 'decimal rejected');
assert.ok(validateReceiveQuantities([{ itemId: 'poi-1', receivedQty: Number.NaN }], []), 'NaN rejected');
assert.ok(
  validateReceiveQuantities([{ itemId: 'poi-1', receivedQty: 2, variantCounts: [{ productId: 'v1', qty: -1 }] }], []),
  'negative variant qty rejected',
);
assert.ok(
  validateReceiveQuantities([{ itemId: 'poi-1', receivedQty: 2, variantCounts: [{ productId: 'v1', qty: 1.5 }] }], []),
  'decimal variant qty rejected',
);
assert.ok(validateReceiveQuantities([], [{ productId: 'u1', receivedQty: 0 }]), 'unexpected zero rejected');
assert.ok(validateReceiveQuantities([], [{ productId: 'u1', receivedQty: 1.2 }]), 'unexpected decimal rejected');

console.log('RECEIVE_STALE_CHECK_PASSED');
