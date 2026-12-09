/**
 * Zero-DB, zero-LLM tests for the Copilot Card Guard rules (2026-12-05).
 * Run: npx tsx scripts/tests/copilot-card-guard.test.ts
 */
import assert from 'node:assert/strict';
import {
  colorTokens,
  extractOrderNumbers,
  extractPhones,
  findCodPayedConflictNote,
  isDuplicateCard,
  isFuturePaymentPromiseText,
  matchPaymentCardHandled,
  quickMismatchProblems,
  sizeTokens,
  tooLateStatus,
} from '../../src/lib/messenger-ai/card-guard-rules';
import { parseCheckerJson } from '../../src/lib/services/messenger-ai/copilot-card-checker';
import { evaluateCopilotUrgency, queueFilterKeyOf } from '../../src/lib/messenger-ai/urgency';
import type { CopilotActionPayload, MessengerAiAction, MessengerAiActionType } from '../../src/types/messenger-ai.types';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const card = (actionType: MessengerAiActionType, proposedPayload: CopilotActionPayload) => ({ actionType, proposedPayload });
const pay = (ref: string | null, amount: number): CopilotActionPayload =>
  ({ kind: 'payment_proof', orderId: null, referenceNumber: ref, totalAmount: amount }) as unknown as CopilotActionPayload;
const edit = (orderId: string | null, names: string[]): CopilotActionPayload =>
  ({
    kind: 'order_edit_items',
    orderId,
    createNewOrder: !orderId,
    items: names.map((n) => ({ op: 'add', productName: n, productId: null, quantity: 1 })),
  }) as unknown as CopilotActionPayload;

check('phones: 09xx, +63 and spaced forms give the last 10 digits', () => {
  assert.deepEqual(extractPhones('cp 0917 186 9554 po'), ['9171869554']);
  assert.deepEqual(extractPhones('+639232902128'), ['9232902128']);
  assert.deepEqual(extractPhones('ref 1234567890123'), []);
});

check('order numbers sales post in chat', () => {
  assert.deepEqual(extractOrderNumbers('Order #7B7011F confirmed, also #abc'), ['7b7011f']);
});

check('payments: same ref = duplicate, different ref = not, no refs = amount', () => {
  assert.equal(isDuplicateCard(card('payment_proof', pay('1023 456 789012', 500)), card('payment_proof', pay('1023456789012', 500))), true);
  assert.equal(isDuplicateCard(card('payment_proof', pay('1023456789012', 500)), card('payment_proof', pay('9999456789000', 500))), false);
  assert.equal(isDuplicateCard(card('payment_proof', pay(null, 500)), card('payment_proof', pay(null, 500.4))), true);
  assert.equal(isDuplicateCard(card('payment_proof', pay(null, 500)), card('payment_proof', pay(null, 750))), false);
});

check('new orders: overlapping item = duplicate, different items = two real orders', () => {
  assert.equal(isDuplicateCard(card('order_edit_items', edit(null, ['VL8 Rice Cooker', 'Ladle'])), card('order_edit_items', edit(null, ['VL8 Rice Cooker']))), true);
  assert.equal(isDuplicateCard(card('order_edit_items', edit(null, ['VL8 Rice Cooker'])), card('order_edit_items', edit(null, ['Frying Pan 28cm']))), false);
  assert.equal(isDuplicateCard(card('order_edit_items', edit('a', [])), card('order_edit_items', edit('a', ['x']))), true);
});

check('different types are never duplicates', () => {
  assert.equal(isDuplicateCard(card('order_edit_items', edit('a', ['x'])), card('order_cancel', edit('a', ['x']))), false);
});

check('too late: holds and notes on shipped orders only', () => {
  assert.equal(tooLateStatus('order_hold_or_reschedule', 'Shipped'), 'Shipped');
  assert.equal(tooLateStatus('delivery_or_order_note', 'Delivered'), 'Delivered');
  assert.equal(tooLateStatus('order_hold_or_reschedule', 'For Pick-up'), null);
  assert.equal(tooLateStatus('order_cancel', 'Shipped'), null);
  assert.equal(tooLateStatus('order_hold_or_reschedule', 'Packed'), null);
});

check('size and color tokens', () => {
  assert.deepEqual(sizeTokens('yung 23 cm po at 5L'), ['23cm', '5l']);
  assert.deepEqual(colorTokens('Kulay Grey po'), ['gray']);
});

check('quick mismatch: size the card does not have', () => {
  const p = quickMismatchProblems('yung 23cm po', edit(null, ['Kaisa Villa Wok 25cm']), null);
  assert.equal(p.length, 1);
  assert.match(p[0], /23cm/);
  assert.deepEqual(quickMismatchProblems('yung 25cm po', edit(null, ['Kaisa Villa Wok 25cm']), null), []);
  assert.deepEqual(quickMismatchProblems('yung 23cm po', edit(null, ['Kaisa Villa Set']), null), []);
});

check('quick mismatch: color', () => {
  assert.equal(quickMismatchProblems('red po', edit(null, ['Blender - Blue']), null).length, 1);
  assert.deepEqual(quickMismatchProblems('red po', edit(null, ['Blender - Red']), null), []);
});

