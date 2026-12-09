/**
 * Zero-DB unit tests for Complete COD Payment guard rules.
 * Run: npx tsx scripts/tests/cod-complete-guard.test.ts
 */
import assert from 'node:assert/strict';
import {
  evaluateCodCompletionWarnings,
  extractPendingPaymentProofs,
} from '../../src/lib/payments/cod-complete-guard';
import type { MessengerAiAction } from '../../src/types/messenger-ai.types';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const makeAction = (overrides: Partial<MessengerAiAction> = {}): MessengerAiAction =>
  ({
    id: 'act-1',
    psid: 'psid-1',
    customerId: 'cust-1',
    customerName: 'Test Customer',
    orderId: 'ord-1',
    chatExcerpt: 'Paid',
    attachmentUrl: null,
    actionType: 'payment_proof',
    executionMode: 'stage_confirm',
    confidence: 0.96,
    ambiguousOrder: false,
    aiReasoning: 'test',
    summaryTaglish: 'test',
    draftReply: null,
    proposedPayload: {
      kind: 'payment_proof',
      orderId: 'ord-1',
      totalAmount: 4747,
      paymentMethod: 'GCash',
      referenceNumber: '8047659821994',
      shares: [{ orderId: 'ord-1', amount: 4747 }],
    },
    openOrdersSnapshot: [],
    status: 'pending_confirm',
    assigneeIds: [],
    assigneeName: null,
    verdict: null,
    errorCategory: null,
    staffNote: null,
    appliedSummary: null,
    reviewedByName: null,
    reviewedAt: null,
    createdAt: '2026-12-09T00:00:00Z',
    notMineIds: [],
    ...overrides,
  }) as MessengerAiAction;

check('normal courier COD order with tracking number and sf only returns no warnings', () => {
  const warnings = evaluateCodCompletionWarnings({
    trackingNumber: 'SPEPH06958126104B',
    shippingPaymentType: 'sf only',
    pendingPaymentProofs: [],
  });
  assert.deepEqual(warnings, []);
});

check('order with no tracking number returns no_tracking_number warning', () => {
  const warnings = evaluateCodCompletionWarnings({
    trackingNumber: '   ',
    shippingPaymentType: 'sf only',
    pendingPaymentProofs: [],
  });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, 'no_tracking_number');
  assert.equal(warnings[0].severity, 'medium');
});

check('order marked Paid items, SF only returns paid_items_sf_only warning', () => {
  const warnings = evaluateCodCompletionWarnings({
    trackingNumber: 'SPEPH06958126104B',
    shippingPaymentType: 'Paid items, SF only',
    pendingPaymentProofs: [],
  });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, 'paid_items_sf_only');
  assert.equal(warnings[0].severity, 'high');
});

check('extractPendingPaymentProofs dedupes and filters only pending_confirm payment_proof cards', () => {
  const actions: MessengerAiAction[] = [
    makeAction({ id: 'act-1' }),
    makeAction({ id: 'act-1' }),
    makeAction({ id: 'act-2', status: 'confirmed' }),
    makeAction({ id: 'act-3', actionType: 'order_edit_items' }),
  ];
  const proofs = extractPendingPaymentProofs(actions);
  assert.equal(proofs.length, 1);
  assert.equal(proofs[0].id, 'act-1');
  assert.equal(proofs[0].amount, 4747);
  assert.equal(proofs[0].referenceNumber, '8047659821994');

  const warnings = evaluateCodCompletionWarnings({
    trackingNumber: 'SPEPH06958126104B',
    shippingPaymentType: 'sf only',
    pendingPaymentProofs: proofs,
  });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, 'pending_gcash_card');
  assert.match(warnings[0].detail, /4,747/);
  assert.match(warnings[0].detail, /8047659821994/);
});

check('order matching all 3 triggers returns all 3 warnings in severity order', () => {
  const proofs = extractPendingPaymentProofs([makeAction()]);
  const warnings = evaluateCodCompletionWarnings({
    trackingNumber: '',
    shippingPaymentType: 'paid items, sf only',
    pendingPaymentProofs: proofs,
  });
  assert.deepEqual(
    warnings.map((w) => w.code),
    ['pending_gcash_card', 'paid_items_sf_only', 'no_tracking_number']
  );
  assert.deepEqual(
    warnings.map((w) => w.severity),
    ['high', 'high', 'medium']
  );
});

console.log(`\n${passed} checks passed.`);
