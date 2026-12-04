import assert from 'node:assert/strict';
import { allocateShelf, allocateShelfUnits, type CoverageOrder } from '@/lib/priority/shelf-coverage';
import type { MissingItem } from '@/lib/priority/priority-rules';
import { markOsBackOnShelf } from '@/lib/services/priority-shelf-service';
import { attachShelfStockToMissing, summarizeOrderIssueStep } from '@/lib/services/order-priority-status-service';

/**
 * OS items back on the shelf (owner, 2026-12-04): a Picked (with issue) order's
 * OS items are each covered on their own, paid first then oldest; orders not
 * picked yet stay all-or-nothing.
 * Run: npx tsx scripts/tests/shelf-coverage-units.test.ts
 */

const NOW = new Date('2026-12-04T07:00:00.000Z');
const needs = (entries: [string, number][]) => new Map(entries);

{
  const shelf = new Map([['A', 3], ['B', 0], ['WOK', 1], ['LID', 0]]);
  const orders: CoverageOrder[] = [
    // Paid Picked (with issue): A is on the shelf, B isn't.
    { id: 'P1', paid: true, orderDate: '2026-11-01', needs: needs([['A', 2], ['B', 1]]),
      units: [{ key: 'A', needs: needs([['A', 2]]) }, { key: 'B', needs: needs([['B', 1]]) }] },
    // Not picked yet, unpaid, older than P3: all of it is on the shelf.
    { id: 'U2', paid: false, orderDate: '2026-11-02', needs: needs([['A', 1]]) },
    // Picked (with issue), newest: the last A went to U2; the set needs a lid too.
    { id: 'P3', paid: false, orderDate: '2026-11-03', needs: needs([['A', 1], ['WOK', 1], ['LID', 1]]),
      units: [{ key: 'A', needs: needs([['A', 1]]) }, { key: 'SET', needs: needs([['WOK', 1], ['LID', 1]]) }] },
    // Not picked yet: needs A (none left) and WOK (still 1): takes nothing.
    { id: 'U4', paid: false, orderDate: '2026-11-04', needs: needs([['A', 1], ['WOK', 1]]) },
    // Not picked yet: WOK only, still on the shelf because U4 took nothing.
    { id: 'U5', paid: false, orderDate: '2026-11-05', needs: needs([['WOK', 1]]) },
  ];
  const { short, coveredUnits } = allocateShelfUnits(orders, (id) => shelf.get(id) ?? 0, () => 0);

  assert.deepEqual(coveredUnits.get('P1'), ['A']);
  assert.deepEqual(short.get('P1')?.map((s) => [s.productId, s.qty]), [['B', 1]]);
  assert.equal(short.has('U2'), false, 'U2 is fully covered');
  assert.equal(coveredUnits.has('P3'), false, 'P3 gets neither its A nor the set');
  assert.deepEqual(short.get('P3')?.map((s) => [s.productId, s.qty]).sort(), [['A', 1], ['LID', 1]]);
  assert.ok(short.has('U4'), 'U4 is short of A');
  assert.equal(short.has('U5'), false, 'an order that is short anyway leaves the wok for U5');

  // The old entry point gives the same shortages.
  const legacy = allocateShelf(orders, (id) => shelf.get(id) ?? 0, () => 0);
  assert.deepEqual(Array.from(legacy.keys()).sort(), Array.from(short.keys()).sort());
}

{
  // Orders without units stay all-or-nothing, as before.
  const shelf = new Map([['A', 1], ['B', 5]]);
  const { short, coveredUnits } = allocateShelfUnits(
    [{ id: 'X', paid: true, orderDate: '2026-11-01', needs: needs([['A', 2], ['B', 1]]) },
     { id: 'Y', paid: false, orderDate: '2026-11-02', needs: needs([['B', 5]]) }],
    (id) => shelf.get(id) ?? 0, () => 0);
  assert.deepEqual(short.get('X')?.map((s) => s.productId), ['A']);
  assert.equal(short.has('Y'), false, 'X took no B because it is short of A');
  assert.equal(coveredUnits.size, 0);
}

function item(productId: string, state: MissingItem['state'], since = '2026-11-20T00:00:00.000Z'): MissingItem {
  return { productId, name: productId, qty: 1, state, since, eta: state === 'in_transit' ? '2026-12-10T00:00:00.000Z' : null, stageLabel: null, decision: null };
}

{
  const missing = [
    item('decide-old', 'decide', '2026-08-04T00:00:00.000Z'),
    item('buy', 'buy'),
    item('remove', 'remove_item'),
    item('transit', 'in_transit'),
    item('not-covered', 'buy'),
  ];
  const covered = new Set(['decide-old', 'buy', 'remove', 'transit']);
  const raised = new Map([['decide-old', '2026-12-03T02:00:00.000Z'], ['buy', '2026-11-01T00:00:00.000Z']]);
  const out = markOsBackOnShelf(missing, covered, raised);
  const by = new Map(out.map((m) => [m.productId, m]));

  assert.equal(by.get('decide-old')?.state, 'on_shelf');
  assert.equal(by.get('decide-old')?.since, '2026-12-03T02:00:00.000Z', 'due from when the shelf went up');
  assert.equal(by.get('buy')?.state, 'on_shelf');
  assert.equal(by.get('buy')?.since, '2026-11-20T00:00:00.000Z', 'already on the shelf at the OS report');
  assert.equal(by.get('remove')?.state, 'remove_item', 'a remove decision stays with sales');
  assert.equal(by.get('transit')?.state, 'on_shelf');
  assert.equal(by.get('transit')?.eta, null);
  assert.equal(by.get('not-covered')?.state, 'buy');

  // The warehouse re-picks before the buyer buys; sales decisions still come first.
  const step = summarizeOrderIssueStep('Picked (with issue)', out.filter((m) => m.productId !== 'remove'), null, '2026-11-01', NOW);
  assert.equal(step.step, 'on_shelf');
  assert.equal(step.owner, 'warehouse');
  assert.equal(step.dueAt, '2026-11-21T00:00:00.000Z');
  assert.equal(summarizeOrderIssueStep('Picked (with issue)', out, null, '2026-11-01', NOW).step, 'remove_item');

  const enriched = attachShelfStockToMissing(out, new Map([['decide-old', 4], ['not-covered', 9]]), true);
  const e = new Map(enriched.map((m) => [m.productId, m]));
  assert.equal(e.get('decide-old')?.shelfForOthers, false);
  assert.equal(e.get('not-covered')?.shelfForOthers, true, 'shelf has 9 but paid/older orders get them');
  assert.equal(attachShelfStockToMissing(out, new Map([['not-covered', 9]]))[4].shelfForOthers, false, 'not shared out: no claim');
}

console.log('shelf-coverage-units.test.ts: all assertions passed');
