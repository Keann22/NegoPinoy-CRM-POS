/**
 * Split Items preview math (no database). The expected numbers are what public.split_order
 * returned on real orders in rolled-back test runs (2026-12-10).
 * Run: npx tsx scripts/tests/order-split-rules.test.ts
 */
import assert from 'node:assert/strict';
import {
  computeSplitPreview,
  creditAppliedOf,
  isOrderSplittableStatus,
  shippingDetailsError,
  toShippingAddressJson,
} from '@/lib/services/orders/order-split-rules';

const item = (id: string, quantity: number, unitPrice: number, discount = 0) => ({
  id, productId: id, productName: id, quantity, unitPrice, discount,
});

// 1. Discount is per unit: 3 fans at ₱3,650 less ₱50 each, move 2 (order #78AC976, 11,796.80).
{
  const p = computeSplitPreview({
    sourceItems: [item('fan', 3, 3650, 50), item('mugs', 4, 200)],
    selections: [{ orderItemId: 'fan', quantity: 2 }],
    includeInsurance: true,
    source: { subtotal: 11750, totalDiscount: 150, insuranceFee: 116, shippingFee: 0, totalAmount: 11716, amountPaid: 0 },
  });
  assert.equal(p.valid, true);
  assert.equal(p.newDiscount, 100);
  assert.equal(p.newTotal, 7272);
  assert.equal(p.remainingTotal, round(3650 - 50 + 800 + (3650 - 50 + 800) * 0.01));
}

// 2. Fully paid lay-away: the payment must follow (#12B21EB: move at least ₱1,605.90).
{
  const src = { subtotal: 1855, totalDiscount: 0, insuranceFee: 18.55, shippingFee: 0, totalAmount: 1873.55, amountPaid: 1873.55 };
  const items = [item('barrel', 1, 1590), item('kayod', 1, 80), item('tray', 1, 185)];
  const sel = [{ orderItemId: 'barrel', quantity: 1 }];
  const p = computeSplitPreview({ sourceItems: items, selections: sel, includeInsurance: true, source: src });
  assert.equal(p.minMove, 1605.9);
  assert.equal(p.movedPaymentAmount, 1605.9); // defaults to the minimum
  assert.equal(p.remainingTotal, 267.65);
  assert.equal(p.remainingBalanceDue, 0);
  assert.equal(p.storeCreditAdded, 0);
  const tooLittle = computeSplitPreview({ sourceItems: items, selections: sel, includeInsurance: true, source: src, requestedMoveAmount: 0 });
  assert.equal(tooLittle.valid, false);
  // Unticking insurance on the new order: ₱15.90 more than both totals goes to store credit.
  const noIns = computeSplitPreview({ sourceItems: items, selections: sel, includeInsurance: false, source: src });
  assert.equal(noIns.storeCreditAdded, 15.9);
}

// 3. Store credit used at creation stays on the original (#A425951: total 8,342.05 = 4,706.05 + 3,636).
{
  const src = { subtotal: 10300, totalDiscount: 0, insuranceFee: 103, shippingFee: 0, totalAmount: 8342.05, amountPaid: 0 };
  assert.equal(creditAppliedOf(src), 2060.95);
  const p = computeSplitPreview({
    sourceItems: [item('a', 1, 3600), item('b', 1, 6700)],
    selections: [{ orderItemId: 'a', quantity: 1 }],
    includeInsurance: true,
    source: src,
  });
  assert.equal(p.newTotal, 3636);
  assert.equal(p.remainingTotal, 4706.05);
}

// 4. Shipping fee stays on the original; can't move more than paid / than the new order costs.
{
  const p = computeSplitPreview({
    sourceItems: [item('a', 2, 500)],
    selections: [{ orderItemId: 'a', quantity: 1 }],
    includeInsurance: false,
    source: { subtotal: 1000, totalDiscount: 0, insuranceFee: 0, shippingFee: 150, totalAmount: 1150, amountPaid: 300 },
    requestedMoveAmount: 600,
  });
  assert.equal(p.remainingTotal, 650);
  assert.equal(p.maxMove, 300);
  assert.equal(p.valid, false);
}

