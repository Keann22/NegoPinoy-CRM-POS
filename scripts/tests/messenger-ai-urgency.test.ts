/**
 * Zero-DB, zero-LLM tests for the Messenger AI Copilot urgency rules (handover D5/D6).
 * Run: npx tsx scripts/tests/messenger-ai-urgency.test.ts
 */
import assert from 'node:assert/strict';
import {
  evaluateCopilotUrgency,
  isActionUrgentEligibleType,
  queueFilterKeyOf,
  ruleTypeForAction,
  sortByCopilotUrgency,
} from '../../src/lib/messenger-ai/urgency';
import type {
  CopilotActionPayload,
  CopilotOpenOrderOption,
  MessengerAiAction,
  MessengerAiActionType,
} from '../../src/types/messenger-ai.types';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function order(id: string, status: string, isPrinted = false): CopilotOpenOrderOption {
  return {
    id, shortId: `#${id.toUpperCase()}`, status, orderDate: '2026-12-01', paymentMethod: 'COD',
    totalAmount: 1000, balanceDue: 1000, isPrinted, itemsSummary: '1x Test item', items: [],
  };
}

let seq = 0;
function card(
  actionType: MessengerAiActionType,
  payload: CopilotActionPayload,
  opts: { confidence?: number; orders?: CopilotOpenOrderOption[]; createdAt?: string; chatExcerpt?: string } = {}
): MessengerAiAction {
  seq += 1;
  return {
    id: `a${seq}`, psid: 'psid-test', customerId: null, customerName: 'Juan', orderId: null,
    sourceLogIds: [], chatExcerpt: opts.chatExcerpt ?? 'test', attachmentUrl: null, actionType, executionMode: 'stage_confirm',
    confidence: opts.confidence ?? 0.9, ambiguousOrder: false, aiReasoning: '', summaryTaglish: '',
    draftReply: null, beforeSnapshot: {}, proposedPayload: payload, finalPayload: null,
    openOrdersSnapshot: opts.orders ?? [], status: 'pending_confirm', assigneeIds: [], assigneeName: null,
    verdict: null, errorCategory: null, diffFields: null, staffNote: null, appliedSummary: null,
    reviewedByName: null, reviewedAt: null, createdAt: opts.createdAt ?? '2026-12-04T01:00:00.000Z',
  };
}

const payment = (totalAmount: number, receiverVerified: boolean | null = null): CopilotActionPayload => ({
  kind: 'payment_proof', orderId: 'o1', totalAmount, paymentMethod: 'GCash', referenceNumber: null,
  receiverVerified, shares: [],
});
const cancel = (orderId: string | null): CopilotActionPayload => ({ kind: 'order_cancel', orderId, reason: 'test' });
const edit = (orderId: string | null, createNewOrder: boolean, items = 1): CopilotActionPayload => ({
  kind: 'order_edit_items', orderId, createNewOrder,
  items: Array.from({ length: items }, () => ({ op: 'add' as const, productName: 'Item', quantity: 1 })),
});
const hold = (orderId: string | null, withOrderIds: string[] = []): CopilotActionPayload => ({
  kind: 'order_hold_or_reschedule', orderId, holdKind: 'payment', shipVia: 'courier', checkOn: '2026-12-10',
  withOrderIds, note: '',
});
const damage: CopilotActionPayload = {
  kind: 'damage_or_complaint', orderId: 'o1', source: 'damage_report', reason: 'Damaged in transit',
  items: [], notes: '', attachPhoto: false,
};

const isUrgent = (a: MessengerAiAction) => evaluateCopilotUrgency(a).isUrgent;
const reasonOf = (a: MessengerAiAction) => evaluateCopilotUrgency(a).reason;

// payment_proof
check('Payment: receiver check failed is urgent even at low confidence', () => {
  assert.equal(reasonOf(card('payment_proof', payment(500, false), { confidence: 0.3 })), 'Receiver check warning');
});
check('Payment: amount read at 75%+ is urgent', () => {
  assert.equal(reasonOf(card('payment_proof', payment(500), { confidence: 0.75 })), 'Payment proof waiting');
});
check('Payment: below 75% is not urgent', () => {
  assert.equal(isUrgent(card('payment_proof', payment(500), { confidence: 0.74 })), false);
});
check('Payment: ₱0 amount is not urgent', () => {
  assert.equal(isUrgent(card('payment_proof', payment(0), { confidence: 0.95 })), false);
});

