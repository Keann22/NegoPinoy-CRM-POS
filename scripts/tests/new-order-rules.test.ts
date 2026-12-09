/**
 * Zero-DB, zero-LLM tests for Phase 2 new-order rules.
 * Run: npx tsx scripts/tests/new-order-rules.test.ts
 */
import assert from 'node:assert/strict';
import {
  computeOrderEditDelta,
  decideAddOrNew,
  extractChatShippingDetails,
  hasConfirmedOrderDetails,
} from '../../src/lib/messenger-ai/new-order-rules';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check('decideAddOrNew: open lay-away / installment defaults to new', () => {
  const res = decideAddOrNew([
    { id: 'o1', shortId: '#AAA1111', status: 'Processing', paymentMethod: 'Lay-away', isPrinted: false },
    { id: 'o2', shortId: '#BBB2222', status: 'Processing', paymentMethod: 'Installment', isPrinted: false },
  ]);
  assert.equal(res.defaultMode, 'new');
  assert.equal(res.canAddToOrderId, null);
});

check('decideAddOrNew: unpicked COD defaults to add without reprint warning', () => {
  const res = decideAddOrNew([
    { id: 'o1', shortId: '#COD1111', status: 'Processing', paymentMethod: 'COD', isPrinted: false },
  ]);
  assert.equal(res.defaultMode, 'add');
  assert.equal(res.targetOrderId, 'o1');
  assert.equal(res.reprintWarning, false);
});

check('decideAddOrNew: picked/printed COD defaults to new with Add option + reprint warning', () => {
  const res = decideAddOrNew([
    { id: 'o1', shortId: '#PKD1111', status: 'Picked', paymentMethod: 'COD', isPrinted: true },
  ]);
  assert.equal(res.defaultMode, 'new');
  assert.equal(res.canAddToOrderId, 'o1');
  assert.equal(res.reprintWarning, true);
});

check('decideAddOrNew: packed or later COD allows new only', () => {
  const res = decideAddOrNew([
    { id: 'o1', shortId: '#PCK1111', status: 'Packed', paymentMethod: 'COD', isPrinted: true },
  ]);
  assert.equal(res.defaultMode, 'new');
  assert.equal(res.canAddToOrderId, null);
});

check('hasConfirmedOrderDetails: requires name, phone, address, and confirmation', () => {
  assert.equal(
    hasConfirmedOrderDetails({
      customerName: 'Maria Santos',
      confidence: 0.9,
      chatExcerpt: 'Cge kuha ako 10L\n09171234567\nBrgy San Jose, Quezon City',
    }),
    true
  );
  // Missing address
  assert.equal(
    hasConfirmedOrderDetails({
      customerName: 'Maria Santos',
      confidence: 0.95,
      chatExcerpt: 'Cge kuha ako 10L\n09171234567',
    }),
    false
  );
  // Missing phone
  assert.equal(
    hasConfirmedOrderDetails({
      customerName: 'Maria Santos',
      confidence: 0.95,
      chatExcerpt: 'Cge kuha ako 10L\nBrgy San Jose, Quezon City',
    }),
    false
  );
});

check('extractChatShippingDetails: extracts phone, name, and address', () => {
  const res = extractChatShippingDetails(
    'Name: Juan Dela Cruz\nPhone: 0917-123-4567\nAddress: Blk 2 Lot 5 Brgy Maligaya, Caloocan City',
    null
  );
  assert.equal(res.name, 'Juan Dela Cruz');
  assert.equal(res.phone, '09171234567');
  assert.equal(res.address, 'Blk 2 Lot 5 Brgy Maligaya, Caloocan City');
});

check('computeOrderEditDelta: returns only the added/changed items, not existing untouched order items', () => {
  const orig = [
    { productId: 'p1', productName: 'Rice Barrel 25kg', quantity: 1 },
    { productId: 'p2', productName: 'Pan 28cm', quantity: 1 },
  ];
  const saved = [
    { productId: 'p1', productName: 'Rice Barrel 25kg', quantity: 1, sellingPriceAtSale: 1640 },
    { productId: 'p2', productName: 'Pan 28cm', quantity: 1, sellingPriceAtSale: 850 },
    { productId: 'p3', productName: 'Ladle', quantity: 2, sellingPriceAtSale: 195 },
  ];
  const delta = computeOrderEditDelta(orig, saved);
  assert.equal(delta.length, 1);
  assert.equal(delta[0].op, 'add');
  assert.equal(delta[0].productId, 'p3');
  assert.equal(delta[0].quantity, 2);
});

check('extractChatShippingDetails: extracts formatted 0917-123-4567 and +63 numbers', () => {
  const res = extractChatShippingDetails('0917 123 4567\nBrgy San Roque, Antipolo', 'Ana');
  assert.equal(res.phone, '09171234567');
  assert.equal(res.name, 'Ana');
  const intl = extractChatShippingDetails('Call +63 918-765-4321', null);
  assert.equal(intl.phone, '09187654321');
});

console.log(`\n${passed} new-order rule checks passed.`);
