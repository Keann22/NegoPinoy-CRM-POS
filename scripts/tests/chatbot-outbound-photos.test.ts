/**
 * Chatbot outbound product photo sending & Lyn Sisduma regression unit tests
 * (zero DB, zero network, zero LLM calls).
 * Run: npx tsx scripts/tests/chatbot-outbound-photos.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatbotSettings, MatchedProductContext, PendingHandoff } from '@/types';
import {
  fetchImageUnderPancakeLimit,
  isPhotoRequestText,
  resolveOutboundProductPhotos,
  sendChatbotProductPhotos,
} from '@/lib/services/chatbot/chatbot-photo-sender';
import { isNudgeAboutPending } from '@/lib/services/chatbot/chatbot-pending-handoff';
import { chatContextForSearchWithMeta } from '@/lib/services/chatbot/meta-thread-transcript';
import { buildChatbotPrompt } from '@/lib/services/chatbot/chatbot-persona-prompt';
import { buildCheckerPrompt } from '@/lib/services/chatbot/chatbot-answer-checker-prompt';
import { PANCAKE_MAX_IMAGE_BYTES } from '@/lib/services/pancake/pancake-client';

function makeProduct(overrides: Partial<MatchedProductContext> & { productId: string; name: string }): MatchedProductContext {
  return {
    parentId: '12bd7dd6-5cc8-4617-9bc9-a99d9e6bb870',
    variantName: null,
    category: 'Cookware',
    sellingPrice: 2250,
    effectivePrice: 2250,
    isOnSale: false,
    installmentPrice: 2450,
    shelfStock: 1,
    availabilityStatus: 'available_on_hand',
    supplierFlagStatus: null,
    supplierFlagNote: null,
    altProductNames: [],
    newPrice: null,
    checkAgainOn: null,
    descriptionSnippet: 'Stainless steel cookware set',
    matchSource: 'text',
    imageUrl: 'https://sgkjdtwqqbrpmrfukhja.supabase.co/storage/v1/object/public/products/1781944400206-b31yw.png',
    ...overrides,
  };
}

const VICHELENA_PRODUCTS: MatchedProductContext[] = [
  makeProduct({
    productId: '677d5570-d9ec-4b90-93e4-82251fa03f27',
    name: 'VICHELENA COOKWARE SETS  - (V12)',
    variantName: '(V12)',
    sellingPrice: 3420,
    effectivePrice: 3420,
    imageUrl: 'https://sgkjdtwqqbrpmrfukhja.supabase.co/storage/v1/object/public/products/1781944400206-b31yw.png',
  }),
  makeProduct({
    productId: '415b1ed0-e451-4a31-a7c6-e31187c270f6',
    name: 'VICHELENA COOKWARE SETS  - (V8)',
    variantName: '(V8)',
    sellingPrice: 2350,
    effectivePrice: 2350,
    imageUrl: 'https://sgkjdtwqqbrpmrfukhja.supabase.co/storage/v1/object/public/products/1797324699607-xejf8f.jpg',
  }),
  makeProduct({
    productId: '6b69b016-2a04-4183-8149-32732739ef91',
    name: 'VICHELENA COOKWARE SETS  - (VL8)',
    variantName: '(VL8)',
    sellingPrice: 2250,
    effectivePrice: 2250,
    imageUrl: 'https://sgkjdtwqqbrpmrfukhja.supabase.co/storage/v1/object/public/products/1781944432823-r6o4m8.png',
  }),
  makeProduct({
    productId: 'e972694c-3069-4040-b22d-532887523e6e',
    name: 'VICHELENA COOKWARE SETS  - (V6)',
    variantName: '(V6)',
    sellingPrice: 1850,
    effectivePrice: 1850,
    imageUrl: 'https://sgkjdtwqqbrpmrfukhja.supabase.co/storage/v1/object/public/products/1781944411022-4bpc1a.png',
  }),
];

async function run() {
  let passed = 0;

  // 1. isPhotoRequestText positives & negatives
  assert.equal(isPhotoRequestText('Can you send a photo of the set?'), true);
  assert.equal(isPhotoRequestText('Patingin po ng actual pic ng V12'), true);
  assert.equal(isPhotoRequestText('Pwede makita itsura nyan?'), true);
  assert.equal(isPhotoRequestText('sample po ng picture'), true);
  assert.equal(isPhotoRequestText('Show me the sizes'), true);
  assert.equal(isPhotoRequestText('Magkano po yung 12pcs?'), false);
  assert.equal(isPhotoRequestText('Pasend po ng GCash number'), false);
  assert.equal(isPhotoRequestText('May video po ba kayo nito?'), false);
  assert.equal(isPhotoRequestText('Can you send a photo or video?'), true);
  passed++;

  // 2. resolveOutboundProductPhotos
  const resolvedAll = resolveOutboundProductPhotos({
    requestedProductIds: [
      ...VICHELENA_PRODUCTS.map((p) => p.productId),
      'unknown-id-123',
      VICHELENA_PRODUCTS[0].productId, // duplicate ID
    ],
    matchedProducts: [
      ...VICHELENA_PRODUCTS,
      makeProduct({
        productId: 'no-photo-id',
        name: 'No Photo Product',
        imageUrl: null,
      }),
    ],
    latestCustomerText: 'Can you send a photo of the set?',
  });
  assert.equal(resolvedAll.length, 4);
  assert.deepEqual(
    resolvedAll.map((p) => p.productId),
    VICHELENA_PRODUCTS.map((p) => p.productId)
  );

  // Duplicate URL deduplication & unknown/no-photo rejection
  const dupUrlProducts: MatchedProductContext[] = [
    VICHELENA_PRODUCTS[0],
    makeProduct({
      productId: 'dup-url-prod',
      name: 'Duplicate URL Item',
      imageUrl: VICHELENA_PRODUCTS[0].imageUrl,
    }),
    makeProduct({
      productId: 'no-img-prod',
      name: 'No Image Item',
      imageUrl: '',
    }),
  ];
  const deduped = resolveOutboundProductPhotos({
    requestedProductIds: ['677d5570-d9ec-4b90-93e4-82251fa03f27', 'dup-url-prod', 'no-img-prod', 'missing'],
    matchedProducts: dupUrlProducts,
    latestCustomerText: 'Patingin ng picture',
  });
  assert.equal(deduped.length, 1);

  // Gates: overdue layaway, checkerBlocked, non-photo request, hard escalation
  assert.equal(
    resolveOutboundProductPhotos({
      requestedProductIds: [VICHELENA_PRODUCTS[0].productId],
      matchedProducts: VICHELENA_PRODUCTS,
      latestCustomerText: 'Can you send a photo?',
      hasOverdueLayaway: true,
    }).length,
    0
  );
  assert.equal(
    resolveOutboundProductPhotos({
      requestedProductIds: [VICHELENA_PRODUCTS[0].productId],
      matchedProducts: VICHELENA_PRODUCTS,
      latestCustomerText: 'Can you send a photo?',
      checkerBlocked: true,
    }).length,
    0
  );
  assert.equal(
    resolveOutboundProductPhotos({
      requestedProductIds: [VICHELENA_PRODUCTS[0].productId],
      matchedProducts: VICHELENA_PRODUCTS,
      latestCustomerText: 'Magkano po?',
    }).length,
    0
  );
  assert.equal(
    resolveOutboundProductPhotos({
      requestedProductIds: [VICHELENA_PRODUCTS[0].productId],
      matchedProducts: VICHELENA_PRODUCTS,
      latestCustomerText: 'Can you send a photo?',
      shouldEscalate: true,
      allowWithSoftEscalation: false,
    }).length,
    0
  );
  passed++;

  // 3. isNudgeAboutPending Lyn Sisduma regression
  const lynPending: PendingHandoff = {
    items: [
      { question: 'How many pieces are included', reason: 'Price not in catalog', passedAt: '2026-12-20T08:25:26.770Z' },
      { question: 'Whats the price of this set', reason: 'Price not in catalog', passedAt: '2026-12-20T08:25:26.770Z' },
    ],
    cardId: 'cfbecd4c-7249-46a2-a650-27db8215811b',
    holdingSentAt: '2026-12-20T08:25:26.770Z',
    reassuredAt: null,
  };
  assert.equal(
    isNudgeAboutPending({
      aboutPending: true,
      latestCustomerText: 'Can you send a photo of the set?',
      pending: lynPending,
      hasOutboundPhotos: false,
    }),
    false
  );
  assert.equal(
    isNudgeAboutPending({
      aboutPending: true,
      latestCustomerText: 'update po?',
      pending: lynPending,
      hasOutboundPhotos: false,
    }),
    true
  );
  passed++;

  // 4. chatContextForSearchWithMeta Lyn Sisduma regression
  const searchCtx = chatContextForSearchWithMeta(
    [
      {
        sender: 'agent',
        text: 'Ito po yung sizes na available for the Premium Stainless Wokpan ni Ms. D',
        createdAt: '2026-12-15T09:10:32.981Z',
        hasImage: false,
      },
      {
        sender: 'bot',
        text: 'Hello po! Sandali lang po, ipinasa ko na po ang inyong tanong sa aming sales team para masagot kayo nang tama at kumpleto. Salamat po sa pasensya!',
        createdAt: '2026-12-20T08:25:27.791Z',
        hasImage: false,
      },
    ],
    'Can you send a photo of the set?',
    { referenceAt: '2026-12-20T08:33:12.000Z' }
  );
  assert.equal(searchCtx.latestAt, '2026-12-15T09:10:32.981Z');
  assert.ok(!searchCtx.text.includes('Sandali lang po'));
  passed++;

  // 5. fetchImageUnderPancakeLimit direct vs Supabase render resize fallback
  const smallBytes = new Uint8Array(1200).fill(1);
  const tooBigBytes = new Uint8Array(PANCAKE_MAX_IMAGE_BYTES + 100).fill(2);
  const seenFetchUrls: string[] = [];
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seenFetchUrls.push(url);
    if (url.includes('/storage/v1/object/public/')) {
      return new Response(tooBigBytes, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (url.includes('/storage/v1/render/image/public/') && url.includes('width=800')) {
      return new Response(tooBigBytes, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response(smallBytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  }) as typeof fetch;

  const resizedImg = await fetchImageUnderPancakeLimit(
    'https://sgkjdtwqqbrpmrfukhja.supabase.co/storage/v1/object/public/products/1781944411022-4bpc1a.png',
    mockFetch
  );
  assert.ok(resizedImg);
  assert.equal(resizedImg.mimeType, 'image/jpeg');
  assert.equal(seenFetchUrls.length, 3); // original -> width=800 -> width=600
  assert.equal(await fetchImageUnderPancakeLimit('http://insecure.example.com/a.jpg', mockFetch), null);
  passed++;

  // 6. sendChatbotProductPhotos sequential Pancake send + 24h guard + all-failed
  const sentCalls: Array<{ contentIds: string[] }> = [];
  const loggedRows: Array<{ fbMid: string | null; extraMeta?: Record<string, unknown> }> = [];
  let seq = 0;
  const smallFetch = (async () =>
    new Response(smallBytes, { status: 200, headers: { 'content-type': 'image/png' } })) as typeof fetch;
  const mockSupabase = {} as SupabaseClient;

  const sendOk = await sendChatbotProductPhotos(mockSupabase, {
    psid: '29223081530725909',
    customerName: 'Lyn Sisduma',
    replyId: 'reply-1',
    photos: resolvedAll.slice(0, 2),
    lastCustomerMsgAt: new Date(Date.now() - 60_000).toISOString(),
    fetchImpl: smallFetch,
    uploadFn: async () => ({ ok: true, contentId: `cid-${++seq}` }),
    sendMediaFn: async ({ contentIds }) => {
      sentCalls.push({ contentIds });
      return { ok: true, messageId: `m_${contentIds[0]}` };
    },
    logSentRowFn: async (_sb, p) => {
      loggedRows.push({ fbMid: p.fbMid, extraMeta: p.extraMeta });
    },
  });
  assert.equal(sendOk.ok, true);
  assert.equal(sendOk.sentPhotos.length, 2);
  assert.deepEqual(sentCalls, [{ contentIds: ['cid-1'] }, { contentIds: ['cid-2'] }]);
  assert.equal(loggedRows[0].fbMid, 'm_cid-1');
  assert.equal(loggedRows[1].fbMid, 'm_cid-2');
  assert.equal(loggedRows[0].extraMeta?.bot_sent_photo, true);

  // 24h window guard
  const expiredRes = await sendChatbotProductPhotos(mockSupabase, {
    psid: '29223081530725909',
    customerName: 'Lyn Sisduma',
    photos: resolvedAll.slice(0, 1),
    lastCustomerMsgAt: new Date(Date.now() - 25 * 3_600_000).toISOString(),
    uploadFn: async () => ({ ok: true, contentId: 'cid-x' }),
    sendMediaFn: async () => ({ ok: true, messageId: 'm_x' }),
    logSentRowFn: async () => undefined,
  });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.sentPhotos.length, 0);

  // All-failed return
  const failedRes = await sendChatbotProductPhotos(mockSupabase, {
    psid: '29223081530725909',
    customerName: 'Lyn Sisduma',
    photos: resolvedAll.slice(0, 1),
    lastCustomerMsgAt: new Date(Date.now() - 60_000).toISOString(),
    fetchImpl: smallFetch,
    uploadFn: async () => ({ ok: false, contentId: null, error: 'Upload failed' }),
    sendMediaFn: async () => ({ ok: true, messageId: 'm_never' }),
    logSentRowFn: async () => undefined,
  });
  assert.equal(failedRes.ok, false);
  assert.equal(failedRes.sentPhotos.length, 0);
  passed++;

  // 7. buildChatbotPrompt & buildCheckerPrompt photo fields
  const dummySettings = {
    id: 1,
    autoSendEnabled: true,
    shadowScanEnabled: true,
    onlyAfterMetaTransfer: false,
    quietWindowSeconds: 30,
    humanPauseHours: 12,
    maxDailyAiCalls: 250,
    lastAutoScanAt: null,
    preorderLeadTimeNote: 'Available po! Usually 2-3 days processing.',
    storePolicyPrompt: 'COD nationwide.',
    personaName: 'Negosyanteng Pinoy',
    defaultHonorific: 'Ma\'am/Sir',
    personaVoicePrompt: 'Warm Taglish.',
    probingStyle: 'smart_hybrid',
    maxQuestionsPerTurn: 2,
    probingPlaybooks: [],
    exampleDialogues: [],
    escalationHandoffSendEnabled: true,
    escalationHandoffMessage: 'Sandali lang po.',
    escalationTelegramEnabled: false,
    escalateDraftOnlyTopics: true,
    commentAiEnabled: false,
    commentAutoReplyPublic: false,
    commentAutoSendPm: false,
    commentMinConfidence: 0.85,
    followupAutoSendEnabled: false,
    followupStage3Enabled: false,
    followupIncludeProductPhoto: false,
    shopLinksEnabled: false,
    shopAutoCreateSukiCod: false,
    shopBaseUrl: null,
    answerCheckerMode: 'enforce',
    answerCheckerDailyCap: 300,
    updatedAt: '2026-12-20T00:00:00Z',
    updatedByName: null,
  } as ChatbotSettings;

  const promptText = buildChatbotPrompt({
    settings: dummySettings,
    enabledTopics: ['product_inquiry'],
    context: {
      customer: null,
      matchedProducts: [
        VICHELENA_PRODUCTS[0],
        makeProduct({ productId: 'no-pic', name: 'No Pic Item', imageUrl: null }),
      ],
      matchedFaqs: [],
      pastAnswers: [],
      adReferral: null,
      recentPostComment: null,
      allMatchedCategories: ['Cookware'],
    },
    buyerNeeds: {},
    orderDraft: null,
    transferReason: null,
    transcriptText: '',
    latestCustomerText: 'Can you send a photo of the set?',
    hasImage: false,
  });
  assert.ok(promptText.includes('HasPhoto=yes'));
  assert.ok(promptText.includes('HasPhoto=no'));
  assert.ok(promptText.includes('"send_photo_product_ids"'));

  const checkerPrompt = buildCheckerPrompt({
    latestCustomerText: 'Can you send a photo of the set?',
    recentThreadLines: '',
    draftReply: 'Ito po ang photo ng Vichelena V12 (₱3,420)!',
    matchedProducts: [VICHELENA_PRODUCTS[0]],
    matchedFaqs: [],
    outboundPhotos: [
      {
        productId: VICHELENA_PRODUCTS[0].productId,
        productName: VICHELENA_PRODUCTS[0].name,
        imageUrl: VICHELENA_PRODUCTS[0].imageUrl!,
      },
    ],
  });
  assert.ok(checkerPrompt.includes('Outbound Product Photos Attached: VICHELENA COOKWARE SETS  - (V12)'));
  passed++;

  console.log(`chatbot-outbound-photos.test.ts: ${passed}/7 groups passed.`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
