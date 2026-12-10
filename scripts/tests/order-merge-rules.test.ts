import assert from 'node:assert/strict';
import {
  chooseDefaultTargetOrder,
  computeMergedFinancials,
  extractBoxTrackingNumber,
  hasBoxesConfigItems,
  isBlockingOpenReturn,
  pickDefaultStageSelection,
  suggestMergedPaymentMethod,
  validateOrdersForMerge,
} from '../../src/lib/services/orders/order-merge-rules';
import type { MergeCandidateOrder } from '../../src/types/order-merge.types';

function makeOrder(overrides: Partial<MergeCandidateOrder> = {}): MergeCandidateOrder {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    customerId: 'cust-1',
    customerName: 'Elvis A. Boniog',
    orderDate: '2026-12-01T10:00:00Z',
    orderStatus: 'Processing',
    paymentType: 'COD',
    totalAmount: 1000,
    amountPaid: 0,
    balanceDue: 1000,
    trackingNumber: null,
    ...overrides,
  };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('order-merge-rules.test.ts');

test('rejects fewer than 2 orders', () => {
  const res = validateOrdersForMerge([makeOrder()]);
  assert.equal(res.ok, false);
  assert.match(res.errors[0], /at least 2/i);
});

test('rejects different customers', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', customerId: 'cust-1' }),
    makeOrder({ id: 'b', customerId: 'cust-2' }),
  ]);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /same customer/i.test(e)));
});

test('rejects closed or shipped statuses', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'Photo' }),
    makeOrder({ id: 'b', orderStatus: 'Shipped' }),
  ]);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /pre-shipping/i.test(e)));
});

test('rejects orders with tracking numbers', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'For Shipping', trackingNumber: 'SPEPH123' }),
    makeOrder({ id: 'b', orderStatus: 'Photo' }),
  ]);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /tracking number/i.test(e)));
});

test('rejects mixing unpicked and picked stages', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'Processing' }),
    makeOrder({ id: 'b', orderStatus: 'Photo' }),
  ]);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /mix unpicked/i.test(e)));
});

test('allows unpicked + unpicked -> Processing (or Pending Payment if all Pending Payment)', () => {
  const res1 = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'Pending Payment' }),
    makeOrder({ id: 'b', orderStatus: 'Pending Payment' }),
  ]);
  assert.equal(res1.ok, true);
  assert.equal(res1.stageGroup, 'unpicked');
  assert.equal(res1.previewStatus, 'Pending Payment');

  const res2 = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'Pending Payment' }),
    makeOrder({ id: 'b', orderStatus: 'On-Hold' }),
  ]);
  assert.equal(res2.ok, true);
  assert.equal(res2.previewStatus, 'Processing');
});

test('allows picked-group mixes: Photo + Picked (with issue) -> Picked (with issue)', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'Photo' }),
    makeOrder({ id: 'b', orderStatus: 'Picked (with issue)' }),
    makeOrder({ id: 'c', orderStatus: 'Photo' }),
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.stageGroup, 'picked');
  assert.equal(res.previewStatus, 'Picked (with issue)');
  assert.equal(res.revertedFromPacked, false);
});

test('Photo + Packed -> Photo with revertedFromPacked = true', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'Photo' }),
    makeOrder({ id: 'b', orderStatus: 'Packed' }),
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.previewStatus, 'Photo');
  assert.equal(res.revertedFromPacked, true);
});

test('Picked + Photo -> Picked', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'Picked' }),
    makeOrder({ id: 'b', orderStatus: 'Photo' }),
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.previewStatus, 'Picked');
});

test('caps per-order paid at totalAmount (no phantom store credit)', () => {
  const fin = computeMergedFinancials([
    makeOrder({ id: 'a', totalAmount: 1000, amountPaid: 1500, balanceDue: 0 }),
    makeOrder({ id: 'b', totalAmount: 800, amountPaid: 200, balanceDue: 600 }),
  ]);
  assert.equal(fin.combinedTotal, 1800);
  assert.equal(fin.combinedPaid, 1200);
  assert.equal(fin.combinedBalance, 600);
});

test('chooseDefaultTargetOrder picks highest paid, tie-broken by earliest date', () => {
  const target = chooseDefaultTargetOrder([
    makeOrder({ id: 'a', amountPaid: 500, orderDate: '2026-12-05T10:00:00Z' }),
    makeOrder({ id: 'b', amountPaid: 1500, orderDate: '2026-12-06T10:00:00Z' }),
    makeOrder({ id: 'c', amountPaid: 1500, orderDate: '2026-12-02T10:00:00Z' }),
  ]);
  assert.equal(target, 'c');
});

test('suggestMergedPaymentMethod picks Full Payment when balance=0, COD when COD+Lay-away mix', () => {
  assert.equal(
    suggestMergedPaymentMethod(
      [
        makeOrder({ id: 'a', paymentType: 'COD', totalAmount: 500, amountPaid: 500, balanceDue: 0 }),
        makeOrder({ id: 'b', paymentType: 'Lay-away', totalAmount: 500, amountPaid: 500, balanceDue: 0 }),
      ],
      0
    ),
    'Full Payment'
  );
  assert.equal(
    suggestMergedPaymentMethod(
      [
        makeOrder({ id: 'a', paymentType: 'COD', totalAmount: 500, amountPaid: 0, balanceDue: 500 }),
        makeOrder({ id: 'b', paymentType: 'Lay-away', totalAmount: 500, amountPaid: 500, balanceDue: 0 }),
      ],
      500
    ),
    'COD'
  );
});

