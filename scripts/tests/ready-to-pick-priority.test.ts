import assert from 'node:assert/strict';
import {
  compareReadyToPickPriority,
  isPriorityPickOrder,
  isRushPickOrder,
  readyToPickLayerOf,
  type ReadyToPickPriorityFields,
} from '@/lib/inventory/ready-to-pick-priority';
import { rankOrder, type PriorityOrderInput } from '@/lib/priority/priority-rules';

const NOW = new Date('2026-12-12T03:45:00.000Z');

function pickOrder(overrides: Partial<ReadyToPickPriorityFields> & { id: string }): ReadyToPickPriorityFields {
  return {
    orderDate: '2026-12-01T00:00:00.000Z',
    sendToday: null,
    urgent: null,
    okToShip: null,
    isPaid: false,
    ...overrides,
  };
}

function priorityInput(overrides: Partial<PriorityOrderInput> & { id: string; status: string }): PriorityOrderInput {
  return {
    paymentMethod: 'GCash',
    totalAmount: 1000,
    amountPaid: 1000,
    balanceDue: 0,
    orderDate: '2026-12-10T00:00:00.000Z',
    packedAt: null,
    lastActivityAt: '2026-12-11T00:00:00.000Z',
    salesPersonName: null,
    customerName: 'Test Customer',
    paidAt: '2026-12-10T00:00:00.000Z',
    missing: [],
    osRounds: 0,
    followUps: 0,
    lastFollowUp: null,
    hold: null,
    shipHold: null,
    otherOpenOrders: [],
    recentNotes: [],
    noteCount: 0,
    itemCount: 1,
    mayBeOs: [],
    readyCount: 1,
    urgent: null,
    reserved: null,
    okToShip: null,
    sendToday: null,
    sendTodayBlock: null,
    ...overrides,
  };
}

// 1. readyToPickLayerOf & helpers
{
  const sendToday = pickOrder({ id: '1', sendToday: { date: '2026-12-12', note: null, byName: null, at: '2026-12-12T01:00:00.000Z' } });
  const urgent = pickOrder({ id: '2', urgent: { note: null, byName: null, at: '2026-12-12T01:00:00.000Z' } });
  const okToShip = pickOrder({ id: '3', okToShip: { byName: null, at: '2026-12-12T01:00:00.000Z' } });
  const paid = pickOrder({ id: '4', isPaid: true });
  const other = pickOrder({ id: '5', isPaid: false });

  assert.equal(readyToPickLayerOf(sendToday), 0);
  assert.equal(readyToPickLayerOf(urgent), 1);
  assert.equal(readyToPickLayerOf(okToShip), 1);
  assert.equal(readyToPickLayerOf(paid), 2);
  assert.equal(readyToPickLayerOf(other), 3);

  assert.equal(isPriorityPickOrder(sendToday), true);
  assert.equal(isPriorityPickOrder(urgent), true);
  assert.equal(isPriorityPickOrder(okToShip), true);
  assert.equal(isPriorityPickOrder(paid), false);

  assert.equal(isRushPickOrder(sendToday), true);
  assert.equal(isRushPickOrder(urgent), true);
  assert.equal(isRushPickOrder(okToShip), false);
}

// 2. compareReadyToPickPriority: Send today > Urgent > OK to ship > Paid > Others; paid before unpaid in 0-1; oldest first; id tie-break
{
  const items = [
    pickOrder({ id: 'cod-old', orderDate: '2026-11-01T00:00:00.000Z', isPaid: false }),
    pickOrder({ id: 'paid-new', orderDate: '2026-12-05T00:00:00.000Z', isPaid: true }),
    pickOrder({ id: 'paid-old', orderDate: '2026-11-15T00:00:00.000Z', isPaid: true }),
    pickOrder({ id: 'ok-paid', orderDate: '2026-12-03T00:00:00.000Z', isPaid: true, okToShip: { byName: 'Sales', at: '2026-12-12T00:00:00.000Z' } }),
    pickOrder({ id: 'urg-cod', orderDate: '2026-11-01T00:00:00.000Z', isPaid: false, urgent: { note: null, byName: 'Sales', at: '2026-12-12T00:00:00.000Z' } }),
    pickOrder({ id: 'urg-paid', orderDate: '2026-12-02T00:00:00.000Z', isPaid: true, urgent: { note: null, byName: 'Sales', at: '2026-12-12T00:00:00.000Z' } }),
    pickOrder({ id: 'st-cod', orderDate: '2026-11-01T00:00:00.000Z', isPaid: false, sendToday: { date: '2026-12-12', note: null, byName: 'Sales', at: '2026-12-12T00:00:00.000Z' } }),
    pickOrder({ id: 'st-paid-b', orderDate: '2026-12-01T00:00:00.000Z', isPaid: true, sendToday: { date: '2026-12-12', note: null, byName: 'Sales', at: '2026-12-12T00:00:00.000Z' } }),
    pickOrder({ id: 'st-paid-a', orderDate: '2026-12-01T00:00:00.000Z', isPaid: true, sendToday: { date: '2026-12-12', note: null, byName: 'Sales', at: '2026-12-12T00:00:00.000Z' } }),
  ];

  const sorted = [...items].sort(compareReadyToPickPriority).map((x) => x.id);
  assert.deepEqual(sorted, [
    'st-paid-a',
    'st-paid-b',
    'st-cod',
    'urg-paid',
    'urg-cod',
    'ok-paid',
    'paid-old',
    'paid-new',
    'cod-old',
  ]);
}

