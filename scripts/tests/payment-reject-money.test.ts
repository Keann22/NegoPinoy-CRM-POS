import assert from 'node:assert/strict';
import { paidChange, storeCreditMethodDelta } from '../../src/lib/services/payments/payment-reject-money';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check('Reject ₱500 on a paid ₱1,000 order: paid 500, owes 500, no credit', () => {
  assert.deepEqual(paidChange({ total_amount: 1000, amount_paid: 1000 }, -500), {
    newPaid: 500, newBalance: 500, creditChange: 0,
  });
});

check('Reject ₱300 that had made ₱200 credit: credit taken back, owes 100', () => {
  assert.deepEqual(paidChange({ total_amount: 1000, amount_paid: 1200 }, -300), {
    newPaid: 900, newBalance: 100, creditChange: -200,
  });
});

check('Restore the same ₱300: credit given back', () => {
  assert.deepEqual(paidChange({ total_amount: 1000, amount_paid: 900 }, 300), {
    newPaid: 1200, newBalance: 0, creditChange: 200,
  });
});

check('Tip payment never made credit, so none is taken back', () => {
  assert.equal(paidChange({ total_amount: 1000, amount_paid: 1200 }, -300, false).creditChange, 0);
});

check('Paid never goes below zero', () => {
  assert.equal(paidChange({ total_amount: 1000, amount_paid: 100 }, -500).newPaid, 0);
});

check('Lay-away part payment: reject ₱460 of ₱920 paid on ₱2,300', () => {
  assert.deepEqual(paidChange({ total_amount: 2300, amount_paid: 920 }, -460), {
    newPaid: 460, newBalance: 1840, creditChange: 0,
  });
});

check('Rejecting a Store Credit payment restores the credit (+amount)', () => {
  assert.equal(storeCreditMethodDelta('Store Credit', -583.67), 583.67);
});

check('Restoring a Store Credit payment takes the credit back (-amount)', () => {
  assert.equal(storeCreditMethodDelta('Store Credit', 583.67), -583.67);
});

check('Non-Store-Credit method has 0 direct method credit delta', () => {
  assert.equal(storeCreditMethodDelta('GCash', -500), 0);
});

console.log(`\nAll ${passed} payment reject money tests passed.`);
