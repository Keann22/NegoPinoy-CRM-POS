import assert from 'node:assert/strict';
import {
  evaluatePaymentProofAutoApplyGuard,
  undoAutoAppliedPaymentProof,
} from '@/lib/services/messenger-ai/messenger-payment-auto-apply';
import { buildOrderActionBadges } from '@/lib/services/messenger-ai/messenger-order-badges';
import type { MessengerAiAction, PaymentProofPayload } from '@/types';

function makePayload(overrides: Partial<PaymentProofPayload> = {}): PaymentProofPayload {
  return {
    kind: 'payment_proof',
    orderId: 'ord-1',
    totalAmount: 1500,
    paymentMethod: 'GCash',
    referenceNumber: '1234567890123',
    shares: [{ orderId: 'ord-1', amount: 1500 }],
    note: null,
    receiptText: 'Sent to Keneth Ornos 09171869554',
    receiverVerified: true,
    receiverNote: null,
    ...overrides,
  };
}

function makeAction(overrides: Partial<MessengerAiAction> = {}): MessengerAiAction {
  return {
    id: 'act-1',
    psid: 'psid-1',
    customerId: 'cust-1',
    customerName: 'Maria Santos',
    orderId: 'ord-1',
    sourceLogIds: ['l1'],
    chatExcerpt: 'Paid na po ₱1,500',
    attachmentUrl: 'https://storage.example.com/proof.jpg',
    actionType: 'payment_proof',
    executionMode: 'stage_confirm',
    confidence: 0.95,
    ambiguousOrder: false,
    aiReasoning: 'Receipt matches order',
    summaryTaglish: '₱1,500 GCash payment',
    draftReply: null,
    beforeSnapshot: {},
    proposedPayload: makePayload(),
    finalPayload: null,
    openOrdersSnapshot: [],
    status: 'pending_confirm',
    assigneeIds: [],
    assigneeName: null,
    verdict: null,
    errorCategory: null,
    diffFields: null,
    staffNote: null,
    appliedSummary: null,
    reviewedByName: null,
    reviewedAt: null,
    createdAt: '2026-12-23T01:00:00Z',
    ...overrides,
  };
}

