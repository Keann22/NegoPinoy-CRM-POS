/**
 * Zero-DB unit tests for Complete COD Payment guard rules.
 * Run: npx tsx scripts/tests/cod-complete-guard.test.ts
 */
import assert from 'node:assert/strict';
import {
  codSettleSkipReason,
  evaluateCodCompletionWarnings,
  extractPendingPaymentProofs,
  hasDuplicateRisk,
  newWarningCodes,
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

check('existingCodPayments triggers high-severity existing_cod_payment warning with formatted amount', () => {
  const warnings = evaluateCodCompletionWarnings({
    trackingNumber: 'SPEPH06958126104B',
    shippingPaymentType: 'sf only',
    pendingPaymentProofs: [],
    existingCodPayments: [{ id: 'pay-1', amount: 1774.75, paymentDate: '2026-10-07T03:05:31Z' }],
    balanceDue: 575,
  });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, 'existing_cod_payment');
  assert.equal(warnings[0].severity, 'high');
  assert.match(warnings[0].detail, /1,774\.75/);
});

check('zero or negative balanceDue triggers high-severity already_paid warning, positive does not', () => {
  const zeroWarnings = evaluateCodCompletionWarnings({
    trackingNumber: 'SPEPH06958126104B',
    shippingPaymentType: 'sf only',
    pendingPaymentProofs: [],
    existingCodPayments: [],
    balanceDue: 0,
  });
  assert.deepEqual(zeroWarnings.map((w) => w.code), ['already_paid']);
  assert.equal(zeroWarnings[0].severity, 'high');

  const posWarnings = evaluateCodCompletionWarnings({
    trackingNumber: 'SPEPH06958126104B',
    shippingPaymentType: 'sf only',
    pendingPaymentProofs: [],
    existingCodPayments: [],
    balanceDue: 575,
  });
  assert.deepEqual(posWarnings, []);
});

check('combined existing_cod_payment, already_paid, and no_tracking_number preserve high-before-medium order', () => {
  const warnings = evaluateCodCompletionWarnings({
    trackingNumber: '',
    shippingPaymentType: 'sf only',
    pendingPaymentProofs: [],
    existingCodPayments: [{ id: 'pay-1', amount: 1774.75 }],
    balanceDue: 0,
  });
  assert.deepEqual(
    warnings.map((w) => w.code),
    ['existing_cod_payment', 'already_paid', 'no_tracking_number']
  );
  assert.deepEqual(
    warnings.map((w) => w.severity),
    ['high', 'high', 'medium']
  );
});

check('existing COD Payed date is shown in Philippine time (late-night UTC rolls to next day)', () => {
  const warnings = evaluateCodCompletionWarnings({
    trackingNumber: 'X',
    existingCodPayments: [{ id: 'p', amount: 100, paymentDate: '2026-10-06T20:00:00Z' }],
    balanceDue: 50,
  });
  assert.match(warnings[0].detail, /Oct 7/);
});

check('newWarningCodes flags a 2nd COD Payed logged after the dialog opened', () => {
  const base = { trackingNumber: 'X', balanceDue: 500 };
  const shown = evaluateCodCompletionWarnings({
    ...base,
    existingCodPayments: [{ id: 'a', amount: 1774.75 }],
  });
  const fresh = evaluateCodCompletionWarnings({
    ...base,
    existingCodPayments: [{ id: 'a', amount: 1774.75 }, { id: 'b', amount: 1774.75 }],
  });
  assert.deepEqual(newWarningCodes(shown, fresh), ['existing_cod_payment']);
  assert.deepEqual(newWarningCodes(fresh, fresh), []);
  assert.deepEqual(newWarningCodes([], evaluateCodCompletionWarnings({ ...base, balanceDue: 0 })), ['already_paid']);
});

check('hasDuplicateRisk only for already-logged / already-paid warnings', () => {
  assert.equal(hasDuplicateRisk(evaluateCodCompletionWarnings({ trackingNumber: '', balanceDue: 10 })), false);
  assert.equal(hasDuplicateRisk(evaluateCodCompletionWarnings({ trackingNumber: 'X', balanceDue: 0 })), true);
});

check('codSettleSkipReason skips paid orders, ₱0 and a same-amount COD from minutes ago', () => {
  const now = new Date('2026-12-12T05:00:00Z');
  assert.equal(codSettleSkipReason({ balanceDue: 500, collected: 500, existingCod: [], now }), null);
  assert.match(codSettleSkipReason({ balanceDue: 0, collected: 500, existingCod: [], now }) ?? '', /already fully paid/);
  assert.match(codSettleSkipReason({ balanceDue: 500, collected: 0, existingCod: [], now }) ?? '', /₱0/);
  assert.match(
    codSettleSkipReason({
      balanceDue: 500,
      collected: 500,
      existingCod: [{ amount: 500, createdAt: '2026-12-12T04:58:00Z' }],
      now,
    }) ?? '',
    /last 10 minutes/,
  );
  assert.equal(
    codSettleSkipReason({
      balanceDue: 500,
      collected: 500,
      existingCod: [{ amount: 500, createdAt: '2026-11-01T04:58:00Z' }],
      now,
    }),
    null,
  );
});

console.log(`\n${passed} checks passed.`);
