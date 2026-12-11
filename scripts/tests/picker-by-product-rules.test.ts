/**
 * Picker → Find by product rules (no database).
 * Run: npx tsx scripts/tests/picker-by-product-rules.test.ts
 */
import assert from 'node:assert/strict';
import {
  classifyOrderForProduct,
  compareFinishPriority,
  isEligibleOrder,
  sameExpected,
  type ClassifyInput,
  type ClassifyLine,
} from '@/lib/inventory/pick-eligibility';

const P = 'wok-34';
const line = (id: string, productId: string | null, quantity: number, extra: Partial<ClassifyLine> = {}): ClassifyLine => ({
  id, productId, quantity, isPacked: false, components: [], ...extra,
});
const order = (status: string, pay: Partial<ClassifyInput['order']> = {}) => ({
  id: 'o1', status, payment_method: 'COD', total_amount: 1000, subtotal: 990, total_discount: 0, amount_paid: 0, balance_due: 1000, ...pay,
});
const run = (i: Partial<ClassifyInput> & Pick<ClassifyInput, 'order'>) =>
  classifyOrderForProduct({ lines: [], issues: [], productId: P, ...i });

// 1. Processing, one line of this product → one tap, expects that line and qty.
{
  const r = run({ order: order('Processing'), lines: [line('l1', P, 3)] });
  assert.equal(r?.kind, 'finish_now');
  assert.equal(r?.need, 3);
  assert.deepEqual(r?.expected, { status: 'Processing', lineIds: ['l1'], qty: 3, issueIds: [] });
}

// 2. Two lines, a set line, a part-only note line, an open issue → Open in Picker.
{
  assert.equal(run({ order: order('Processing'), lines: [line('l1', P, 1), line('l2', 'lid', 1)] })?.kind, 'open_in_picker');
  const set = run({ order: order('Processing'), lines: [line('l1', 'wok-set', 2, { components: [{ componentId: P, qtyPerBundle: 1 }, { componentId: 'lid', qtyPerBundle: 1 }] })] });
  assert.equal(set?.kind, 'open_in_picker');
  assert.equal(set?.need, 2, 'a set line needs its parts');
  assert.equal(run({ order: order('Processing'), lines: [line('l1', P, 1), line('l2', null, 1)] })?.kind, 'open_in_picker');
  assert.equal(run({ order: order('Processing'), lines: [line('l1', P, 1)], issues: [{ id: 'i1', productId: null, outOfStockQty: null }] })?.kind, 'open_in_picker');
}

// 3. Not on the order / already packed → null.
{
  assert.equal(run({ order: order('Processing'), lines: [line('l1', 'lid', 1)] }), null);
  assert.equal(run({ order: order('Processing'), lines: [line('l1', P, 1, { isPacked: true })] }), null);
}

// 4. Picked (with issue): only missing item → one tap; other items missing → Picker; picked already → null.
{
  const r = run({ order: order('Picked (with issue)'), issues: [{ id: 'i2', productId: P, outOfStockQty: 2 }] });
  assert.equal(r?.kind, 'finish_now');
  assert.deepEqual(r?.expected, { status: 'Picked (with issue)', lineIds: [], qty: 2, issueIds: ['i2'] });
  const zero = run({ order: order('Picked (with issue)'), issues: [{ id: 'i2', productId: P, outOfStockQty: 0 }] });
  assert.equal(zero?.need, 1, 'an open report of 0 counts as 1 (shelf_order_targets)');
  assert.equal(run({ order: order('Picked (with issue)'), issues: [{ id: 'i2', productId: P, outOfStockQty: 1 }, { id: 'i3', productId: 'lid', outOfStockQty: 1 }] })?.kind, 'open_in_picker');
  assert.equal(run({ order: order('Picked (with issue)'), issues: [{ id: 'i2', productId: P, outOfStockQty: 1 }, { id: 'i4', productId: null, outOfStockQty: null }] })?.kind, 'open_in_picker');
  assert.equal(run({ order: order('Picked (with issue)'), lines: [line('l1', P, 1)], issues: [{ id: 'i3', productId: 'lid', outOfStockQty: 1 }] }), null);
}

// 5. Lay-away: 85% paid → not ready; items paid with only the ₱28 insurance left → ready.
{
  const r = run({ order: order('Processing', { payment_method: 'Lay-away', amount_paid: 850, balance_due: 150 }), lines: [line('l1', P, 1)] });
  assert.equal(r?.kind, 'not_ready');
  assert.equal(r?.reason, 'Lay-away · 85% paid (picked from 90%)');
  const ins = order('Processing', { payment_method: 'Lay-away', total_amount: 1018, subtotal: 990, amount_paid: 990, balance_due: 28 });
  assert.equal(isEligibleOrder(ins), true);
  assert.equal(run({ order: ins, lines: [line('l1', P, 1)] })?.kind, 'finish_now');
}

// 6. Ship later and an unanswered "Don't pick yet" → not ready, with the reason.
{
  const later = run({ order: order('Processing'), lines: [line('l1', P, 1)], shipLater: { shipOn: '2026-12-20', pickFrom: '2026-12-17' } });
  assert.equal(later?.kind, 'not_ready');
  assert.equal(later?.reason, 'Ships 2026-12-20 (pick from 2026-12-17)');
  const asked = run({ order: order('Processing'), lines: [line('l1', P, 1)], askedSales: { label: 'Reserved / later date' } });
  assert.equal(asked?.reason, "Don't pick yet: Reserved / later date (waiting for sales)");
}

// 7. Statuses that can't be picked yet.
{
  for (const s of ['Pending Payment', 'Waiting for Stock', 'On-Hold']) {
    assert.equal(run({ order: order(s), lines: [line('l1', P, 1)] })?.kind, 'not_ready', s);
  }
}

// 8. Order of the list: Send today, then OK to ship / Urgent, then paid, then oldest.
{
  const k = (id: string, x: Partial<Parameters<typeof compareFinishPriority>[0]>) =>
    ({ id, sendToday: false, okToShip: false, urgent: false, paid: false, orderDate: '2026-12-01', ...x });
  const list = [
    k('old-unpaid', { orderDate: '2026-11-01' }),
    k('paid-new', { paid: true, orderDate: '2026-12-10' }),
    k('urgent', { urgent: true, orderDate: '2026-12-11' }),
    k('send', { sendToday: true, orderDate: '2026-12-12' }),
    k('ok', { okToShip: true, orderDate: '2026-12-05' }),
  ].sort(compareFinishPriority).map((x) => x.id);
  assert.deepEqual(list, ['send', 'ok', 'urgent', 'paid-new', 'old-unpaid']);
}

// 9. The Finish check notices a changed qty or line.
{
  const e = { status: 'Processing', lineIds: ['l1'], qty: 2, issueIds: [] };
  assert.equal(sameExpected(e, { ...e }), true);
  assert.equal(sameExpected(e, { ...e, qty: 3 }), false);
  assert.equal(sameExpected(e, { ...e, lineIds: ['l9'] }), false);
  assert.equal(sameExpected(e, { ...e, status: 'Picked' }), false);
}

console.log('picker-by-product-rules: all passed');