// 4b. Lay-away "pauna": the paid deposit follows the item by default; the minimum stays possible.
{
  const src = { subtotal: 5000, totalDiscount: 0, insuranceFee: 0, shippingFee: 0, totalAmount: 5000, amountPaid: 2000 };
  const items = [item('cooker', 1, 1500), item('ref', 1, 3500)];
  const sel = [{ orderItemId: 'cooker', quantity: 1 }];
  const p = computeSplitPreview({ sourceItems: items, selections: sel, includeInsurance: false, source: src });
  assert.equal(p.minMove, 0);
  assert.equal(p.movedPaymentAmount, 1500); // default = the suggested amount, not ₱0
  assert.equal(p.newBalanceDue, 0);
  assert.equal(p.remainingAmountPaid, 500);
  const keep = computeSplitPreview({ sourceItems: items, selections: sel, includeInsurance: false, source: src, requestedMoveAmount: 0 });
  assert.equal(keep.valid, true);
  assert.equal(keep.newBalanceDue, 1500);
}

// 4c. A payment's SF part can't move (#467E0D8: ₱2,151 GCash incl. ₱464.30 SF); unbacked "paid" is refused.
{
  const src = { subtotal: 1670, totalDiscount: 0, insuranceFee: 16.7, shippingFee: 464.3, totalAmount: 2151, amountPaid: 2151 };
  const items = [item('a', 1, 1600), item('b', 1, 70)];
  const all = [{ orderItemId: 'a', quantity: 1 }];
  const p = computeSplitPreview({ sourceItems: items, selections: all, includeInsurance: false, source: { ...src, movablePaid: 1686.7, backedPaid: 2151 } });
  assert.equal(p.maxMove, 1600);
  assert.equal(p.valid, true);
  const capped = computeSplitPreview({ sourceItems: items, selections: all, includeInsurance: false, source: { ...src, movablePaid: 1000, backedPaid: 2151 } });
  assert.equal(capped.maxMove, 1000);
  const unbacked = computeSplitPreview({ sourceItems: items, selections: all, includeInsurance: false, source: { ...src, movablePaid: 0, backedPaid: 0 } });
  assert.equal(unbacked.valid, false);
  assert.match(unbacked.error || '', /payments add up/);
}

// 5. Guards.
assert.equal(computeSplitPreview({
  sourceItems: [item('a', 1, 100)], selections: [{ orderItemId: 'a', quantity: 1 }], includeInsurance: false,
  source: { subtotal: 100, totalDiscount: 0, insuranceFee: 0, shippingFee: 0, totalAmount: 100, amountPaid: 0 },
}).valid, false); // nothing would stay
// Whole-order discount (not on items) is refused in the preview just like the DB.
{
  const wholeDisc = computeSplitPreview({
    sourceItems: [item('a', 1, 1000), item('b', 1, 500)],
    selections: [{ orderItemId: 'a', quantity: 1 }],
    includeInsurance: false,
    source: { subtotal: 1500, totalDiscount: 200, insuranceFee: 0, shippingFee: 0, totalAmount: 1300, amountPaid: 0 },
  });
  assert.equal(wholeDisc.valid, false);
  assert.match(wholeDisc.error || '', /whole order/);
}
// Cleared/NaN payment input asks for an amount instead of silently falling back.
{
  const emptyMove = computeSplitPreview({
    sourceItems: [item('a', 1, 1000), item('b', 1, 500)],
    selections: [{ orderItemId: 'a', quantity: 1 }],
    includeInsurance: false,
    source: { subtotal: 1500, totalDiscount: 0, insuranceFee: 0, shippingFee: 0, totalAmount: 1500, amountPaid: 500 },
    requestedMoveAmount: Number.NaN,
  });
  assert.equal(emptyMove.valid, false);
  assert.match(emptyMove.error || '', /how much of the payment/);
}
for (const s of ['Shipped', 'For Pick-up', 'Delivered', 'Cancelled', 'Payment Received (COD)']) assert.equal(isOrderSplittableStatus(s), false, s);
for (const s of ['Processing', 'Picked (with issue)', 'Packed', 'On-Hold']) assert.equal(isOrderSplittableStatus(s), true, s);
const addr = { name: 'A', phone: '0917', street: '12 Rizal St', barangay: 'Duhat', city: 'Cavinti', province: 'Laguna', postalCode: '4013' };
assert.equal(shippingDetailsError(addr), null);
assert.match(shippingDetailsError({ ...addr, city: '' }) || '', /city/);
const json = toShippingAddressJson(addr);
assert.equal(json.street_address, '12 Rizal St');
assert.equal(json.postal_code, '4013');
assert.equal(json.address_line, '12 Rizal St, Duhat, Cavinti, Laguna 4013');

function round(n: number) { return Math.round(n * 100) / 100; }
console.log('order-split-rules: all passed');
