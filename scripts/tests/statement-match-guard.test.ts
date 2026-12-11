import assert from 'node:assert/strict';
import {
  checkStatementAmountMatch,
  computeRecordedTotalForPayment,
  planMismatchSettlement,
} from '../../src/lib/services/payments/statement-match-guard';

// 1. Standalone exact match
{
  const rec = computeRecordedTotalForPayment({ amount: 3000, transfer_id: null }, new Map());
  assert.equal(rec, 3000);
  const res = checkStatementAmountMatch({ statementAmount: 3000, recordedTotal: rec });
  assert.equal(res.ok, true);
  assert.equal(res.diff, 0);
  assert.equal(res.reason, null);
}

// 2. Within ±₱1 tolerance (3001 vs 3000, 2999 vs 3000)
{
  const resPlus = checkStatementAmountMatch({ statementAmount: 3001, recordedTotal: 3000 });
  assert.equal(resPlus.ok, true);

  const resMinus = checkStatementAmountMatch({ statementAmount: 2999, recordedTotal: 3000 });
  assert.equal(resMinus.ok, true);
}

// 3. Under-logged excess blocked (₱3,000.00 transfer logged as ₱2,443.65)
{
  const rec = computeRecordedTotalForPayment({ amount: 2443.65, transfer_id: null }, new Map());
  assert.equal(rec, 2443.65);
  const res = checkStatementAmountMatch({ statementAmount: 3000, recordedTotal: rec });
  assert.equal(res.ok, false);
  assert.equal(res.diff, 556.35);
  assert.ok(res.reason?.includes('556.35'));
  assert.ok(res.reason?.includes('extra unaccounted'));
}

// 4. Over-logged blocked (statement ₱2,400 vs logged ₱3,000)
{
  const res = checkStatementAmountMatch({ statementAmount: 2400, recordedTotal: 3000 });
  assert.equal(res.ok, false);
  assert.equal(res.diff, -600);
  assert.ok(res.reason?.includes('over-logged'));
}

// 5. Multi-order transfer_id sum exact match allowed
{
  const totals = new Map<string, number>([['t1', 1845]]);
  const rec = computeRecordedTotalForPayment({ amount: 1280, transfer_id: 't1' }, totals);
  assert.equal(rec, 1845);
  const res = checkStatementAmountMatch({ statementAmount: 1845, recordedTotal: rec });
  assert.equal(res.ok, true);
}

// 6. Multi-order transfer_id still under-logged blocked (₱1,845 transfer, ₱1,280 logged)
{
  const totals = new Map<string, number>([['t1', 1280]]);
  const rec = computeRecordedTotalForPayment({ amount: 1280, transfer_id: 't1' }, totals);
  assert.equal(rec, 1280);
  const res = checkStatementAmountMatch({ statementAmount: 1845, recordedTotal: rec });
  assert.equal(res.ok, false);
  assert.equal(res.diff, 565);
}

// 7. null / undefined / 0 statementAmount passes through
{
  assert.equal(checkStatementAmountMatch({ statementAmount: null, recordedTotal: 1000 }).ok, true);
  assert.equal(checkStatementAmountMatch({ statementAmount: undefined, recordedTotal: 1000 }).ok, true);
  assert.equal(checkStatementAmountMatch({ statementAmount: 0, recordedTotal: 1000 }).ok, true);
}

console.log('statement-match-guard tests passed (7/7)');

// 8. Mismatch settlement rules
{
  const base = { statementAmount: 3000, recordedSum: 2443.65, pendingPaymentIds: ['p1', 'p2'] };

  const add = planMismatchSettlement({ ...base, resolution: 'add_difference', addToPaymentId: 'p1' });
  assert.equal(add.ok, true);
  assert.equal(add.diff, 556.35);
  assert.equal(add.ok && add.action, 'add_difference');

  // must pick one of the pending payments
  assert.equal(planMismatchSettlement({ ...base, resolution: 'add_difference', addToPaymentId: 'x' }).ok, false);
  assert.equal(planMismatchSettlement({ ...base, resolution: 'add_difference' }).ok, false);

  // over-logged: nothing to add, reason only
  const over = { statementAmount: 2400, recordedSum: 3000, pendingPaymentIds: ['p1'] };
  assert.equal(planMismatchSettlement({ ...over, resolution: 'add_difference', addToPaymentId: 'p1' }).ok, false);
  assert.equal(planMismatchSettlement({ ...over, resolution: 'verify_with_reason', reason: 'ok' }).ok, false);
  const withReason = planMismatchSettlement({ ...over, resolution: 'verify_with_reason', reason: 'Remittance fee taken by sender' });
  assert.equal(withReason.ok && withReason.action, 'verify_with_reason');

  // already fixed since the upload: plain verify, no reason needed
  const fixed = planMismatchSettlement({ statementAmount: 1845, recordedSum: 1845, pendingPaymentIds: ['p1'], resolution: 'verify_with_reason' });
  assert.equal(fixed.ok && fixed.action, 'verify');

  // nothing pending
  assert.equal(planMismatchSettlement({ ...base, pendingPaymentIds: [], resolution: 'verify_with_reason', reason: 'whatever reason' }).ok, false);
}

console.log('mismatch settlement tests passed');
