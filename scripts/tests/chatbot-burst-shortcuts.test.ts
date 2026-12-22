/**
 * Unit tests for Chatbot burst API-cost shortcuts (#1, #3a, #4).
 * Zero DB, zero network, zero LLM calls.
 * Run: npx tsx scripts/tests/chatbot-burst-shortcuts.test.ts
 */
import assert from 'node:assert/strict';
import {
  buildFastRoutePaymentGeneratedReply,
  isFastRoutePaymentReceiptBurst,
  isPureCourtesyClosingBurst,
  shouldSkipAiAnswerChecker,
} from '@/lib/services/chatbot/chatbot-burst-shortcuts';
import { checkChatbotAnswer } from '@/lib/services/chatbot/chatbot-answer-checker';

async function main() {
  // ── #1: Fast-route payment receipt bursts ─────────────────────────
  const img = 'https://cdn.example.com/receipt.jpg';

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: '',
      attachmentUrl: img,
      transferReason: 'payment_completed',
    }),
    true,
    'payment_completed + photo + empty text should fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: '[Sent a photo]',
      attachmentUrl: img,
      transferReason: 'payment_completed',
    }),
    true,
    'payment_completed + [Sent a photo] should fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: 'Nagbayad na po',
      attachmentUrl: img,
      transferReason: 'payment_completed',
    }),
    true,
    'payment_completed + payment text should fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: 'Nagbayad na po, magkano pala 30kg?',
      attachmentUrl: img,
      transferReason: 'payment_completed',
    }),
    false,
    'payment_completed + product question must NOT fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: 'Nagbayad na po 1500 gcash',
      attachmentUrl: img,
      transferReason: null,
    }),
    true,
    'explicit gcash payment caption + photo should fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: 'GCash receipt po',
      attachmentUrl: img,
      transferReason: null,
    }),
    true,
    'receipt caption + photo should fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: '[Sent a photo]',
      attachmentUrl: img,
      transferReason: null,
    }),
    false,
    'bare [Sent a photo] without payment_completed must NEVER fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: 'Magkano po ito? Pwede hulog?',
      attachmentUrl: img,
      transferReason: null,
    }),
    false,
    'product/terms question with photo must NOT fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: 'Nagbayad na po pero pa-cancel ng isa',
      attachmentUrl: img,
      transferReason: null,
    }),
    false,
    'payment + cancel intent must NOT fast-route'
  );

  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: 'Nagbayad na po 1500 gcash',
      attachmentUrl: null,
      transferReason: 'payment_completed',
    }),
    false,
    'missing attachmentUrl must NOT fast-route'
  );

  const prevNeeds = { stoveType: 'gas' };
  const prevDraft = {
    items: [{ productId: 'p1', productName: 'Rice Barrel 25kg', quantity: 1, unitPrice: 1640 }],
    paymentMethod: 'COD' as const,
    receiverName: 'Ana',
    receiverPhone: null,
    deliveryAddress: null,
    missingFields: ['receiver_phone', 'delivery_address'],
    isComplete: false,
    note: null,
  };
  const fastReply = buildFastRoutePaymentGeneratedReply({ prevNeeds, prevDraft });
  assert.equal(fastReply.copilotHandoff.needed, true);
  assert.equal(fastReply.copilotHandoff.intent, 'payment_proof');
  assert.equal(fastReply.shouldEscalate, true);
  assert.equal(fastReply.answerCheck?.source, 'skipped');
  assert.deepEqual(fastReply.buyerNeeds, prevNeeds);
  assert.deepEqual(fastReply.orderDraft, prevDraft);

  // ── #3a: shouldSkipAiAnswerChecker ────────────────────────────────
  assert.deepEqual(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'hard',
      ruleMode: 'auto_send',
      confidence: 0.95,
      ruleMinConfidence: 0.8,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
    }),
    { skipAll: true, skipAiOnly: true, reason: 'hard_escalation_holding' }
  );

  assert.deepEqual(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'soft',
      ruleMode: 'draft_only',
      confidence: 0.95,
      ruleMinConfidence: 0.8,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
    }),
    { skipAll: false, skipAiOnly: true, reason: 'draft_only_topic' }
  );

  assert.deepEqual(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'soft',
      ruleMode: 'auto_send',
      confidence: 0.72,
      ruleMinConfidence: 0.85,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
    }),
    { skipAll: false, skipAiOnly: true, reason: 'below_min_confidence' }
  );

  assert.deepEqual(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'soft',
      ruleMode: 'auto_send',
      confidence: 0.91,
      ruleMinConfidence: 0.82,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
    }),
    { skipAll: false, skipAiOnly: false, reason: null }
  );

  for (const flag of ['aiFailed', 'photoDraftReplaced', 'isPendingNudge'] as const) {
    assert.deepEqual(
      shouldSkipAiAnswerChecker({
        preEscalationKind: 'soft',
        ruleMode: 'auto_send',
        confidence: 0.95,
        ruleMinConfidence: 0.8,
        aiFailed: flag === 'aiFailed',
        photoDraftReplaced: flag === 'photoDraftReplaced',
        isPendingNudge: flag === 'isPendingNudge',
      }),
      { skipAll: true, skipAiOnly: true, reason: 'fixed_text' }
    );
  }

  // checkChatbotAnswer with skipAiCall: true and NO API key
  const savedKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const product = {
      productId: 'p1',
      name: 'Rice Barrel 25kg',
      variantName: 'White',
      sellingPrice: 1640,
      salePrice: null,
      isOnSale: false,
      effectivePrice: 1640,
      shelfStock: 10,
      category: 'Kitchen',
      matchSource: 'keyword' as const,
      similarity: null,
    };

    const ruleHoldRes = await checkChatbotAnswer({
      mode: 'enforce',
      dailyCap: 600,
      skipAiCall: true,
      draftReply: 'Guaranteed delivered tomorrow po! Yung Rice Barrel 25kg ay ₱1,640 po.',
      latestCustomerText: 'Kelan po dadating Rice Barrel 25kg?',
      recentThreadLines: '',
      matchedProducts: [product],
      matchedFaqs: [],
    });
    assert.equal(ruleHoldRes.answerCheck.source, 'rules_only');
    assert.equal(ruleHoldRes.answerCheck.verdict, 'hold');
    assert.equal(ruleHoldRes.checkerBlocked, true);

    const cleanSkipAiRes = await checkChatbotAnswer({
      mode: 'enforce',
      dailyCap: 600,
      skipAiCall: true,
      draftReply: 'Available po ang Rice Barrel 25kg White at ₱1,640 po!',
      latestCustomerText: 'Magkano po Rice Barrel 25kg?',
      recentThreadLines: '',
      matchedProducts: [product],
      matchedFaqs: [],
    });
    assert.equal(cleanSkipAiRes.answerCheck.source, 'rules_only');
    assert.equal(cleanSkipAiRes.answerCheck.verdict, 'ok');
    assert.equal(cleanSkipAiRes.checkerBlocked, false);
  } finally {
    if (savedKey !== undefined) process.env.GEMINI_API_KEY = savedKey;
  }

  // ── #4: Pure courtesy / sticker closing bursts ────────────────────
  const closingOk = (text: string, earlierText = 'May iba pa po ba akong maitutulong?') =>
    isPureCourtesyClosingBurst({
      customerLines: [{ message_text: text }],
      attachmentUrl: null,
      earlierTranscript: [{ sender: 'our_bot', text: earlierText, createdAt: '2026-12-23T00:00:00Z' }],
      hasActiveOrderDraft: false,
      hasActivePendingHandoff: false,
    });

  for (const msg of [
    'Salamat po!',
    "Cge' mam slamat..",
    'Salamat sa update.',
    'Thank you po',
    'ty po',
    '[Sent a sticker]',
    '👍',
    '🙏😊',
  ]) {
    assert.equal(closingOk(msg), true, `expected pure closing to skip: "${msg}"`);
  }

  for (const msg of ['Opo', 'Yes po', 'Ok po', 'Sige po', 'Cge po', 'Noted po']) {
    assert.equal(closingOk(msg), false, `bare confirmation must NOT skip: "${msg}"`);
  }

  for (const msg of [
    'Salamat po, magkano pala 30kg?',
    'Thank you po?',
    'Salamat po 1500',
    'Update po? Salamat',
  ]) {
    assert.equal(closingOk(msg), false, `message with content/question must NOT skip: "${msg}"`);
  }

  assert.equal(
    isPureCourtesyClosingBurst({
      customerLines: [{ message_text: 'Salamat po' }],
      attachmentUrl: 'https://cdn.example.com/item.jpg',
      earlierTranscript: [],
      hasActiveOrderDraft: false,
      hasActivePendingHandoff: false,
    }),
    false,
    'real attachmentUrl must NOT skip'
  );

  assert.equal(
    isPureCourtesyClosingBurst({
      customerLines: [{ message_text: 'Salamat po' }],
      attachmentUrl: null,
      earlierTranscript: [],
      hasActiveOrderDraft: true,
      hasActivePendingHandoff: false,
    }),
    false,
    'active order draft must NOT skip'
  );

  assert.equal(
    closingOk('Sige po salamat', 'Confirm ko na po ba yung order ninyo?'),
    false,
    'reply after confirmation prompt must NOT skip'
  );

  assert.equal(
    closingOk('Salamat po', 'May iba pa po ba akong maitutulong?'),
    true,
    'thank-you after generic closing should skip'
  );

  console.log('CHATBOT_BURST_SHORTCUTS_TESTS_PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
