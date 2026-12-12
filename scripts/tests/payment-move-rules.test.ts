/**
 * Move Payment preview & guard rules (no database).
 * Run: npx tsx scripts/tests/payment-move-rules.test.ts
 */
import assert from 'node:assert/strict';
import {
  computeMovePaymentPreview,
  isMovePaymentSourceStatus,
  isMovePaymentTargetStatus,
  movablePaymentPart,
} from '@/lib/services/payments/payment-move-rules';
import type { MovePaymentSourceInfo, MovePaymentTargetOrder } from '@/types/payment-move.types';

const makeSource = (overrides: Partial<MovePaymentSourceInfo> = {}): MovePaymentSourceInfo => ({
  orderId: '51324c0a-625f-4fb0-8e5a-765c27162040',
  shortCode: '51324C0',
  status: 'Picked',
  paymentType: 'Lay-away',
  totalAmount: 4034.95,
  amountPaid: 4034.95,
  balanceDue: 0,
  movablePaid: 4034.95,
  backedPaid: 4034.95,
  hasPendingPayment: true,
  shippingVerified: false,
  shippingPaymentType: null,
  ...overrides,
});

const makeTarget = (overrides: Partial<MovePaymentTargetOrder> = {}): MovePaymentTargetOrder => ({
  id: '3eb011ef-d455-44cd-beea-fc28599b31a8',
  shortCode: '3EB011E',
  orderDate: '2026-11-12T05:53:29.520Z',
  status: 'Picked (with issue)',
  paymentType: 'COD',
  totalAmount: 2737.1,
  amountPaid: 0,
  balanceDue: 2737.1,
  hasTracking: false,
  ...overrides,
});

// 1. Roland B. Bucong scenario: #51324C0 (Paid ₱4,034.95) -> #3EB011E (COD Owes ₱2,737.10)
{
  const p = computeMovePaymentPreview({
    source: makeSource(),
    target: makeTarget(),
    switchCodToFullPayment: true,
  });
  assert.equal(p.valid, true);
  assert.equal(p.maxMove, 2737.1);
  assert.equal(p.suggestedMove, 2737.1);
  assert.equal(p.moveAmount, 2737.1);
  assert.equal(p.newSourcePaid, 1297.85);
  assert.equal(p.newSourceBalance, 2737.1);
  assert.equal(p.newTargetPaid, 2737.1);
  assert.equal(p.newTargetBalance, 0);
  assert.equal(p.canOfferCodSwitch, true);
  assert.equal(p.effectiveTargetPaymentMethod, 'Full Payment');
  assert.equal(p.sourceLayawayDropsBelow90, true);
  assert.equal(p.willResetSourceShippingVerified, false);
}

// 2. Partial move onto COD order: canOfferCodSwitch = false, stays COD
{
  const p = computeMovePaymentPreview({
    source: makeSource(),
    target: makeTarget(),
    requestedAmount: 1000,
    switchCodToFullPayment: true,
  });
  assert.equal(p.valid, true);
  assert.equal(p.moveAmount, 1000);
  assert.equal(p.newTargetPaid, 1000);
  assert.equal(p.newTargetBalance, 1737.1);
  assert.equal(p.canOfferCodSwitch, false);
  assert.equal(p.effectiveTargetPaymentMethod, 'COD');
}

// 3. Fee-tagged, SPX COD Remittance, SPX SF store credit, and legacy tip exclusion
{
  assert.equal(movablePaymentPart({ amount: 2151, fee_type: 'shipping_fee', fee_amount: 464.3 }), 1686.7);
  assert.equal(movablePaymentPart({ amount: 100, fee_type: 'tip', fee_amount: 0 }), 0);
  assert.equal(movablePaymentPart({ amount: 1500, payment_method: 'SPX COD Remittance' }), 0);
  assert.equal(
    movablePaymentPart({
      amount: 150,
      payment_method: 'Store Credit',
      notes: '[SPX Shipping Fee covered by Store Credit: ₱150.00, credit left ₱50.00]',
    }),
    0,
  );
  assert.equal(
    movablePaymentPart({
      amount: 50,
      payment_method: 'GCash',
      notes: '[Tip / Keep the change: ₱50.00]',
    }),
    0,
  );
  assert.equal(movablePaymentPart({ amount: 700, payment_method: 'GCash' }), 700);
}

// 4. Unbacked amountPaid > backedPaid + 1
{
  const p = computeMovePaymentPreview({
    source: makeSource({ amountPaid: 2000, backedPaid: 1000, movablePaid: 1000 }),
    target: makeTarget(),
  });
  assert.equal(p.valid, false);
  assert.match(p.error || '', /Unlogged Paid/i);
}