// order_cancel
for (const status of ['Picked', 'Photo', 'Packed', 'For Shipping']) {
  check(`Cancel: ${status} order is urgent at low confidence`, () => {
    const a = card('order_cancel', cancel('o1'), { confidence: 0.5, orders: [order('o1', status)] });
    assert.equal(reasonOf(a), 'Cancel on picked/packed order');
  });
}
check('Cancel: printed Processing order is urgent', () => {
  const a = card('order_cancel', cancel('o1'), { confidence: 0.5, orders: [order('o1', 'Processing', true)] });
  assert.equal(reasonOf(a), 'Cancel on picked/packed order');
});
check('Cancel: null orderId uses the only open order', () => {
  const a = card('order_cancel', cancel(null), { confidence: 0.5, orders: [order('o1', 'Packed')] });
  assert.equal(isUrgent(a), true);
});
check('Cancel: null orderId with 2 open orders does not guess', () => {
  const a = card('order_cancel', cancel(null), { confidence: 0.5, orders: [order('o1', 'Packed'), order('o2', 'Processing')] });
  assert.equal(isUrgent(a), false);
});
check('Cancel: 85%+ on Processing is urgent', () => {
  const a = card('order_cancel', cancel('o1'), { confidence: 0.85, orders: [order('o1', 'Processing')] });
  assert.equal(reasonOf(a), 'Customer asked to cancel');
});
check('Cancel: low confidence on Processing is not urgent', () => {
  const a = card('order_cancel', cancel('o1'), { confidence: 0.6, orders: [order('o1', 'Processing')] });
  assert.equal(isUrgent(a), false);
});

// order_edit_items: new order
check('New order: confirmed with name, phone, address and items is urgent', () => {
  assert.equal(
    reasonOf(
      card('order_edit_items', edit(null, true), {
        confidence: 0.8,
        chatExcerpt: 'Cge kuha ako\n09171234567\nBrgy San Jose, Quezon City',
      })
    ),
    'Confirmed order with details'
  );
});
check('New order: missing details is not urgent even at high confidence', () => {
  assert.equal(isUrgent(card('order_edit_items', edit(null, true), { confidence: 0.95 })), false);
});
check('New order: no items is not urgent', () => {
  assert.equal(isUrgent(card('order_edit_items', edit(null, true, 0), { confidence: 0.95 })), false);
});

// order_edit_items: edit
for (const status of ['Photo', 'Packed', 'For Shipping']) {
  check(`Edit: ${status} order is urgent`, () => {
    const a = card('order_edit_items', edit('o1', false), { confidence: 0.5, orders: [order('o1', status)] });
    assert.equal(reasonOf(a), 'Order change before shipping');
  });
}
check('Edit: printed order is urgent', () => {
  const a = card('order_edit_items', edit('o1', false), { orders: [order('o1', 'Processing', true)] });
  assert.equal(isUrgent(a), true);
});
for (const status of ['Processing', 'Picked']) {
  check(`Edit: ${status} (not printed) is not urgent`, () => {
    const a = card('order_edit_items', edit('o1', false), { confidence: 0.99, orders: [order('o1', status)] });
    assert.equal(isUrgent(a), false);
  });
}

// order_hold_or_reschedule
for (const status of ['Photo', 'Packed', 'For Shipping']) {
  check(`Hold: ${status} order is urgent`, () => {
    const a = card('order_hold_or_reschedule', hold('o1'), { orders: [order('o1', status)] });
    assert.equal(reasonOf(a), 'Stop shipment before booking');
  });
}
check('Hold: printed order is urgent', () => {
  const a = card('order_hold_or_reschedule', hold('o1'), { orders: [order('o1', 'Processing', true)] });
  assert.equal(isUrgent(a), true);
});
check('Hold: a packed order in withOrderIds is urgent', () => {
  const a = card('order_hold_or_reschedule', hold('o1', ['o2']), {
    orders: [order('o1', 'Processing'), order('o2', 'Packed')],
  });
  assert.equal(isUrgent(a), true);
});
for (const status of ['Processing', 'Picked']) {
  check(`Hold: ${status} (not printed) is not urgent`, () => {
    const a = card('order_hold_or_reschedule', hold('o1'), { orders: [order('o1', status)] });
    assert.equal(isUrgent(a), false);
  });
}