test('treats packed On-Hold as picked (blocks mixing with unpicked, allows merging with Photo)', () => {
  const mixed = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'On-Hold', hasPackedItems: true }),
    makeOrder({ id: 'b', orderStatus: 'Processing' }),
  ]);
  assert.equal(mixed.ok, false);
  assert.ok(mixed.errors.some((e) => /mix unpicked/i.test(e)));

  const withPhoto = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'On-Hold', hasPackedItems: true, hasBoxesConfig: true }),
    makeOrder({ id: 'b', orderStatus: 'Photo' }),
  ]);
  assert.equal(withPhoto.ok, true);
  assert.equal(withPhoto.stageGroup, 'picked');
  assert.equal(withPhoto.previewStatus, 'Photo');
  assert.equal(withPhoto.revertedFromPacked, true);
});

test('blocks partially packed On-Hold order cleanly', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'On-Hold', hasPartiallyPackedItems: true }),
    makeOrder({ id: 'b', orderStatus: 'Photo' }),
  ]);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /partially packed/i.test(e)));
});

test('preserves Waiting for Stock when all orders are Waiting for Stock', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'Waiting for Stock' }),
    makeOrder({ id: 'b', orderStatus: 'Waiting for Stock' }),
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.previewStatus, 'Waiting for Stock');
});

test('preserves Installment months from source when target is non-installment', () => {
  const res = validateOrdersForMerge(
    [
      makeOrder({ id: 'a', paymentType: 'Lay-away', amountPaid: 1000, totalAmount: 1000, balanceDue: 0 }),
      makeOrder({ id: 'b', paymentType: 'Installment', installmentMonths: 6, amountPaid: 0, totalAmount: 2000, balanceDue: 2000 }),
    ],
    'a'
  );
  assert.equal(res.ok, true);
  assert.equal(res.suggestedPaymentMethod, 'Installment');
  assert.equal(res.defaultInstallmentMonths, 6);
});

test('flags double shippingFee and On-Hold release', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'On-Hold', shippingFee: 150 }),
    makeOrder({ id: 'b', orderStatus: 'Processing', shippingFee: 120 }),
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.hasDoubleShippingFee, true);
  assert.equal(res.combinedShippingFee, 270);
  assert.equal(res.hasOnHoldRelease, true);
});

test('extractBoxTrackingNumber and hasBoxesConfigItems detect box tracking and box configs', () => {
  assert.equal(extractBoxTrackingNumber(null), null);
  assert.equal(extractBoxTrackingNumber([{ name: 'Box 1', tracking_number: '  ' }]), null);
  assert.equal(extractBoxTrackingNumber([{ name: 'Box 1', tracking_number: 'SPEPH999' }]), 'SPEPH999');
  assert.equal(hasBoxesConfigItems(null), false);
  assert.equal(hasBoxesConfigItems([]), false);
  assert.equal(hasBoxesConfigItems([{ name: 'Box 1' }]), true);
});

test('hasPackedMetadata triggers revertedFromPacked', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', orderStatus: 'On-Hold', hasPackedItems: true, hasPackedMetadata: true }),
    makeOrder({ id: 'b', orderStatus: 'Photo' }),
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.revertedFromPacked, true);
});

test('flags hasFreeShippingOrder and hasMixedShippingPaymentType', () => {
  const res = validateOrdersForMerge([
    makeOrder({ id: 'a', shippingPaymentType: 'free shipping' }),
    makeOrder({ id: 'b', shippingPaymentType: null }),
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.hasFreeShippingOrder, true);
  assert.equal(res.hasMixedShippingPaymentType, true);
});

test('pickDefaultStageSelection groups packed On-Hold with Photo and picks largest group', () => {
  const candidates = [
    makeOrder({ id: 'packed-hold', orderStatus: 'On-Hold', hasPackedItems: true }),
    makeOrder({ id: 'photo-1', orderStatus: 'Photo' }),
    makeOrder({ id: 'unpacked-hold', orderStatus: 'On-Hold', hasPackedItems: false }),
    makeOrder({ id: 'proc-1', orderStatus: 'Processing' }),
    makeOrder({ id: 'proc-2', orderStatus: 'Processing' }),
  ];
  assert.deepEqual(pickDefaultStageSelection(candidates, 'packed-hold'), ['packed-hold', 'photo-1']);
  assert.deepEqual(pickDefaultStageSelection(candidates), ['unpacked-hold', 'proc-1', 'proc-2']);
});

test('isBlockingOpenReturn allows closed/cancelled and completed whole-order RTS reships', () => {
  assert.equal(isBlockingOpenReturn({ status: 'closed', source: 'rts', outcome: 'reship' }), false);
  assert.equal(isBlockingOpenReturn({ status: 'cancelled', source: 'rts', outcome: 'cancel_order' }), false);
  assert.equal(
    isBlockingOpenReturn({
      status: 'open',
      source: 'rts',
      partial: false,
      outcome: 'reship',
      outcome_done_at: '2026-12-10T06:00:00Z',
      replacement_order_id: null,
    }),
    false
  );
  assert.equal(
    isBlockingOpenReturn({
      status: 'open',
      source: 'rts',
      partial: false,
      outcome: 'reship',
      outcome_done_at: null,
      replacement_order_id: null,
    }),
    true
  );
  assert.equal(
    isBlockingOpenReturn({
      status: 'open',
      source: 'rts',
      partial: true,
      outcome: 'reship',
      outcome_done_at: '2026-12-10T06:00:00Z',
      replacement_order_id: null,
    }),
    true
  );
  assert.equal(
    isBlockingOpenReturn({
      status: 'open',
      source: 'damage_report',
      partial: false,
      outcome: 'replacement',
      outcome_done_at: '2026-12-10T06:00:00Z',
      replacement_order_id: null,
    }),
    true
  );
});

console.log(`Passed ${passed} tests.`);