// 5. Exceeding maxMove (either movablePaid or target.balanceDue)
{
  const overTarget = computeMovePaymentPreview({
    source: makeSource(),
    target: makeTarget(),
    requestedAmount: 3000,
  });
  assert.equal(overTarget.valid, false);
  assert.match(overTarget.error || '', /up to ₱2737\.10/);

  const overMovable = computeMovePaymentPreview({
    source: makeSource({ amountPaid: 1500, movablePaid: 1000, backedPaid: 1500 }),
    target: makeTarget(),
    requestedAmount: 1200,
  });
  assert.equal(overMovable.valid, false);
  assert.match(overMovable.error || '', /up to ₱1000\.00/);
}

// 6. willResetSourceShippingVerified when source retains balance vs stays ₱0
{
  const withBalance = computeMovePaymentPreview({
    source: makeSource({ shippingVerified: true, shippingPaymentType: 'free shipping' }),
    target: makeTarget(),
    requestedAmount: 500,
  });
  assert.equal(withBalance.valid, true);
  assert.equal(withBalance.willResetSourceShippingVerified, true);

  const zeroLeft = computeMovePaymentPreview({
    source: makeSource({ totalAmount: 2000, amountPaid: 2000, movablePaid: 2000, backedPaid: 2000, shippingVerified: true }),
    target: makeTarget(),
    requestedAmount: 2000,
  });
  assert.equal(zeroLeft.valid, true);
  assert.equal(zeroLeft.willResetSourceShippingVerified, true); // source total 2000, paid 0 -> balance 2000

  const overTotalPaid = computeMovePaymentPreview({
    source: makeSource({ totalAmount: 1000, amountPaid: 1500, movablePaid: 1500, backedPaid: 1500, shippingVerified: true }),
    target: makeTarget(),
    requestedAmount: 500,
  });
  assert.equal(overTotalPaid.valid, true);
  assert.equal(overTotalPaid.maxMove, 1000);
  assert.equal(overTotalPaid.newSourcePaid, 500);
  assert.equal(overTotalPaid.newSourceBalance, 500);
  assert.equal(overTotalPaid.willResetSourceShippingVerified, true);

  const overCappedRejected = computeMovePaymentPreview({
    source: makeSource({ totalAmount: 1000, amountPaid: 1500, movablePaid: 1500, backedPaid: 1500 }),
    target: makeTarget(),
    requestedAmount: 1200,
  });
  assert.equal(overCappedRejected.valid, false);
  assert.match(overCappedRejected.error || '', /up to ₱1000\.00/);

  const zeroTotalOverpaid = computeMovePaymentPreview({
    source: makeSource({ totalAmount: 0, amountPaid: 500, movablePaid: 500, backedPaid: 500 }),
    target: makeTarget(),
  });
  assert.equal(zeroTotalOverpaid.valid, false);
  assert.match(zeroTotalOverpaid.error || '', /already in store credit/i);
}

// 7. Lay-away target hitting ₱0 never triggers canOfferCodSwitch
{
  const p = computeMovePaymentPreview({
    source: makeSource(),
    target: makeTarget({ paymentType: 'Lay-away' }),
    switchCodToFullPayment: true,
  });
  assert.equal(p.valid, true);
  assert.equal(p.newTargetBalance, 0);
  assert.equal(p.canOfferCodSwitch, false);
  assert.equal(p.effectiveTargetPaymentMethod, 'Lay-away');
}

// 8. Status helpers
{
  assert.equal(isMovePaymentSourceStatus('Picked'), true);
  assert.equal(isMovePaymentSourceStatus('Picked (with issue)'), true);
  assert.equal(isMovePaymentSourceStatus('For Shipping'), true);
  assert.equal(isMovePaymentSourceStatus('Shipped'), false);
  assert.equal(isMovePaymentSourceStatus('Cancelled'), false);

  assert.equal(isMovePaymentTargetStatus('Picked (with issue)'), true);
  assert.equal(isMovePaymentTargetStatus('Shipped'), true);
  assert.equal(isMovePaymentTargetStatus('Completed'), false);
  assert.equal(isMovePaymentTargetStatus('Payment Received (COD)'), false);
  assert.equal(isMovePaymentTargetStatus('Cancelled'), false);
  assert.equal(isMovePaymentTargetStatus('Returned'), false);
}

console.log('All payment-move-rules tests passed!');