check('quick mismatch: payment far above the linked order balance', () => {
  const p = { ...(pay('1', 580) as object), orderId: 'o1' } as unknown as CopilotActionPayload;
  assert.equal(quickMismatchProblems('', p, { shortId: '#O1', balanceDue: 15 }).length, 1);
  assert.deepEqual(quickMismatchProblems('', p, { shortId: '#O1', balanceDue: 600 }), []);
});

check('checker JSON parsing', () => {
  assert.deepEqual(parseCheckerJson('{"verdict":"ok","problems":["x"]}'), { verdict: 'ok', problems: [] });
  assert.deepEqual(parseCheckerJson('```json\n{"verdict":"check","problems":["Chat says red"]}\n```'), {
    verdict: 'check',
    problems: ['Chat says red'],
  });
  assert.equal(parseCheckerJson('{"verdict":"maybe"}'), null);
  assert.equal(parseCheckerJson('not json'), null);
});

check('not_an_action cards are never urgent and sort last', () => {
  const a = {
    id: '1', psid: 'p', customerName: 'Maria', chatExcerpt: 'Cge kuha ako\n09171234567\nBrgy San Jose, Quezon City',
    confidence: 0.95, createdAt: '2026-12-05T00:00:00Z', openOrdersSnapshot: [],
    actionType: 'order_edit_items', proposedPayload: edit(null, ['x']), guardVerdict: 'not_an_action',
  } as unknown as MessengerAiAction;
  const u = evaluateCopilotUrgency(a);
  assert.equal(u.isUrgent, false);
  assert.ok(u.priority < 0);
  assert.equal(evaluateCopilotUrgency({ ...a, guardVerdict: null }).isUrgent, true);
});

check('queue filter keeps payment_promise out of Payments', () => {
  assert.equal(queueFilterKeyOf('payment_proof'), 'payments');
  assert.equal(queueFilterKeyOf('payment_promise'), 'promises');
  assert.equal(queueFilterKeyOf('order_edit_items'), 'edits');
  assert.equal(queueFilterKeyOf('order_hold_or_reschedule'), 'holds');
  assert.equal(queueFilterKeyOf('bus_shipping_request'), 'holds');
  assert.equal(queueFilterKeyOf('order_cancel'), 'cancels');
  assert.equal(queueFilterKeyOf('damage_or_complaint'), 'other');
  assert.equal(queueFilterKeyOf('waiting_prompt_reply'), 'other');
  assert.equal(queueFilterKeyOf('delivery_or_order_note'), 'other');
});

check('future payment promise detector flags future intent and allows completed payments', () => {
  assert.equal(isFuturePaymentPromiseText('Mag send po Ako Ng 1k'), true);
  assert.equal(isFuturePaymentPromiseText("Bukas npo. Magpda ma'am. Nakaduty pa ngayon Yong tagapagpda sahud. Bukas na padala pang down payment"), true);
  assert.equal(isFuturePaymentPromiseText('tom nlng Po ako mg send nang down payment po'), true);
  assert.equal(isFuturePaymentPromiseText('Hi po. Isabay ko na lang po ang payment sa 7 mam.'), true);
  assert.equal(isFuturePaymentPromiseText('Will send 1000 tomorrow'), true);
  assert.equal(isFuturePaymentPromiseText('Sa 15 pa po ako magbabayad ng 500'), true);

  assert.equal(isFuturePaymentPromiseText('Nagsend na po ako ng 500'), false);
  assert.equal(isFuturePaymentPromiseText('Nagbayad na po ako 500, bukas po yung balance'), false);
  assert.equal(isFuturePaymentPromiseText('Payment done po 1,413'), false);
  assert.equal(isFuturePaymentPromiseText('May nakapagpayment na ako ng 665'), false);
  assert.equal(isFuturePaymentPromiseText('Good morning po ma\'am nag add po ako 800 kagabi para s hulogan ko'), false);
  assert.equal(isFuturePaymentPromiseText('Napadala na po ng anak ko'), false);
  assert.equal(isFuturePaymentPromiseText('You have sent PHP 1333.20 to KE***H O. Ref. No. 9047897280006'), false);
  assert.equal(isFuturePaymentPromiseText('Na-send ko na po yung 500, sa 15 po yung balance bayad'), false);
  assert.equal(isFuturePaymentPromiseText('Nasend ko na po 1k, magbabayad ulit ako sa sahod'), false);
  assert.equal(isFuturePaymentPromiseText('Naipadala na po 800, mag send ulit ako sa 30'), false);
  assert.equal(isFuturePaymentPromiseText('Nagtransfer na po ako ng 500, will send the rest tomorrow'), false);
  assert.equal(isFuturePaymentPromiseText('Nag gcash na po ako 1,000, sa sahod yung balance bayad'), false);
  assert.equal(isFuturePaymentPromiseText('Bukas na send ko po'), true);
});