async function run() {
  const singleUnpaid = [{ id: 'ord-1', status: 'Pending Payment', balanceDue: 2000 }];

  // 1. Pass case: all 5 guards satisfied
  assert.deepEqual(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: false },
      payload: makePayload(),
      openOrders: singleUnpaid,
    }),
    { allowed: true, reason: null, targetOrderId: 'ord-1', amount: 1500 }
  );

  // 2. Reject: 0 unpaid orders
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: false },
      payload: makePayload(),
      openOrders: [],
    }).reason,
    'no_unpaid_order'
  );

  // 3. Reject: 2+ unpaid orders
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: false },
      payload: makePayload(),
      openOrders: [
        { id: 'ord-1', status: 'Pending Payment', balanceDue: 2000 },
        { id: 'ord-2', status: 'Processing', balanceDue: 1000 },
      ],
    }).reason,
    'multiple_unpaid_orders'
  );

  // 4. Reject: missing / placeholder receipt photo
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: null, ambiguousOrder: false },
      payload: makePayload(),
      openOrders: singleUnpaid,
    }).reason,
    'missing_receipt_photo'
  );
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'messenger-chat-no-photo', ambiguousOrder: false },
      payload: makePayload(),
      openOrders: singleUnpaid,
    }).reason,
    'missing_receipt_photo'
  );

  // 5. Reject: receiver not verified
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: false },
      payload: makePayload({ receiverVerified: false }),
      openOrders: singleUnpaid,
    }).reason,
    'receiver_not_verified'
  );
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: false },
      payload: makePayload({ receiverVerified: null }),
      openOrders: singleUnpaid,
    }).reason,
    'receiver_not_verified'
  );

  // 6. Reject: missing / too-short reference number
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: false },
      payload: makePayload({ referenceNumber: '123' }),
      openOrders: singleUnpaid,
    }).reason,
    'invalid_reference_number'
  );

  // 7. Reject: overpayment > balanceDue
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: false },
      payload: makePayload({ totalAmount: 2500, shares: [{ orderId: 'ord-1', amount: 2500 }] }),
      openOrders: singleUnpaid,
    }).reason,
    'exceeds_balance_due'
  );

  // 8. Reject: ambiguous or multi-order split
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: true },
      payload: makePayload(),
      openOrders: singleUnpaid,
    }).reason,
    'ambiguous_order'
  );
  assert.equal(
    evaluatePaymentProofAutoApplyGuard({
      action: { attachmentUrl: 'https://storage.example.com/proof.jpg', ambiguousOrder: false },
      payload: makePayload({
        shares: [
          { orderId: 'ord-1', amount: 1000 },
          { orderId: 'ord-2', amount: 500 },
        ],
      }),
      openOrders: singleUnpaid,
    }).reason,
    'multi_order_split'
  );

  // 9. buildOrderActionBadges priority, labels, multi-order & dedup
  const built = buildOrderActionBadges([
    makeAction({
      id: 'a-hold',
      orderId: 'ord-1',
      actionType: 'order_hold_or_reschedule',
      proposedPayload: { kind: 'order_hold_or_reschedule', orderId: 'ord-1', holdKind: 'date', shipVia: 'courier', checkOn: '2026-12-25', withOrderIds: [], note: 'hold' },
    }),
    makeAction({
      id: 'a-pay-auto',
      orderId: 'ord-2',
      status: 'auto_applied_pending_check',
      proposedPayload: makePayload({ orderId: 'ord-2', totalAmount: 1800, shares: [{ orderId: 'ord-2', amount: 1800 }] }),
    }),
    makeAction({
      id: 'a-pay',
      orderId: 'ord-1',
      status: 'pending_confirm',
      proposedPayload: makePayload({ orderId: 'ord-1', totalAmount: 1500, paymentMethod: 'GCash', shares: [{ orderId: 'ord-1', amount: 1500 }] }),
    }),
  ]);
  assert.deepEqual(built.allPendingOrderIds.sort(), ['ord-1', 'ord-2']);
  assert.equal(built.badgesByOrderId['ord-1'][0].label, 'AI: ₱1,500 GCash');
  assert.equal(built.badgesByOrderId['ord-1'][1].label, 'AI: Hold');
  assert.equal(built.badgesByOrderId['ord-2'][0].label, 'AI Auto-Logged: ₱1,800');

  // 10. undoAutoAppliedPaymentProof refuses Verified with 409
  const verifiedSupabase = {
    from(table: string) {
      assert.equal(table, 'payments');
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: 'pay-1', order_id: 'ord-1', status: 'Verified', amount: 1500, notes: '' },
              error: null,
            }),
          }),
        }),
      };
    },
  } as never;

  await assert.rejects(
    () =>
      undoAutoAppliedPaymentProof(
        verifiedSupabase,
        makeAction({ beforeSnapshot: { paymentId: 'pay-1', orderId: 'ord-1' } }),
        { id: 'u1', name: 'Owner' }
      ),
    (err: unknown) => Boolean(err && typeof err === 'object' && (err as { status?: number }).status === 409)
  );

  // 11. undoAutoAppliedPaymentProof marks Pending payment Rejected and recomputes order
  let rejectedPatch: Record<string, unknown> | null = null;
  let orderPatch: Record<string, unknown> | null = null;
  const pendingSupabase = {
    from(table: string) {
      if (table === 'payments') {
        return {
          select: (cols: string) => ({
            eq: () =>
              cols.includes('notes')
                ? {
                    maybeSingle: async () => ({
                      data: { id: 'pay-2', order_id: 'ord-1', status: 'Pending', amount: 1500, notes: 'AI Auto-Logged' },
                      error: null,
                    }),
                  }
                : {
                    neq: async () => ({
                      data: [{ amount: 500, status: 'Pending' }],
                      error: null,
                    }),
                  },
          }),
          update: (patch: Record<string, unknown>) => {
            rejectedPatch = patch;
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      if (table === 'orders') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: 'ord-1', total_amount: 2000, status: 'Processing' },
                error: null,
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => {
            orderPatch = patch;
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      if (table === 'order_logs') {
        return { insert: async () => ({ error: null }) };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as never;

  const msg = await undoAutoAppliedPaymentProof(
    pendingSupabase,
    makeAction({
      beforeSnapshot: { paymentId: 'pay-2', orderId: 'ord-1', prevAmountPaid: 500, prevStatus: 'Pending Payment' },
    }),
    { id: 'u1', name: 'Jan' }
  );
  assert.ok(msg.includes('1,500'));
  assert.equal((rejectedPatch as Record<string, unknown> | null)?.status, 'Rejected');
  assert.deepEqual(orderPatch, { amount_paid: 500, balance_due: 1500, status: 'Pending Payment' });

  console.log('copilot-embedded-and-payment-auto-apply.test.ts: ALL PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
