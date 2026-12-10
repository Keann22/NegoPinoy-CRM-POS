/**
 * Split Items audit, part 3 (2026-12-10): pieces moved to the new order are labelled
 * "moved to #new" (not "removed / put back"), and a payment that is one share of a
 * transfer is compared with the whole transfer on the Payments Log.
 * Run: npx tsx scripts/tests/split-moved-pieces.test.ts
 */
import assert from 'node:assert/strict';
import { describeChange, mergeOrderChanges, movedToOrders } from '@/lib/services/orders/order-change-rules';
import { ocrAmountMismatch, ocrExpectedAmount } from '@/lib/services/payments/payment-ref-utils';

// 1. A whole product moved by a split.
{
  const d = describeChange({ product_id: 'p', name: 'Sandok set', before: 1, after: 0, moved_to: 'ABC1234' });
  assert.equal(d.kind, 'removed');
  assert.equal(d.label, 'Moved to #ABC1234 (was 1)');
}

// 2. Part of a product moved.
{
  const d = describeChange({ product_id: 'p', name: 'Fan', before: 3, after: 1, moved_to: 'ABC1234' });
  assert.equal(d.kind, 'less');
  assert.equal(d.label, '3 → 1 (−2 moved to #ABC1234)');
}

// 3. A plain edit keeps the old labels.
{
  assert.equal(describeChange({ product_id: 'p', name: 'x', before: 2, after: 0 }).label, 'Removed (was 2)');
  assert.equal(describeChange({ product_id: 'p', name: 'x', before: 3, after: 1 }).label, '3 → 1 (−2)');
}

// 4. An edit, then a split: the net change keeps where the pieces went.
{
  const merged = mergeOrderChanges([
    [{ product_id: 'p', name: 'Fan', before: 2, after: 3 }],
    [{ product_id: 'p', name: 'Fan', before: 3, after: 1, moved_to: 'ABC1234' }],
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0], { product_id: 'p', name: 'Fan', before: 2, after: 1, moved_to: 'ABC1234' });
  assert.deepEqual(movedToOrders(merged), ['ABC1234']);
  assert.deepEqual(movedToOrders([{ product_id: 'q', name: 'x', before: 1, after: 0 }]), []);
}

// 5. Payments Log: a share of one transfer is checked against the whole GCash.
{
  const half = { amount: 1686.7, ocr_amount: 2151, transfer_id: 't1', transfer_amount: 2151 };
  assert.equal(ocrExpectedAmount(half), 2151);
  assert.equal(ocrAmountMismatch(half, 5), false);
  assert.equal(ocrAmountMismatch(half, 0.01), false);
  // Without a transfer, the logged amount is what the screenshot should show.
  const plain = { amount: 1686.7, ocr_amount: 2151, transfer_id: null, transfer_amount: null };
  assert.equal(ocrAmountMismatch(plain, 5), true);
  // A misread on a share is still caught.
  assert.equal(ocrAmountMismatch({ ...half, ocr_amount: 2511 }, 5), true);
  // No OCR amount: nothing to compare.
  assert.equal(ocrAmountMismatch({ ...plain, ocr_amount: null }, 5), false);
}

console.log('SPLIT_MOVED_PIECES_TESTS_PASSED');