check('matchPaymentCardHandled: matching ref alone closes, summed transfer_id shares close, mismatched ref stays open', () => {
  const sinceMs = new Date('2026-12-01T00:00:00Z').getTime();
  const basePayload = {
    kind: 'payment_proof' as const,
    orderId: 'o1',
    totalAmount: 2000,
    paymentMethod: 'GCash' as const,
    referenceNumber: '7047441297305',
    shares: [],
  };
  const custOrders = new Set(['o1', 'o2']);

  // Partial amount logged for this reference (₱1,200 of ₱2,000): leaves card open so "Add the rest" works
  assert.equal(
    matchPaymentCardHandled(
      basePayload,
      sinceMs,
      [{ orderId: 'o1', amount: 1200, referenceNumber: '7047441297305', createdAt: '2026-12-02T00:00:00Z', isStaff: true }],
      custOrders
    ),
    null
  );

  // Full amount logged across two orders with the same reference: closes the card
  assert.ok(
    matchPaymentCardHandled(
      basePayload,
      sinceMs,
      [
        { orderId: 'o1', amount: 1200, referenceNumber: '7047441297305', createdAt: '2026-12-02T00:00:00Z', isStaff: true },
        { orderId: 'o2', amount: 800, referenceNumber: '7047441297305', createdAt: '2026-12-02T00:00:00Z', isStaff: true },
      ],
      custOrders
    )
  );

  // Summed transfer_id shares against card total closes when reference is missing
  const noRefPayload = { ...basePayload, referenceNumber: null };
  assert.ok(
    matchPaymentCardHandled(
      noRefPayload,
      sinceMs,
      [
        { orderId: 'o1', amount: 1200, transferId: 't1', createdAt: '2026-12-02T00:00:00Z', isStaff: true },
        { orderId: 'o2', amount: 800, transferId: 't1', createdAt: '2026-12-02T00:00:00Z', isStaff: true },
      ],
      custOrders
    )
  );

  // Different reference does NOT close
  assert.equal(
    matchPaymentCardHandled(
      basePayload,
      sinceMs,
      [{ orderId: 'o1', amount: 2000, referenceNumber: '9999888877776', createdAt: '2026-12-02T00:00:00Z', isStaff: true }],
      custOrders
    ),
    null
  );
});

check('findCodPayedConflictNote: flags COD Payed without ref on same order, ignores GCash / partial / other order', () => {
  const gemmaPayload = {
    kind: 'payment_proof' as const,
    orderId: '39d8400f-ae89-4735-b4eb-5b7b9342fdc1',
    totalAmount: 4747,
    paymentMethod: 'GCash' as const,
    referenceNumber: '8047659821994',
    shares: [{ orderId: '39d8400f-ae89-4735-b4eb-5b7b9342fdc1', amount: 4747 }],
  };
  const note1 = findCodPayedConflictNote(gemmaPayload, [
    {
      orderId: '39d8400f-ae89-4735-b4eb-5b7b9342fdc1',
      amount: 4747,
      paymentMethod: 'COD Payed',
      referenceNumber: null,
      createdAt: '2026-12-09T05:39:44Z',
      isStaff: false,
    },
  ]);
  assert.ok(note1);
  assert.match(note1, /#39D8400/);
  assert.match(note1, /4,747/);
  assert.match(note1, /2026-12-09/);

  // #BCC23FB case: full ₱1,060.50 COD Payed over ₱377.20 GCash card
  const michealPayload = {
    kind: 'payment_proof' as const,
    orderId: 'bcc23fb6-1b9f-44f8-851a-c463fab56334',
    totalAmount: 377.2,
    paymentMethod: 'GCash' as const,
    referenceNumber: '6047212770820',
    shares: [{ orderId: 'bcc23fb6-1b9f-44f8-851a-c463fab56334', amount: 377.2 }],
  };
  const note2 = findCodPayedConflictNote(michealPayload, [
    {
      orderId: 'bcc23fb6-1b9f-44f8-851a-c463fab56334',
      amount: 1060.5,
      paymentMethod: 'COD Payed',
      referenceNumber: null,
      createdAt: '2026-12-09T02:31:21Z',
      isStaff: false,
    },
  ]);
  assert.ok(note2);
  assert.match(note2, /#BCC23FB/);
  assert.match(note2, /1,060\.5/);

  // GCash payment, different order, or smaller partial COD Payed -> null
  assert.equal(
    findCodPayedConflictNote(gemmaPayload, [
      {
        orderId: '39d8400f-ae89-4735-b4eb-5b7b9342fdc1',
        amount: 4747,
        paymentMethod: 'GCash',
        referenceNumber: null,
        createdAt: '2026-12-09T05:39:44Z',
        isStaff: true,
      },
      {
        orderId: 'other-order',
        amount: 4747,
        paymentMethod: 'COD Payed',
        referenceNumber: null,
        createdAt: '2026-12-09T05:39:44Z',
        isStaff: false,
      },
      {
        orderId: '39d8400f-ae89-4735-b4eb-5b7b9342fdc1',
        amount: 500,
        paymentMethod: 'COD Payed',
        referenceNumber: null,
        createdAt: '2026-12-09T05:39:44Z',
        isStaff: false,
      },
    ]),
    null
  );
});

console.log(`\n${passed} checks passed.`);
