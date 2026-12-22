/**
 * Sales Chatbot photo & context accuracy unit tests (no database, no LLM calls).
 * Run: npx tsx scripts/tests/chatbot-photo-accuracy.test.ts
 */
import assert from 'node:assert/strict';
import type { MatchedProductContext } from '@/types';
import {
  applyUnverifiedPhotoGuard,
  selectCandidateReferencePhotos,
  UNVERIFIED_PHOTO_REPLY,
} from '@/lib/services/chatbot/chatbot-photo-guard';
import {
  chatContextForSearch,
  classifyMetaThread,
  earlierTranscriptText,
  isStickerImageUrl,
  isTrivialCustomerMessage,
  pickRecentCustomerImageUrl,
  type ThreadLogRow,
} from '@/lib/services/chatbot/meta-thread-state';
import { isPaymentReceiptCaption } from '@/lib/services/chatbot/chatbot-product-ranking';
import { isTrivialBurst } from '@/lib/services/messenger-ai/messenger-context-builder';

function makeProduct(over: Partial<MatchedProductContext> = {}): MatchedProductContext {
  return {
    productId: 'prod-1',
    parentId: null,
    name: 'Test Wok 34cm',
    variantName: '34cm',
    category: 'Cookware',
    sellingPrice: 570,
    effectivePrice: 570,
    isOnSale: false,
    installmentPrice: null,
    shelfStock: 5,
    availabilityStatus: 'available_on_hand',
    supplierFlagStatus: null,
    supplierFlagNote: null,
    altProductNames: [],
    newPrice: null,
    checkAgainOn: null,
    descriptionSnippet: null,
    matchSource: 'text',
    similarity: undefined,
    imageUrl: 'https://cdn.example.com/wok.jpg',
    ...over,
  };
}

