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
  normalizeSafeOrderClosingTopic,
  shouldSkipAiAnswerChecker,
} from '@/lib/services/chatbot/chatbot-burst-shortcuts';
import { isHappyOrderReceivedCaption } from '@/lib/services/chatbot/chatbot-closing-classifier';
import type { ChatbotTopicRule } from '@/types';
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

  // Diacritic & ma'am contraction gratitude closings
  for (const msg of [
    "Thank you po ma'am",
    'Thank u po',
    'Ay salamat',
    'Sege mam salamat',
    'Salamat po, no problemo po.',
    'OK po. No problem po. Thank you po',
    "Ok napo ma'am salamat po",
    'salamàt po',
  ]) {
    assert.equal(closingOk(msg), true, `expected Taglish gratitude closing to skip: "${msg}"`);
  }

  // Affirmative + gratitude protection
  assert.equal(
    closingOk('Yes po salamat po', 'Na-ship na po parcel ninyo.'),
    true,
    'affirmative+gratitude after statement should skip'
  );
  assert.equal(
    closingOk('Yes po salamat po', 'Pwede po bang rectangle na lang ang placemat?'),
    false,
    'affirmative+gratitude after non-generic question must NOT skip'
  );

  // Passive acks & patient-wait closings after statement
  const statementReply = 'Na-ship na po parcel ninyo. Hintayin na lang po ang rider.';
  for (const msg of [
    'Noted ms.',
    'Copy po',
    'Ahh ok',
    'Ah ok ....',
    'Okie',
    'Ok lng po',
    'Ok lang po no prob',
    'Ok lng take ur time',
    'Ok lng willing to wait',
    'Ok wait ko nlang',
    'Oky hinty q',
    'Sige po, wait ko na lang po text/call ng rider.',
  ]) {
    assert.equal(closingOk(msg, statementReply), true, `expected passive ack/wait after statement to skip: "${msg}"`);
  }

  // Negative safety cases after statement (must NOT skip)
  for (const msg of ['Opo', 'Yes po', 'Ok po', 'Sige po', 'Cge po', 'Cge po ok lang', 'Opo oks lang', 'Wait ko lang yun ate ko kung sasabay sya']) {
    assert.equal(closingOk(msg, statementReply), false, `unsafe confirmation must NOT skip after statement: "${msg}"`);
  }
  assert.equal(
    isPureCourtesyClosingBurst({
      customerLines: [{ message_text: 'Noted po' }],
      attachmentUrl: null,
      earlierTranscript: [],
      hasActiveOrderDraft: false,
    }),
    false,
    'Noted po with empty earlierTranscript must NOT skip'
  );

  // Happy parcel-received & normalizeSafeOrderClosingTopic
  for (const msg of [
    'Ok n maam recieved n un parcel',
    'Thnx sis Rcvd n item pressure cooker',
    'Tanggap ko na, salamat',
    "Ok napo ma'am received items na po salamat po ng marami",
    'Maam na received na po ng family ko po ang order kung rice barrel …thank you po',
    '[Sent a photo] Natanggap Kona po.. A gift for myself 💐',
    '[Sent a photo] Thank you po received order ☺️☺️ I love it',
  ]) {
    assert.equal(isHappyOrderReceivedCaption(msg), true, `expected happy received caption: "${msg}"`);
  }

  for (const msg of [
    'Ok mam mgkanu po lahat Nakuha kuna mam thank u',
    '[Sent a photo] Ito wala naman po itong takip maam Dumating na order ko',
    '[Sent a photo] Dlawa ang upi',
    'Ok n po tumawag n Doble singil😁Pero ok lng pasko nmn po',
    '[Sent a photo] Paid na po thank u',
    'Thank you po, kelan po darating yung isa?',
    'Received na po. Di gumagana.',
    'Natanggap ko na, not working',
    'Hindi ko pa po natanggap',
    'Di ko pa natanggap yung parcel',
    'Not received yet po',
    'Not yet received po',
    'Received na po, may yupi sa gilid',
    '[Sent a photo] Natanggap ko na po, broken yung handle',
    '[Sent a photo] Received na po, ibang kulay dumating',
    '[Sent a photo] Dumating na po, walang hawakan',
    'Dumating na po order ko, di pa dumating yung isa',
    'Received na po, magkano po next order',
    'Received na po\nMagkano po yung isa pang order',
    'Received na po, gusto ko mag order ulit',
    'Received na po! Gusto ko po bumili ng wok',
  ]) {
    assert.equal(isHappyOrderReceivedCaption(msg), false, `issue/question/payment must NOT match happy received: "${msg}"`);
  }

  assert.equal(isHappyOrderReceivedCaption('Sobrang ganda po, thank you'), true);
  assert.equal(
    isHappyOrderReceivedCaption('Sobrang ganda po, thank you', { requireReceivedSignal: true }),
    false,
    'requireReceivedSignal must reject praise without delivery keyword'
  );

  // Non-`?` Taglish confirmation prompts must block courtesy skip
  for (const [staff, cust] of [
    ['Paki-check po kung tama: 2x Wok 34cm COD', 'Okie'],
    ['Paki-check po kung tama: 2x Wok 34cm COD', 'Noted ms.'],
    ['Paki-send ng screenshot ng bayad po', 'Copy po'],
    ['Anong kulay po', 'Yes po salamat po'],
  ] as const) {
    assert.equal(closingOk(cust, staff), false, `must not skip "${cust}" after prompt "${staff}"`);
  }

  // Happy received photo must NOT fast-route as payment_proof on stale payment_completed thread
  assert.equal(
    isFastRoutePaymentReceiptBurst({
      latestCustomerText: '[Sent a photo] Thank you po received order ☺️☺️ I love it',
      attachmentUrl: img,
      transferReason: 'payment_completed',
    }),
    false,
    'happy parcel-received photo must NOT fast-route as payment_proof'
  );

  const ruleMap = new Map<string, ChatbotTopicRule>([
    [
      'general_greeting',
      {
        topic: 'general_greeting',
        label: 'Greetings',
        description: '',
        enabled: true,
        mode: 'auto_send',
        minConfidence: 0.85,
        updatedAt: '2026-12-23T00:00:00Z',
        updatedByName: null,
      },
    ],
  ]);

  const makeGen = (over: Partial<{ topic: 'order_status' | 'order_intake'; shouldEscalate: boolean; aiFailed: boolean; needed: boolean; draftReply: string }> = {}) => ({
    topic: over.topic ?? ('order_status' as const),
    shouldEscalate: over.shouldEscalate ?? false,
    aiFailed: over.aiFailed ?? false,
    copilotHandoff: { needed: over.needed ?? false, intent: 'none' as const, instruction: null, orderId: null },
    draftReply: over.draftReply ?? 'Maraming salamat po sa tiwala! Enjoy po sa order ninyo! 😊',
  });

  const flipped = makeGen({ topic: 'order_status' });
  assert.equal(
    normalizeSafeOrderClosingTopic({ generated: flipped, latestCustomerText: 'Tanggap ko na, salamat', ruleMap }),
    true
  );
  assert.equal(flipped.topic, 'general_greeting');

  const flippedIntake = makeGen({ topic: 'order_intake' });
  assert.equal(
    normalizeSafeOrderClosingTopic({ generated: flippedIntake, latestCustomerText: 'Salamat po, no problemo po.', ruleMap }),
    true
  );
  assert.equal(flippedIntake.topic, 'general_greeting');

  const stmtTranscript = [{ sender: 'our_bot' as const, text: 'Na-ship na po parcel ninyo.', createdAt: '2026-12-23T00:00:00Z' }];
  const qTranscript = [{ sender: 'our_bot' as const, text: 'Pwede po bang rectangle na lang ang placemat?', createdAt: '2026-12-23T00:00:00Z' }];
  const confirmTranscript = [{ sender: 'agent' as const, text: 'Paki-check po kung tama: 2x Wok 34cm COD', createdAt: '2026-12-23T00:00:00Z' }];

  const flippedYesStmt = makeGen({ topic: 'order_intake' });
  assert.equal(
    normalizeSafeOrderClosingTopic({
      generated: flippedYesStmt,
      latestCustomerText: 'Yes po salamat po',
      ruleMap,
      earlierTranscript: stmtTranscript,
    }),
    true
  );
  assert.equal(flippedYesStmt.topic, 'general_greeting');

  const flippedNotedStmt = makeGen({ topic: 'order_status' });
  assert.equal(
    normalizeSafeOrderClosingTopic({
      generated: flippedNotedStmt,
      latestCustomerText: 'Noted po',
      ruleMap,
      earlierTranscript: stmtTranscript,
    }),
    true
  );
  assert.equal(flippedNotedStmt.topic, 'general_greeting');

  const flippedHappyPhoto = makeGen({ topic: 'order_status' });
  assert.equal(
    normalizeSafeOrderClosingTopic({
      generated: flippedHappyPhoto,
      latestCustomerText: '[Sent a photo] Thank you po received order ☺️☺️ I love it',
      ruleMap,
      attachmentUrl: img,
    }),
    true
  );
  assert.equal(flippedHappyPhoto.topic, 'general_greeting');

  // Context-guarded rejections in normalizeSafeOrderClosingTopic
  for (const [label, opts] of [
    ['yes+thanks after question', { latestCustomerText: 'Yes po salamat po', earlierTranscript: qTranscript }],
    ['yes+thanks without transcript', { latestCustomerText: 'Yes po salamat po' }],
    ['noted without transcript', { latestCustomerText: 'Noted po' }],
    ['wait ack with active order draft', { latestCustomerText: 'Ok wait ko nlang', earlierTranscript: stmtTranscript, hasActiveOrderDraft: true }],
    ['noted after non-? confirm prompt', { latestCustomerText: 'Noted po', earlierTranscript: confirmTranscript }],
    ['captioned thanks with attachment', { latestCustomerText: 'Salamat po', attachmentUrl: img }],
    ['captioned noted with attachment', { latestCustomerText: 'Noted po', attachmentUrl: img, earlierTranscript: stmtTranscript }],
    ['praise without received signal with attachment', { latestCustomerText: '[Sent a photo] I love it!', attachmentUrl: img }],
  ] as const) {
    const gen = makeGen({ topic: 'order_intake' });
    assert.equal(
      normalizeSafeOrderClosingTopic({ generated: gen, ruleMap, ...opts }),
      false,
      `should NOT reclassify (${label})`
    );
    assert.equal(gen.topic, 'order_intake', `topic should stay order_intake (${label})`);
  }

  for (const [label, gen, text] of [
    ['price in draft', makeGen({ draftReply: 'Salamat po! Yung rice barrel ay ₱1,640 po.' }), 'Tanggap ko na, salamat'],
    ['shouldEscalate', makeGen({ shouldEscalate: true }), 'Tanggap ko na, salamat'],
    ['copilotHandoff needed', makeGen({ needed: true }), 'Tanggap ko na, salamat'],
    ['question in message', makeGen(), 'Thank you po, kelan po darating yung isa?'],
    ['damage complaint', makeGen(), '[Sent a photo] Dlawa ang upi'],
    ['missing lid', makeGen(), '[Sent a photo] Ito wala naman po itong takip maam Dumating na order ko'],
    ['double billing', makeGen(), 'Ok n po tumawag n Doble singil😁Pero ok lng pasko nmn po'],
    ['paid receipt', makeGen(), '[Sent a photo] Paid na po thank u'],
    ['mgkanu shorthand', makeGen(), 'Ok mam mgkanu po lahat Nakuha kuna mam thank u'],
  ] as const) {
    assert.equal(
      normalizeSafeOrderClosingTopic({ generated: gen, latestCustomerText: text, ruleMap }),
      false,
      `should NOT reclassify (${label})`
    );
    assert.notEqual(gen.topic, 'general_greeting', `topic should stay unchanged (${label})`);
  }

  console.log('CHATBOT_BURST_SHORTCUTS_TESTS_PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
