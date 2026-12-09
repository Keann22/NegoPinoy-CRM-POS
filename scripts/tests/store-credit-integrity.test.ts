import assert from 'node:assert/strict';
import { computeEditOrderMoney } from '../../src/lib/services/orders/order-edit-money';
import { paymentEffect } from '../../src/lib/services/payments/order-payment-rules';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check('Normal edit with no prior overpayment', () => {
  const res = computeEditOrderMoney({
    subtotal: 2000,
    totalDiscount: 0,
    insuranceFee: 20,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: 2525,
    oldPaid: 1000,
  });
  assert.deepEqual(res, {
    beforeCredit: 2020,
    creditUsed: 0,
    creditReturned: 0,
    totalAmount: 2020,
    effectivePaid: 1000,
    newAmountPaid: 1000,
    balanceDue: 1020,
    overpayment: 0,
  });
});

check('Item removed below what was paid: credits exact delta and caps amountPaid', () => {
  const res = computeEditOrderMoney({
    subtotal: 700,
    totalDiscount: 0,
    insuranceFee: 0,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: 1000,
    oldPaid: 1000,
  });
  assert.equal(res.totalAmount, 700);
  assert.equal(res.effectivePaid, 1000);
  assert.equal(res.overpayment, 300);
  assert.equal(res.newAmountPaid, 700);
  assert.equal(res.balanceDue, 0);
});

check('Repeat edit / double-click on already-overpaid order gives 0 new credit and caps amountPaid', () => {
  const res = computeEditOrderMoney({
    subtotal: 700,
    totalDiscount: 0,
    insuranceFee: 0,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: 700,
    oldPaid: 1200, // e.g., ₱500 overpayment was already moved to store credit by Log Payment
  });
  assert.equal(res.effectivePaid, 700);
  assert.equal(res.overpayment, 0);
  assert.equal(res.newAmountPaid, 700);
  assert.equal(res.balanceDue, 0);
});

check('Elvis #DB7B0DC Dec 5 + Dec 7 + Dec 9 exact sequence: never re-credits ₱6,381.07', () => {
  // Dec 5: #DB7B0DC had oldTotal=7676, oldPaid=14057.07 (₱6,381.07 already in store credit from Nov 9).
  // Jessa removed 2 storage boxes (₱1,111.00) -> new subtotal=6500, ins=65, total=6565.
  const dec5 = computeEditOrderMoney({
    subtotal: 6500,
    totalDiscount: 0,
    insuranceFee: 65,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: 7676,
    oldPaid: 14057.07,
  });
  assert.equal(dec5.overpayment, 1111); // ONLY the ₱1,111.00 from removed boxes, NOT ₱7,492.07!
  assert.equal(dec5.newAmountPaid, 6565);
  assert.equal(dec5.balanceDue, 0);

  // Dec 7: Jessa re-added the 2 storage boxes -> total=7676.
  // Because newAmountPaid was capped at 6565, customer now owes ₱1,111.00 (no free ₱6,381.07!).
  const dec7 = computeEditOrderMoney({
    subtotal: 7600,
    totalDiscount: 0,
    insuranceFee: 76,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: dec5.totalAmount,
    oldPaid: dec5.newAmountPaid,
  });
  assert.equal(dec7.overpayment, 0);
  assert.equal(dec7.newAmountPaid, 6565);
  assert.equal(dec7.balanceDue, 1111);

  // Dec 9: Jessa added 5 items -> subtotal=16100, ins=161, total=16261.
  const dec9 = computeEditOrderMoney({
    subtotal: 16100,
    totalDiscount: 0,
    insuranceFee: 161,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: dec7.totalAmount,
    oldPaid: dec7.newAmountPaid,
  });
  assert.equal(dec9.overpayment, 0);
  assert.equal(dec9.newAmountPaid, 6565);
  assert.equal(dec9.balanceDue, 9696);
});

check('Legacy creditApplied order edited below its used credit returns unused credit', () => {
  const res = computeEditOrderMoney({
    subtotal: 1000,
    totalDiscount: 0,
    insuranceFee: 10,
    shippingFee: 0,
    creditApplied: 4398.55,
    oldTotal: 1398.85,
    oldPaid: 1398.85,
  });
  assert.equal(res.creditUsed, 1010);
  assert.equal(res.creditReturned, 3388.55);
  assert.equal(res.totalAmount, 0);
  assert.equal(res.overpayment, 1398.85);
  assert.equal(res.newAmountPaid, 0);
});

check('Tip-overpaid order edited at same total does not turn tip into store credit', () => {
  const res = computeEditOrderMoney({
    subtotal: 1000,
    totalDiscount: 0,
    insuranceFee: 0,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: 1000,
    oldPaid: 1200,
  });
  assert.equal(res.overpayment, 0);
  assert.equal(res.newAmountPaid, 1000);
});

check('Float rounding on edit order', () => {
  const res = computeEditOrderMoney({
    subtotal: 3016.87,
    totalDiscount: 0,
    insuranceFee: 0,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: 3307.00,
    oldPaid: 3307.00,
  });
  assert.equal(res.overpayment, 290.13);
  assert.equal(res.newAmountPaid, 3016.87);
});

check('paymentEffect rounds to 2 decimals and only counts incremental overpayment', () => {
  const first = paymentEffect({ total_amount: 1010.1, amount_paid: 0, status: 'Processing' }, 1200, 'GCash');
  assert.equal(first.newAmountPaid, 1200);
  assert.equal(first.newBalanceDue, 0);
  assert.equal(first.overpayment, 189.9);

  const second = paymentEffect({ total_amount: 1010.1, amount_paid: 1200, status: 'Processing' }, 50.15, 'GCash');
  assert.equal(second.newAmountPaid, 1250.15);
  assert.equal(second.overpayment, 50.15);
});

check('Editing a cancelled paid order never credits its payment again', () => {
  // Elvis #F0315A8 shape: cancelled, paid 3898.60 against 2787.60; an edit lowers the total.
  const res = computeEditOrderMoney({
    subtotal: 2287.6,
    totalDiscount: 0,
    insuranceFee: 0,
    shippingFee: 0,
    creditApplied: 0,
    oldTotal: 2787.6,
    oldPaid: 3898.6,
    oldStatus: 'Cancelled',
  });
  assert.equal(res.overpayment, 0);
  assert.equal(res.newAmountPaid, 3898.6);
  assert.equal(res.balanceDue, 0);
});

console.log(`\nAll ${passed} store credit integrity tests passed.`);