// damage_or_complaint
check('Damage: 80%+ is urgent', () => {
  assert.equal(reasonOf(card('damage_or_complaint', damage, { confidence: 0.8 })), 'Customer reported damage/issue');
});
check('Damage: below 80% is not urgent', () => {
  assert.equal(isUrgent(card('damage_or_complaint', damage, { confidence: 0.79 })), false);
});

// checklist-only types
check('Bus, promise, waiting reply and notes are never urgent', () => {
  const list: MessengerAiAction[] = [
    card('bus_shipping_request', { kind: 'bus_shipping_request', orderId: 'o1', orderIds: ['o1'], busCompany: 'X', destination: 'Y' }, { confidence: 0.99 }),
    card('payment_promise', { kind: 'payment_promise', orderId: 'o1', promisedDate: '2026-12-10', note: '' }, { confidence: 0.99 }),
    card('waiting_prompt_reply', { kind: 'waiting_prompt_reply', orderId: 'o1', promptType: 'rts', promptId: null, choice: 'resend' }, { confidence: 0.99 }),
    card('delivery_or_order_note', { kind: 'delivery_or_order_note', orderId: 'o1', deliveryNote: 'x' }, { confidence: 0.99 }),
  ];
  for (const a of list) {
    assert.equal(isUrgent(a), false, a.actionType);
    assert.equal(isActionUrgentEligibleType(a.actionType), false, a.actionType);
  }
});

// priority sort (D6)
check('Sort: receiver warning > payment > new order > hold > damage > non-urgent payment > newest', () => {
  const recv = card('payment_proof', payment(500, false), { confidence: 0.3 });
  const pay = card('payment_proof', payment(500));
  const newOrder = card('order_edit_items', edit(null, true), {
    chatExcerpt: 'Cge kuha ako\n09171234567\nBrgy San Jose, Quezon City',
  });
  const holdCard = card('order_hold_or_reschedule', hold('o1'), { orders: [order('o1', 'Packed')] });
  const dmg = card('damage_or_complaint', damage);
  const lowPay = card('payment_proof', payment(0));
  const olderNote = card('delivery_or_order_note', { kind: 'delivery_or_order_note', orderId: 'o1', deliveryNote: 'x' }, { createdAt: '2026-12-01T00:00:00.000Z' });
  const newerNote = card('delivery_or_order_note', { kind: 'delivery_or_order_note', orderId: 'o1', deliveryNote: 'y' }, { createdAt: '2026-12-03T00:00:00.000Z' });
  const sorted = sortByCopilotUrgency([olderNote, dmg, lowPay, newerNote, holdCard, newOrder, pay, recv]);
  assert.deepEqual(sorted.map((a) => a.id), [recv, pay, newOrder, holdCard, dmg, lowPay, newerNote, olderNote].map((a) => a.id));
});

check('ruleTypeForAction splits order_create from order_edit_items', () => {
  assert.equal(ruleTypeForAction(card('order_edit_items', edit(null, true))), 'order_create');
  assert.equal(ruleTypeForAction(card('order_edit_items', edit(null, false))), 'order_create');
  assert.equal(ruleTypeForAction(card('order_edit_items', edit('o1', false))), 'order_edit_items');
  assert.equal(ruleTypeForAction(card('payment_proof', payment(500))), 'payment_proof');
  assert.equal(isActionUrgentEligibleType('order_create'), true);
});

check('queueFilterKeyOf separates order_create into new_orders', () => {
  assert.equal(queueFilterKeyOf('order_create'), 'new_orders');
  assert.equal(queueFilterKeyOf('order_edit_items'), 'edits');
  assert.equal(queueFilterKeyOf('payment_proof'), 'payments');
});

console.log(`\n${passed} urgency checks passed.`);
