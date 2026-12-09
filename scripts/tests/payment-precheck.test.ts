/**
 * Zero-DB, zero-LLM tests for payment precheck outcomes & payment_proof diffing.
 * Run: npx tsx scripts/tests/payment-precheck.test.ts
 */
import assert from 'node:assert/strict';
import { classifyPaymentPrecheck, type ExistingRefPayment } from '../../src/lib/payments/payment-precheck-rules';
import { buildAccuracySummary, computePayloadDiff } from '../../src/lib/services/messenger-ai/messenger-learning-service';
import type { MessengerAiRule, PaymentProofPayload } from '../../src/types/messenger-ai.types';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const existing = (overrides: Partial<ExistingRefPayment> = {}): ExistingRefPayment => ({
  id: 'p1',
  orderId: 'order-1111111',
  customerId: 'cust-1',
  customerName: 'Maria',
  amount: 1000,
  transferId: null,
  transferAmount: null,
  ocrAmount: null,
  status: 'Pending',
  ...overrides,
});

check('precheck: ok when no existing rows or short ref', () => {
  assert.equal(
    classifyPaymentPrecheck({
      referenceNumber: '7047441297305',
      totalAmount: 1000,
      shares: [{ orderId: 'order-1111111', amount: 1000 }],
      customerId: 'cust-1',
      isManagement: false,
      existingRefPayments: [],
    }).status,
    'ok'
  );
  assert.equal(
    classifyPaymentPrecheck({
      referenceNumber: '12345',
      totalAmount: 1000,
      shares: [{ orderId: 'order-1111111', amount: 1000 }],
      customerId: 'cust-1',
      isManagement: false,
      existingRefPayments: [existing()],
    }).status,
    'ok'
  );
});

check('precheck: partly_logged when logged total < screenshot total', () => {
  const res = classifyPaymentPrecheck({
    referenceNumber: '7047441297305',
    totalAmount: 2000,
    shares: [{ orderId: 'order-2222222', amount: 820 }],
    customerId: 'cust-1',
    isManagement: false,
    existingRefPayments: [existing({ amount: 1180, ocrAmount: 2000, transferId: 'tr-1', transferAmount: 2000 })],
  });
  assert.equal(res.status, 'partly_logged');
  if (res.status === 'partly_logged') {
    assert.equal(res.remainingAmount, 820);
    assert.equal(res.transferId, 'tr-1');
  }
});

check('precheck: fully_logged when logged total covers screenshot total', () => {
  const res = classifyPaymentPrecheck({
    referenceNumber: '7047441297305',
    totalAmount: 1000,
    shares: [{ orderId: 'order-1111111', amount: 1000 }],
    customerId: 'cust-1',
    isManagement: false,
    existingRefPayments: [existing({ amount: 1000, ocrAmount: 1000 })],
  });
  assert.equal(res.status, 'fully_logged');
});

check('precheck: other_customer requires owner', () => {
  const res = classifyPaymentPrecheck({
    referenceNumber: '7047441297305',
    totalAmount: 1000,
    shares: [{ orderId: 'order-2222222', amount: 1000 }],
    customerId: 'cust-2',
    isManagement: false,
    existingRefPayments: [existing({ customerId: 'cust-1', customerName: 'Ana Reyes' })],
  });
  assert.equal(res.status, 'other_customer');
  if (res.status === 'other_customer') {
    assert.equal(res.requiresOwner, true);
    assert.equal(res.existingCustomerName, 'Ana Reyes');
  }
});

check('precheck: whole_amount_on_one_order allows Pending for sales, restricts Verified to owners', () => {
  const pendingSales = classifyPaymentPrecheck({
    referenceNumber: '7047441297305',
    totalAmount: 2000,
    shares: [{ orderId: 'order-2222222', amount: 800 }],
    customerId: 'cust-1',
    isManagement: false,
    existingRefPayments: [existing({ amount: 2000, status: 'Pending' })],
  });
  assert.equal(pendingSales.status, 'whole_amount_on_one_order');
  if (pendingSales.status === 'whole_amount_on_one_order') assert.equal(pendingSales.canSplit, true);

  const verifiedSales = classifyPaymentPrecheck({
    referenceNumber: '7047441297305',
    totalAmount: 2000,
    shares: [{ orderId: 'order-2222222', amount: 800 }],
    customerId: 'cust-1',
    isManagement: false,
    existingRefPayments: [existing({ amount: 2000, status: 'Verified' })],
  });
  assert.equal(verifiedSales.status, 'whole_amount_on_one_order');
  if (verifiedSales.status === 'whole_amount_on_one_order') assert.equal(verifiedSales.canSplit, false);

  const verifiedOwner = classifyPaymentPrecheck({
    referenceNumber: '7047441297305',
    totalAmount: 2000,
    shares: [{ orderId: 'order-2222222', amount: 800 }],
    customerId: 'cust-1',
    isManagement: true,
    existingRefPayments: [existing({ amount: 2000, status: 'Verified' })],
  });
  assert.equal(verifiedOwner.status, 'whole_amount_on_one_order');
  if (verifiedOwner.status === 'whole_amount_on_one_order') assert.equal(verifiedOwner.canSplit, true);
});

