import assert from 'node:assert/strict';
import { staleCourierRowReason } from '../../src/lib/services/shipping/courier-sync-guards';

const none = new Set<string>();
const order = (status: string, tracking: string) => ({ id: 'o1', status, tracking_number: tracking });

// 1. A delivered order is never moved back.
for (const s of ['Completed', 'Delivered', 'Payment Received (COD)']) {
  for (const sys of ['Returned', 'Shipped', 'For Pick-up', 'For Shipping']) {
    assert.ok(staleCourierRowReason(order(s, 'SPEPH01111111111'), sys, 'SPEPH01111111111', none), `${s} <- ${sys}`);
  }
}

// 2. Completed rows always pass.
assert.equal(staleCourierRowReason(order('Completed', 'SPEPH01111111111'), 'Completed', 'SPEPH01111111111', none), null);
assert.equal(staleCourierRowReason(order('Shipped', 'SPEPH01111111111'), 'Completed', 'SPEPH01111111111', none), null);

// 3. A normal RTS on a shipped order still applies.
assert.equal(staleCourierRowReason(order('Shipped', 'SPEPH01111111111'), 'Returned', 'SPEPH01111111111', none), null);
assert.equal(staleCourierRowReason(order('Shipped', ''), 'Returned', 'SPEPH01111111111', none), null);

// 4. Same file delivered another waybill of the order.
assert.ok(staleCourierRowReason(order('Shipped', 'SPEPH01111111111, SPEPH02222222222'), 'Returned', 'SPEPH01111111111', new Set(['o1'])));

// 5. Old waybill of a rebooked order (a newer one comes after it).
assert.ok(staleCourierRowReason(order('Shipped', 'SPEPH01111111111, SPEPH02222222222'), 'Returned', 'SPEPH01111111111', none));
// ...but the newest waybill returning is a real RTS.
assert.equal(staleCourierRowReason(order('Shipped', 'SPEPH01111111111, SPEPH02222222222'), 'Returned', 'SPEPH02222222222', none), null);

// 6. Other statuses on a not-delivered order pass.
assert.equal(staleCourierRowReason(order('For Shipping', 'SPEPH01111111111'), 'Shipped', 'SPEPH01111111111', none), null);

console.log('COURIER_SYNC_GUARDS_TESTS_PASSED');
