import assert from 'node:assert/strict';
import {
  buildCancelledOrderRefundDescription,
  buildStoreCreditRefundDescription,
  isExcludedFromOperatingExpenses,
  validateCancelledOrderRefund,
  validateStoreCreditRefund,
} from '@/lib/payments/refund-rules';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('Running refund-rules tests...');

test('allows full refund on Cancelled paid order', () => {
  const res = validateCancelledOrderRefund({
    status: 'Cancelled',
    amountPaid: 1500,
    alreadyRefunded: 0,
    requestedAmount: 1500,
    method: 'GCash',
    referenceNumber: 'REF-123',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.amount, 1500);
    assert.equal(res.data.remainingRefundable, 0);
  }
});

test('allows partial refund and tracks remaining refundable', () => {
  const res = validateCancelledOrderRefund({
    status: 'Cancelled',
    amountPaid: 1500,
    alreadyRefunded: 500,
    requestedAmount: 400,
    method: 'Bank Transfer',
    referenceNumber: 'BPI-999',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.amount, 400);
    assert.equal(res.data.remainingRefundable, 600);
  }
});

test('rejects refund on non-Cancelled order', () => {
  const res = validateCancelledOrderRefund({
    status: 'Processing',
    amountPaid: 1500,
    alreadyRefunded: 0,
    requestedAmount: 500,
    method: 'GCash',
    referenceNumber: 'REF-1',
  });
  assert.equal(res.ok, false);
});

test('rejects refund exceeding remaining paid amount', () => {
  const res = validateCancelledOrderRefund({
    status: 'Cancelled',
    amountPaid: 1000,
    alreadyRefunded: 600,
    requestedAmount: 500,
    method: 'GCash',
    referenceNumber: 'REF-2',
  });
  assert.equal(res.ok, false);
});

test('rejects refund without reference number or invalid method', () => {
  assert.equal(
    validateCancelledOrderRefund({
      status: 'Cancelled',
      amountPaid: 1000,
      alreadyRefunded: 0,
      requestedAmount: 500,
      method: 'GCash',
      referenceNumber: '   ',
    }).ok,
    false,
  );
  assert.equal(
    validateCancelledOrderRefund({
      status: 'Cancelled',
      amountPaid: 1000,
      alreadyRefunded: 0,
      requestedAmount: 500,
      method: 'Crypto',
      referenceNumber: 'REF-3',
    }).ok,
    false,
  );
});

test('allows valid store credit cash-out and computes creditLeft', () => {
  const res = validateStoreCreditRefund({
    storeCredit: 850.5,
    requestedAmount: 500,
    method: 'Maya',
    referenceNumber: 'MAYA-77',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.amount, 500);
    assert.equal(res.data.creditLeft, 350.5);
  }
});

test('rejects store credit cash-out exceeding balance or zero balance', () => {
  assert.equal(
    validateStoreCreditRefund({
      storeCredit: 300,
      requestedAmount: 350,
      method: 'Cash',
      referenceNumber: 'CASH-1',
    }).ok,
    false,
  );
  assert.equal(
    validateStoreCreditRefund({
      storeCredit: 0,
      requestedAmount: 50,
      method: 'Cash',
      referenceNumber: 'CASH-2',
    }).ok,
    false,
  );
});

test('builds clear descriptions with optional note', () => {
  const d1 = buildCancelledOrderRefundDescription({
    orderNumber: 'ABC1234',
    customerName: 'Juan',
    method: 'GCash',
    referenceNumber: 'R1',
    note: 'Customer requested',
  });
  assert.match(d1, /#ABC1234/);
  assert.match(d1, /GCash Ref: R1/);
  assert.match(d1, /Customer requested/);

  const d2 = buildStoreCreditRefundDescription({
    customerName: 'Maria',
    method: 'Bank Transfer',
    referenceNumber: 'B2',
  });
  assert.match(d2, /Maria/);
  assert.match(d2, /Bank Transfer Ref: B2/);
});

test('blocks cancelled-order refund when alreadyCredited covers paid amount or alreadyHandled is true', () => {
  const creditedFull = validateCancelledOrderRefund({
    status: 'Cancelled',
    amountPaid: 1000,
    alreadyRefunded: 0,
    alreadyCredited: 1000,
    requestedAmount: 500,
    method: 'GCash',
    referenceNumber: 'REF-SC-1',
  });
  assert.equal(creditedFull.ok, false);

  const creditedPartial = validateCancelledOrderRefund({
    status: 'Cancelled',
    amountPaid: 1000,
    alreadyRefunded: 200,
    alreadyCredited: 300,
    requestedAmount: 500,
    method: 'GCash',
    referenceNumber: 'REF-SC-2',
  });
  assert.equal(creditedPartial.ok, true);
  if (creditedPartial.ok) {
    assert.equal(creditedPartial.data.remainingRefundable, 0);
  }

  const handled = validateCancelledOrderRefund({
    status: 'Cancelled',
    amountPaid: 1000,
    alreadyRefunded: 0,
    alreadyHandled: true,
    requestedAmount: 500,
    method: 'GCash',
    referenceNumber: 'REF-HANDLED-1',
  });
  assert.equal(handled.ok, false);
});

test('rejects sub-cent amounts (< 0.01) on both cancelled-order and store-credit refunds', () => {
  assert.equal(
    validateCancelledOrderRefund({
      status: 'Cancelled',
      amountPaid: 1000,
      alreadyRefunded: 0,
      requestedAmount: 0.001,
      method: 'GCash',
      referenceNumber: 'REF-SUB-1',
    }).ok,
    false,
  );
  assert.equal(
    validateStoreCreditRefund({
      storeCredit: 500,
      requestedAmount: 0.004,
      method: 'Cash',
      referenceNumber: 'CASH-SUB-1',
    }).ok,
    false,
  );
});

test('isExcludedFromOperatingExpenses excludes non-op refund/COGS categories only', () => {
  assert.equal(isExcludedFromOperatingExpenses('Cost of Goods Sold'), true);
  assert.equal(isExcludedFromOperatingExpenses('Customer Refund (returned order)'), true);
  assert.equal(isExcludedFromOperatingExpenses('Customer Store Credit Liability'), true);
  assert.equal(isExcludedFromOperatingExpenses('Customer Refund (cancelled order)'), true);
  assert.equal(isExcludedFromOperatingExpenses('Customer Refund (store credit cash-out)'), true);
  assert.equal(isExcludedFromOperatingExpenses('Customer Refund'), false);
  assert.equal(isExcludedFromOperatingExpenses('Customer Refund (store credit)'), false);
  assert.equal(isExcludedFromOperatingExpenses('Shipping Fee'), false);
});

console.log(`All ${passed} refund-rules tests passed.`);