// 3. rankOrder: Ready to pick vs Ready to pack split
{
  const proc = rankOrder(priorityInput({ id: 'p1', status: 'Processing' }), NOW);
  assert.equal(proc.group, 'ready_to_pick');
  assert.equal(proc.step, 'pick');
  assert.equal(proc.owner, 'warehouse');

  const picked = rankOrder(priorityInput({ id: 'p2', status: 'Picked' }), NOW);
  assert.equal(picked.group, 'ready');
  assert.equal(picked.step, 'pack');
  assert.equal(picked.owner, 'warehouse');

  const photo = rankOrder(priorityInput({ id: 'p3', status: 'Photo' }), NOW);
  assert.equal(photo.group, 'ready');
  assert.equal(photo.step, 'pack');

  const packed = rankOrder(priorityInput({ id: 'p4', status: 'Packed', packedAt: '2026-12-11T00:00:00.000Z' }), NOW);
  assert.equal(packed.group, 'ready');
  assert.equal(packed.step, 'book');

  const forShip = rankOrder(priorityInput({ id: 'p5', status: 'For Shipping', packedAt: '2026-12-11T00:00:00.000Z' }), NOW);
  assert.equal(forShip.group, 'ready');
  assert.equal(forShip.step, 'book');

  const pendingPay = rankOrder(priorityInput({ id: 'p6', status: 'Pending Payment' }), NOW);
  assert.equal(pendingPay.group, 'waiting');
  assert.equal(pendingPay.step, 'move_to_processing');
  assert.equal(pendingPay.owner, 'sales');

  const waitStock = rankOrder(priorityInput({ id: 'p7', status: 'Waiting for Stock' }), NOW);
  assert.equal(waitStock.group, 'waiting');
  assert.equal(waitStock.step, 'move_to_processing');
  assert.equal(waitStock.owner, 'sales');

  const procSendToday = rankOrder(
    priorityInput({
      id: 'p8',
      status: 'Processing',
      sendToday: { date: '2026-12-12', note: null, byName: 'Sales', at: '2026-12-12T00:00:00.000Z' },
    }),
    NOW
  );
  assert.equal(procSendToday.group, 'send_today');

  const procStale = rankOrder(
    priorityInput({
      id: 'p9',
      status: 'Processing',
      orderDate: '2026-10-01T00:00:00.000Z',
      paidAt: '2026-10-01T00:00:00.000Z',
      lastActivityAt: '2026-10-01T00:00:00.000Z',
    }),
    NOW
  );
  assert.equal(procStale.group, 'stale');

  const pwiOnShelf = rankOrder(
    priorityInput({
      id: 'p10',
      status: 'Picked (with issue)',
      missing: [
        {
          productId: 'item-1',
          name: 'Item 1',
          qty: 1,
          state: 'on_shelf',
          since: '2026-12-11T00:00:00.000Z',
          eta: null,
          stageLabel: null,
          decision: null,
        },
      ],
    }),
    NOW
  );
  assert.equal(pwiOnShelf.group, 'waiting');
  assert.equal(pwiOnShelf.step, 'on_shelf');

  // Processing with 0 items must not disappear into ready_to_pick
  const procEmpty = rankOrder(priorityInput({ id: 'p11', status: 'Processing', itemCount: 0 }), NOW);
  assert.equal(procEmpty.group, 'waiting');
  assert.equal(procEmpty.step, 'recheck');
  assert.equal(procEmpty.owner, 'warehouse');

  // Tomorrow's send-today mark (sendToday: null on ReadyToPickOrder) stays in its paid/other layer
  assert.equal(readyToPickLayerOf(pickOrder({ id: 'tomorrow-paid', isPaid: true, sendToday: null })), 2);
  assert.equal(readyToPickLayerOf(pickOrder({ id: 'tomorrow-cod', isPaid: false, sendToday: null })), 3);
}

console.log('ready-to-pick-priority.test.ts: all assertions passed');