check('computePayloadDiff: normalizes single-order payment_proof shares', () => {
  const proposed: PaymentProofPayload = {
    kind: 'payment_proof',
    orderId: 'o1',
    totalAmount: 500,
    paymentMethod: 'GCash',
    referenceNumber: '7047441297305',
    shares: [],
  };
  const sameSaved: PaymentProofPayload = {
    ...proposed,
    shares: [{ orderId: 'o1', amount: 500 }],
  };
  assert.deepEqual(computePayloadDiff(proposed, sameSaved), []);

  const changedAmt: PaymentProofPayload = {
    ...proposed,
    totalAmount: 650,
    shares: [{ orderId: 'o1', amount: 650 }],
  };
  assert.deepEqual(computePayloadDiff(proposed, changedAmt), ['wrong_amount', 'wrong_order']);

  // Split payment saved from the 2nd order (different top-level orderId, same shares) -> 0 diffs
  const splitProposed: PaymentProofPayload = {
    kind: 'payment_proof',
    orderId: 'o1',
    totalAmount: 2000,
    paymentMethod: 'GCash',
    referenceNumber: '7047441297305',
    shares: [
      { orderId: 'o1', amount: 1200 },
      { orderId: 'o2', amount: 800 },
    ],
  };
  const splitSavedFromSecond: PaymentProofPayload = {
    ...splitProposed,
    orderId: 'o2',
    shares: [
      { orderId: 'o2', amount: 800 },
      { orderId: 'o1', amount: 1200 },
    ],
  };
  assert.deepEqual(computePayloadDiff(splitProposed, splitSavedFromSecond), []);
});

check('buildAccuracySummary splits order_create vs order_edit_items and requires >= 100 & non-form-only for graduationReady', () => {
  const makeRule = (actionType: MessengerAiRule['actionType']): MessengerAiRule => ({
    actionType,
    label: actionType,
    phase: 1,
    mode: 'stage_confirm',
    enabled: true,
    showInSalesTasks: false,
    showSalesPopup: false,
    salesVisibleSince: null,
    minConfidence: 0.75,
    updatedAt: '2026-12-09T00:00:00Z',
    updatedByName: null,
  });
  const rules: MessengerAiRule[] = [
    makeRule('order_create'),
    makeRule('order_edit_items'),
    makeRule('bus_shipping_request'),
  ];
  const rows = [
    {
      action_type: 'order_edit_items',
      order_id: null,
      proposed_payload: { kind: 'order_edit_items' as const, orderId: null, createNewOrder: true, items: [] },
      verdict: 'correct',
      error_category: null,
    },
    {
      action_type: 'order_edit_items',
      order_id: 'ord-1',
      proposed_payload: { kind: 'order_edit_items' as const, orderId: 'ord-1', createNewOrder: false, items: [] },
      verdict: 'edited',
      error_category: 'wrong_variant',
    },
    ...Array.from({ length: 100 }, () => ({
      action_type: 'bus_shipping_request',
      order_id: 'ord-1',
      proposed_payload: null,
      verdict: 'correct',
      error_category: null,
    })),
  ];
  const summary = buildAccuracySummary(rules, rows);
  const createRow = summary.accuracyByAction.find((r) => r.actionType === 'order_create');
  const editRow = summary.accuracyByAction.find((r) => r.actionType === 'order_edit_items');
  const busRow = summary.accuracyByAction.find((r) => r.actionType === 'bus_shipping_request');
  assert.equal(createRow?.totalReviewed, 1);
  assert.equal(createRow?.correctCount, 1);
  assert.equal(createRow?.graduationReady, false);
  assert.equal(editRow?.totalReviewed, 1);
  assert.equal(editRow?.editedCount, 1);
  assert.equal(busRow?.totalReviewed, 100);
  assert.equal(busRow?.graduationReady, true);
});

console.log(`\n${passed} payment precheck checks passed.`);