function run() {
  // 1. Exact KZ Dec 7 regression:
  //    - June 2025 message "Meron pong takip" must NOT be included in chatContextForSearch
  //    - Dec 7 [Sent a photo] at 09:05 + transfer + "Hi po.magkano po ganito" at 09:05 recovers the photo
  const kzLogs: ThreadLogRow[] = [
    {
      id: 'old-1',
      sender_type: 'agent',
      message_text: 'Meron pong takip yung ganito po',
      created_at: '2025-06-30T07:52:00Z',
    },
    {
      id: 'photo-1',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-07T09:05:00Z',
      metadata: { image_url: 'https://fbcdn.example.com/kz-item.jpg' },
    },
    {
      id: 'tr-1',
      sender_type: 'agent',
      message_text: 'Your AI agent transferred this chat to you.',
      created_at: '2026-12-07T09:05:10Z',
    },
    {
      id: 'text-1',
      sender_type: 'customer',
      message_text: 'Hi po.magkano po ganito',
      created_at: '2026-12-07T09:05:30Z',
    },
  ];
  const kzBurst = [kzLogs[3]];
  assert.equal(
    pickRecentCustomerImageUrl(kzLogs, kzBurst),
    'https://fbcdn.example.com/kz-item.jpg',
    'must carry over customer photo sent 30s earlier across Meta transfer'
  );

  const kzCls = classifyMetaThread(kzLogs);
  assert.equal(
    chatContextForSearch(kzCls.cleanTranscript, 'Hi po.magkano po ganito', {
      referenceAt: '2026-12-07T09:05:30Z',
    }),
    '',
    'must drop June 2025 message from 14-day fallback search context'
  );

  const kzTranscript = earlierTranscriptText(kzCls.cleanTranscript, '2026-12-07T09:05:00Z');
  assert.ok(kzTranscript.includes('Jun 30, 2025'), 'older transcript lines (>7d) must include date tag');

  // 2. pickRecentCustomerImageUrl boundaries:
  //    - stops at real human agent reply
  //    - ignores photos older than 15 minutes
  //    - skips payment receipt photos
  //    - crosses bot / Meta handoff lines
  const humanStoppedLogs: ThreadLogRow[] = [
    {
      id: 'p1',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-09T10:00:00Z',
      metadata: { image_url: 'https://fbcdn.example.com/old-item.jpg' },
    },
    {
      id: 'a1',
      sender_type: 'agent',
      message_text: 'Hello mam ₱570 po yan',
      created_at: '2026-12-09T10:02:00Z',
    },
    {
      id: 'c2',
      sender_type: 'customer',
      message_text: 'How about this?',
      created_at: '2026-12-09T10:05:00Z',
    },
  ];
  assert.equal(pickRecentCustomerImageUrl(humanStoppedLogs, [humanStoppedLogs[2]]), null);

  //    - skips stickers (saved as photos; Facebook's sticker path /t39.1997-6/)
  const stickerUrl = 'https://scontent.xx.fbcdn.net/v/t39.1997-6/851557_369239266556155_759568595_n.png';
  const stickerLogs: ThreadLogRow[] = [
    {
      id: 's0',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-09T10:00:00Z',
      metadata: { image_url: 'https://fbcdn.example.com/item.jpg' },
    },
    {
      id: 's1',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-09T10:01:00Z',
      metadata: { image_url: stickerUrl },
    },
    { id: 's2', sender_type: 'customer', message_text: 'hm po?', created_at: '2026-12-09T10:02:00Z' },
  ];
  assert.equal(isStickerImageUrl(stickerUrl), true);
  assert.equal(pickRecentCustomerImageUrl(stickerLogs, [stickerLogs[2]]), 'https://fbcdn.example.com/item.jpg');
  assert.equal(pickRecentCustomerImageUrl(stickerLogs.slice(1), [stickerLogs[1], stickerLogs[2]]), null);

  //    - payment words with a price question are a product inquiry, not a receipt caption
  assert.equal(isPaymentReceiptCaption('Magkano po ito? pwede hulog?'), false);
  assert.equal(isPaymentReceiptCaption('bayad ko po'), true);
  assert.equal(isPaymentReceiptCaption('gcash receipt ref 991122'), true);

  const stalePhotoLogs: ThreadLogRow[] = [
    {
      id: 'p1',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-09T10:00:00Z',
      metadata: { image_url: 'https://fbcdn.example.com/stale.jpg' },
    },
    {
      id: 'c2',
      sender_type: 'customer',
      message_text: 'hm po',
      created_at: '2026-12-09T10:20:00Z',
    },
  ];
  assert.equal(pickRecentCustomerImageUrl(stalePhotoLogs, [stalePhotoLogs[1]], 15), null);

  const receiptThenTextLogs: ThreadLogRow[] = [
    {
      id: 'p1',
      sender_type: 'customer',
      message_text: 'gcash receipt ref 123456',
      created_at: '2026-12-09T10:00:00Z',
      metadata: { image_url: 'https://fbcdn.example.com/gcash.jpg' },
    },
    {
      id: 'c2',
      sender_type: 'customer',
      message_text: 'hm po yung isa?',
      created_at: '2026-12-09T10:02:00Z',
    },
  ];
  assert.equal(pickRecentCustomerImageUrl(receiptThenTextLogs, [receiptThenTextLogs[1]]), null);

  const botCrossLogs: ThreadLogRow[] = [
    {
      id: 'p1',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-09T10:00:00Z',
      metadata: { image_url: 'https://fbcdn.example.com/bot-cross.jpg' },
    },
    {
      id: 'b1',
      sender_type: 'agent',
      message_text: 'Sandali lang po, iche-check po natin.',
      created_at: '2026-12-09T10:01:00Z',
      metadata: { sent_by_bot: true },
    },
    {
      id: 'c2',
      sender_type: 'customer',
      message_text: 'hm po ito',
      created_at: '2026-12-09T10:03:00Z',
    },
  ];
  assert.equal(
    pickRecentCustomerImageUrl(botCrossLogs, [botCrossLogs[2]]),
    'https://fbcdn.example.com/bot-cross.jpg'
  );

  // 3. chatContextForSearch keeps recent (<14d) text and drops [Sent a photo]
  const recentCls = classifyMetaThread([
    { id: '1', sender_type: 'customer', message_text: '[Sent a photo]', created_at: '2026-12-08T10:00:00Z' },
    { id: '2', sender_type: 'agent', message_text: 'Available po ang 25kg Rice Barrel', created_at: '2026-12-08T10:05:00Z' },
    { id: '3', sender_type: 'customer', message_text: 'hm po', created_at: '2026-12-09T10:00:00Z' },
  ]);
  const ctxText = chatContextForSearch(recentCls.cleanTranscript, 'hm po', {
    referenceAt: '2026-12-09T10:00:00Z',
  });
  assert.equal(ctxText, 'Available po ang 25kg Rice Barrel');

  // 4. selectCandidateReferencePhotos deduplicates by family, prioritizes visual matches, skips placehold.co
  const refs = selectCandidateReferencePhotos(
    [
      makeProduct({ productId: 't1', parentId: 'fam-a', name: 'Text A1', matchSource: 'text', imageUrl: 'https://placehold.co/400' }),
      makeProduct({ productId: 't2', parentId: 'fam-a', name: 'Text A2', matchSource: 'text', imageUrl: 'https://cdn.example.com/a.jpg' }),
      makeProduct({ productId: 'v1', parentId: 'fam-b', name: 'Visual B1', matchSource: 'image', similarity: 0.78, imageUrl: 'https://cdn.example.com/b1.jpg' }),
      makeProduct({ productId: 'v2', parentId: 'fam-b', name: 'Visual B2', matchSource: 'image', similarity: 0.76, imageUrl: 'https://cdn.example.com/b2.jpg' }),
      makeProduct({ productId: 'v3', parentId: 'fam-c', name: 'Visual C1', matchSource: 'image', similarity: 0.85, imageUrl: 'https://cdn.example.com/c.jpg' }),
      makeProduct({ productId: 't3', parentId: 'fam-d', name: 'Text D1', matchSource: 'text', imageUrl: 'https://cdn.example.com/d.jpg' }),
    ],
    3
  );
  assert.deepEqual(
    refs.map((r) => r.productId),
    ['v3', 'v1', 't2']
  );

  // 5. applyUnverifiedPhotoGuard cases
  // 5a. photoMatchVerified === false + guessed price -> escalated + safe reply
  const g1 = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: 'Hi po.magkano po ganito',
    matchedProducts: [makeProduct({ matchSource: 'text', effectivePrice: 450 })],
    photoMatchVerified: false,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.95,
    draftReply: 'Hello po! Ang HA092 ay ₱450 po.',
  });
  assert.equal(g1.shouldEscalate, true);
  assert.ok(g1.confidence <= 0.6);
  assert.equal(g1.draftReply, UNVERIFIED_PHOTO_REPLY);

  // 5b. Blind photo (customerImageLoaded: false) + no visual match -> escalated + safe reply
  const g2 = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: false,
    latestCustomerText: 'hm po',
    matchedProducts: [makeProduct({ matchSource: 'text', effectivePrice: 450 })],
    photoMatchVerified: true,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.92,
    draftReply: '₱450 po ito.',
  });
  assert.equal(g2.shouldEscalate, true);
  assert.ok(g2.confidence <= 0.55);
  assert.equal(g2.draftReply, UNVERIFIED_PHOTO_REPLY);

  // 5c. No visual match + photoMatchVerified: null + price guess -> guarded
  const g3 = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: 'magkano ganito',
    matchedProducts: [makeProduct({ matchSource: 'text', effectivePrice: 450 })],
    photoMatchVerified: null,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.9,
    draftReply: 'Php 450 po yan.',
  });
  assert.equal(g3.shouldEscalate, true);
  assert.equal(g3.draftReply, UNVERIFIED_PHOTO_REPLY);

  // 5d. Verified photo match -> passes through unchanged
  const g4 = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: 'hm po ito',
    matchedProducts: [makeProduct({ matchSource: 'image', similarity: 0.84, effectivePrice: 1640 })],
    photoMatchVerified: true,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.94,
    draftReply: 'Hello po! Ang 25kg Rice Barrel ay ₱1,640 po.',
  });
  assert.equal(g4.guarded, false);
  assert.equal(g4.shouldEscalate, false);
  assert.equal(g4.draftReply, 'Hello po! Ang 25kg Rice Barrel ay ₱1,640 po.');

  // 5e. Customer explicitly named product -> passes through
  const g5 = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: false,
    latestCustomerText: 'Magkano po rice barrel 25kg?',
    matchedProducts: [makeProduct({ matchSource: 'text', effectivePrice: 1640 })],
    photoMatchVerified: null,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.95,
    draftReply: 'Ang 25kg Rice Barrel ay ₱1,640 po.',
  });
  assert.equal(g5.guarded, false);

  // 5f. Payment receipt -> never blocked by product photo guard
  const g6 = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: 'gcash receipt ref 991122',
    matchedProducts: [],
    photoMatchVerified: null,
    copilotHandoffIntent: 'payment_proof',
    shouldEscalate: true,
    escalationReason: 'Payment proof',
    confidence: 0.95,
    draftReply: 'Salamat po sa receipt! Iche-check po ng team namin.',
  });
  assert.equal(g6.guarded, false);

  // 6. Point 4: payment-terms / method questions without price words must NOT count as receipts,
  //    while real receipts / completed-payment proofs still do.
  assert.equal(isPaymentReceiptCaption('payment terms po?'), false);
  assert.equal(isPaymentReceiptCaption('pwede po ba gcash?'), false);
  assert.equal(isPaymentReceiptCaption('paano po ang payment?'), false);
  assert.equal(isPaymentReceiptCaption('hulog po ba ito?'), false);
  assert.equal(isPaymentReceiptCaption('paorder po nito, gcash'), false);
  assert.equal(isPaymentReceiptCaption('bayad po sa lay-away'), true);
  assert.equal(isPaymentReceiptCaption('nagbayad na po ako para sa installment'), true);
  assert.equal(isPaymentReceiptCaption('gcash po'), true);

  // 7. Point 5: split-message receipt carry-over protection
  const splitReceiptLogs: ThreadLogRow[] = [
    {
      id: 'sr-1',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-09T10:00:00Z',
      metadata: { image_url: 'https://fbcdn.example.com/gcash-split.jpg' },
    },
    {
      id: 'sr-2',
      sender_type: 'customer',
      message_text: 'Ito po bayad ko ref 991122',
      created_at: '2026-12-09T10:00:15Z',
    },
    {
      id: 'sr-3',
      sender_type: 'customer',
      message_text: 'hm po yung isa?',
      created_at: '2026-12-09T10:03:00Z',
    },
  ];
  assert.equal(
    pickRecentCustomerImageUrl(splitReceiptLogs, [splitReceiptLogs[2]]),
    null,
    'must not carry over a receipt photo when its adjacent message has receipt proof'
  );

  const reversedSplitReceiptLogs: ThreadLogRow[] = [
    {
      id: 'rsr-1',
      sender_type: 'customer',
      message_text: 'Bayad ko po sa GCash',
      created_at: '2026-12-09T10:00:00Z',
    },
    {
      id: 'rsr-2',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-09T10:00:20Z',
      metadata: { image_url: 'https://fbcdn.example.com/gcash-split2.jpg' },
    },
    {
      id: 'rsr-3',
      sender_type: 'customer',
      message_text: 'hm po yung isa?',
      created_at: '2026-12-09T10:03:00Z',
    },
  ];
  assert.equal(
    pickRecentCustomerImageUrl(reversedSplitReceiptLogs, [reversedSplitReceiptLogs[2]]),
    null,
    'must not carry over a receipt photo preceded by payment text'
  );

  const splitTermsInquiryLogs: ThreadLogRow[] = [
    {
      id: 'st-1',
      sender_type: 'customer',
      message_text: '[Sent a photo]',
      created_at: '2026-12-09T10:00:00Z',
      metadata: { image_url: 'https://fbcdn.example.com/item-terms.jpg' },
    },
    {
      id: 'st-2',
      sender_type: 'customer',
      message_text: 'pwede po ba hulog?',
      created_at: '2026-12-09T10:00:15Z',
    },
    {
      id: 'st-3',
      sender_type: 'customer',
      message_text: 'hm po ito?',
      created_at: '2026-12-09T10:03:00Z',
    },
  ];
  assert.equal(
    pickRecentCustomerImageUrl(splitTermsInquiryLogs, [splitTermsInquiryLogs[2]]),
    'https://fbcdn.example.com/item-terms.jpg',
    'must still carry over product photo when adjacent message asks payment terms'
  );

  // 8. Point 3: photo guard preserves general policy answers while stripping guessed prices & wrong product names
  const gMulti = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: 'hm po ito? pwede cod at lay-away?',
    matchedProducts: [makeProduct({ name: 'Test Wok 34cm', variantName: '34cm', effectivePrice: 570 })],
    photoMatchVerified: false,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.9,
    draftReply:
      'Ang Test Wok 34cm po ay ₱570. Pwede po ang COD nationwide via J&T or SPX! May 20% down payment din po para sa lay-away, zero interest.',
  });
  assert.equal(gMulti.shouldEscalate, true);
  assert.ok(gMulti.draftReply.startsWith(UNVERIFIED_PHOTO_REPLY));
  assert.ok(!gMulti.draftReply.includes('₱570'), 'must strip guessed price');
  assert.ok(!gMulti.draftReply.includes('Test Wok'), 'must strip wrong product name');
  assert.ok(gMulti.draftReply.includes('COD nationwide'), 'must preserve COD policy answer');
  assert.ok(gMulti.draftReply.includes('20% down payment'), 'must preserve lay-away policy answer');

  const gLeak = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: 'hm ito? pwede cod?',
    matchedProducts: [makeProduct({ name: 'Rice Barrel 25kg', variantName: '25kg', effectivePrice: 1640 })],
    photoMatchVerified: false,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.9,
    draftReply: 'Ang Rice Barrel 25kg ay ₱1,640 at pwede po sa COD. Salamat po!',
  });
  assert.equal(gLeak.draftReply, UNVERIFIED_PHOTO_REPLY, 'must drop policy sentence if it names the unverified product');

  // 9. Point 1: Copilot & Chatbot sticker filtering
  assert.equal(isTrivialCustomerMessage('[Sent a photo]', stickerUrl), true);
  assert.equal(isTrivialBurst([{ text: '[Sent a photo]', imageUrl: stickerUrl }]), true);
  assert.equal(isTrivialBurst([{ text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/real.jpg' }]), false);

  // 10. Happy parcel-received photos bypass unverified-photo escalation when draft has no price
  const gHappyReceived = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: '[Sent a photo] Thank you po received order ☺️☺️ [Sent a photo] Thank you po I love it',
    matchedProducts: [],
    photoMatchVerified: false,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.92,
    draftReply: 'Maraming salamat po sa tiwala! Enjoy po sa order ninyo! 😊',
  });
  assert.equal(gHappyReceived.guarded, false);
  assert.equal(gHappyReceived.shouldEscalate, false);

  const gHappyWithPrice = applyUnverifiedPhotoGuard({
    hasImage: true,
    customerImageLoaded: true,
    latestCustomerText: '[Sent a photo] Thank you po received order ☺️☺️ [Sent a photo] Thank you po I love it',
    matchedProducts: [makeProduct({ effectivePrice: 570 })],
    photoMatchVerified: false,
    copilotHandoffIntent: 'none',
    shouldEscalate: false,
    escalationReason: null,
    confidence: 0.92,
    draftReply: 'Maraming salamat po! Ang wok po ay ₱570.',
  });
  assert.equal(gHappyWithPrice.guarded, true);
  assert.equal(gHappyWithPrice.shouldEscalate, true);

  for (const complaintText of ['Dlawa ang upi', 'wala naman po itong takip']) {
    const gComplaint = applyUnverifiedPhotoGuard({
      hasImage: true,
      customerImageLoaded: true,
      latestCustomerText: `[Sent a photo] ${complaintText}`,
      matchedProducts: [],
      photoMatchVerified: false,
      copilotHandoffIntent: 'none',
      shouldEscalate: false,
      escalationReason: null,
      confidence: 0.9,
      draftReply: 'Pasensya na po, iche-check po ng team namin.',
    });
    assert.equal(gComplaint.guarded, true, `complaint must stay guarded: "${complaintText}"`);
    assert.equal(gComplaint.shouldEscalate, true, `complaint must stay escalated: "${complaintText}"`);
  }

  console.log('CHATBOT_PHOTO_ACCURACY_TESTS_PASSED');
}

run();
