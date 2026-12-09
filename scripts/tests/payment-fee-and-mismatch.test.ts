import assert from 'node:assert/strict';
import {
  detectReceiptAmountMismatch,
  formatFeeNoteTag,
  paymentRejectionOrderDelta,
  resolveEffectiveFee,
} from '../../src/lib/payments/payment-fee-rules';
import { paymentEffect } from '../../src/lib/services/payments/order-payment-rules';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check('detectReceiptAmountMismatch: exact or within ±₱1 is none', () => {
  assert.equal(detectReceiptAmountMismatch(1520, 1520).status, 'none');
  assert.equal(detectReceiptAmountMismatch(1520, 1521).status, 'none');
  assert.equal(detectReceiptAmountMismatch(1520, null).status, 'none');
});

check('detectReceiptAmountMismatch: entered less than screenshot flags entered_less with diff', () => {
  const res = detectReceiptAmountMismatch(1520, 2319);
  assert.equal(res.status, 'entered_less');
  assert.equal(res.diff, 799);
});

check('detectReceiptAmountMismatch: entered more than screenshot flags entered_more with diff', () => {
  const res = detectReceiptAmountMismatch(500, 455);
  assert.equal(res.status, 'entered_more');
  assert.equal(res.diff, 45);
});

check('resolveEffectiveFee: overpayment defaults to store_credit with no fee', () => {
  assert.deepEqual(
    resolveEffectiveFee({
      amount: 918,
      balanceDue: 309.2,
      isSplit: false,
      excessDisposition: 'store_credit',
      partialFeeEnabled: false,
      partialFeeType: 'late_penalty',
      partialFeeAmount: 0,
    }),
    { feeType: null, feeAmount: 0, principalAmount: 918, expectedStoreCredit: 608.8 },
  );
});

check('resolveEffectiveFee: overpayment marked as shipping_fee or late_penalty produces ₱0 store credit', () => {
  assert.deepEqual(
    resolveEffectiveFee({
      amount: 455,
      balanceDue: 405,
      isSplit: false,
      excessDisposition: 'late_penalty',
      partialFeeEnabled: false,
      partialFeeType: 'late_penalty',
      partialFeeAmount: 0,
    }),
    { feeType: 'late_penalty', feeAmount: 50, principalAmount: 405, expectedStoreCredit: 0 },
  );
});

check('resolveEffectiveFee: partial installment + late_penalty separates fee from principal', () => {
  assert.deepEqual(
    resolveEffectiveFee({
      amount: 490,
      balanceDue: 880,
      isSplit: false,
      excessDisposition: 'store_credit',
      partialFeeEnabled: true,
      partialFeeType: 'late_penalty',
      partialFeeAmount: 50,
    }),
    { feeType: 'late_penalty', feeAmount: 50, principalAmount: 440, expectedStoreCredit: 0 },
  );
});

check('paymentEffect: shipping_fee increases order shipping_fee & total_amount, keeps balance 0 and overpayment 0', () => {
  const res = paymentEffect(
    { amount_paid: 6603, total_amount: 8204.23, shipping_fee: 0, status: 'Picked (with issue)' },
    2319,
    'GCash',
    { feeType: 'shipping_fee', feeAmount: 717.77 },
  );
  assert.equal(res.newShippingFee, 717.77);
  assert.equal(res.newTotalAmount, 8922);
  assert.equal(res.newAmountPaid, 8922);
  assert.equal(res.newBalanceDue, 0);
  assert.equal(res.overpayment, 0);
});

check('paymentEffect: late_penalty on partial installment only applies principal to amount_paid', () => {
  const res = paymentEffect(
    { amount_paid: 440, total_amount: 1320, status: 'Pending' },
    490,
    'GCash',
    { feeType: 'late_penalty', feeAmount: 50 },
  );
  assert.equal(res.newAmountPaid, 880);
  assert.equal(res.newBalanceDue, 440);
  assert.equal(res.overpayment, 0);
});

check('paymentRejectionOrderDelta: reverses fee_type cleanly without bogus store credit', () => {
  assert.deepEqual(
    paymentRejectionOrderDelta({ amount: 455, fee_type: 'late_penalty', fee_amount: 50 }),
    { paidDelta: 405, shippingFeeDelta: 0, madeCredit: false },
  );
  assert.deepEqual(
    paymentRejectionOrderDelta({ amount: 2319, fee_type: 'shipping_fee', fee_amount: 717.77 }),
    { paidDelta: 2319, shippingFeeDelta: 717.77, madeCredit: false },
  );
  assert.deepEqual(
    paymentRejectionOrderDelta({ amount: 918, notes: 'normal payment' }),
    { paidDelta: 918, shippingFeeDelta: 0, madeCredit: true },
  );
});

check('formatFeeNoteTag formats each fee type', () => {
  assert.equal(formatFeeNoteTag('shipping_fee', 717.77), '[Shipping fee: ₱717.77]');
  assert.equal(formatFeeNoteTag('late_penalty', 50), '[Late penalty: ₱50.00]');
  assert.equal(formatFeeNoteTag('tip', 20), '[Tip / Keep the change: ₱20.00]');
  assert.equal(formatFeeNoteTag(null, 50), '');
});

console.log(`\nAll ${passed} payment fee and mismatch tests passed.`);
