import assert from 'node:assert/strict';
import { buildChatbotPrompt, buildChatbotPromptParts } from '@/lib/services/chatbot/chatbot-persona-prompt';
import { buildCheckerPrompt, buildCheckerPromptParts, compactProductsBlock } from '@/lib/services/chatbot/chatbot-answer-checker-prompt';
import { buildFollowupPromptParts, parseFollowupDraftJson } from '@/lib/services/chatbot/chat-followup-draft';
import {
  embedKnowledgeText,
  KNOWLEDGE_DIM,
  searchVerifiedFaqs,
  sliceNormalizedEmbedding,
} from '@/lib/services/chatbot/chatbot-knowledge-service';
import {
  didPostTextMatchProducts,
  shouldAttachCommentPostImage,
} from '@/lib/services/chatbot/chatbot-comment-reply-service';
import { buildAnalyzerPrompt, buildAnalyzerPromptParts } from '@/lib/services/messenger-ai/messenger-ai-analyzer';
import type { ChatbotSettings, MatchedProductContext, MessengerAiActionType } from '@/types';
import type { BurstContext } from '@/lib/services/messenger-ai/messenger-context-builder';

function makeSettings(): ChatbotSettings {
  return {
    shadowScanEnabled: true,
    autoSendEnabled: true,
    onlyAfterMetaTransfer: true,
    autoResumeOnCustomerReply: true,
    humanPauseHours: 12,
    maxDailyAiCalls: 1200,
    quietWindowSeconds: 30,
    personaName: 'Wais na Nanay',
    defaultHonorific: 'po',
    personaVoicePrompt: 'Warm, practical Filipino cookware helper. '.repeat(25),
    storePolicyPrompt: 'COD nationwide, 20% Lay-away, 50% down Installment over 3 months. '.repeat(35),
    probingStyle: 'hybrid',
    maxQuestionsPerTurn: 1,
    probingPlaybooks: [],
    exampleDialogues: [
      { label: 'Price Check', customer: 'Magkano po 25kg rice barrel?', idealReply: '₱1,640 po ang 25kg rice barrel!' },
    ],
    commentAiEnabled: true,
    commentAutoSendPublic: false,
    commentAutoSendPm: false,
    commentMinConfidence: 0.8,
    answerCheckerMode: 'enforce',
    answerCheckerDailyCap: 600,
    preorderLeadTimeNote: 'Usually 2-3 days processing bago ma-ship.',
    followupAutoSendEnabled: true,
    followupIncludeProductPhoto: true,
  } as ChatbotSettings;
}

function makeProduct(overrides: Partial<MatchedProductContext> = {}): MatchedProductContext {
  return {
    productId: 'prod-1',
    parentId: null,
    name: 'Test Pan',
    variantName: '30cm',
    category: 'Cookware',
    sellingPrice: 1000,
    effectivePrice: 1000,
    isOnSale: false,
    installmentPrice: null,
    newPrice: null,
    shelfStock: 5,
    availabilityStatus: 'available_on_hand',
    altProductNames: [],
    supplierFlagStatus: null,
    supplierFlagNote: null,
    descriptionSnippet: 'Heavy duty stainless steel pan with glass lid and ergonomic handle.',
    imageUrl: null,
    matchSource: 'text',
    ...overrides,
  } as MatchedProductContext;
}

// 1a. Chatbot prompt split keeps systemInstruction identical across customers/transferReasons
const settings = makeSettings();
const cbA = buildChatbotPromptParts({
  settings,
  enabledTopics: ['product_inquiry', 'buying_consultation'],
  context: {
    customer: {
      fullName: 'Juan Dela Cruz',
      hasOverdueLayaway: false,
      hasCompletedInstallment: false,
      orders: [],
      storeCredit: 0,
      interests: [],
      lifeClues: [],
      objectionsAndPainPoints: [],
      unboughtInquiries: [],
      salesTips: [],
    } as never,
    matchedProducts: [makeProduct({ name: 'Rice Barrel 25kg', effectivePrice: 1640 })],
    matchedFaqs: [],
    pastAnswers: [],
    adReferral: null,
    recentPostComment: null,
    allMatchedCategories: ['Cookware'],
  },
  buyerNeeds: {} as never,
  orderDraft: null,
  transferReason: 'ready_to_buy',
  transcriptText: 'Customer: hi',
  latestCustomerText: 'Magkano po 25kg?',
  hasImage: false,
});
const cbB = buildChatbotPromptParts({
  settings,
  enabledTopics: ['product_inquiry', 'buying_consultation'],
  context: {
    customer: null,
    matchedProducts: [],
    matchedFaqs: [],
    pastAnswers: [],
    adReferral: null,
    recentPostComment: null,
    allMatchedCategories: [],
  },
  buyerNeeds: {} as never,
  orderDraft: null,
  transferReason: null,
  transcriptText: '',
  latestCustomerText: 'COD po ba?',
  hasImage: false,
});
assert.equal(cbA.systemInstruction, cbB.systemInstruction, 'Chatbot systemInstruction must be identical across requests');
assert.ok(cbA.systemInstruction.length >= 3000, 'Chatbot systemInstruction should be >= 3000 chars for implicit caching');
assert.equal(cbA.systemInstruction.includes('Juan Dela Cruz'), false);
assert.equal(cbA.systemInstruction.includes('Meta Transfer Context:'), false);
assert.equal(cbA.userPrompt.includes('Juan Dela Cruz'), true);
assert.equal(cbA.userPrompt.includes('Meta Transfer Context: Meta AI transferred this chat (ready_to_buy)'), true);
assert.equal(
  buildChatbotPrompt({
    settings,
    enabledTopics: ['product_inquiry', 'buying_consultation'],
    context: {
      customer: null,
      matchedProducts: [],
      matchedFaqs: [],
      pastAnswers: [],
      adReferral: null,
      recentPostComment: null,
      allMatchedCategories: [],
    },
    buyerNeeds: {} as never,
    orderDraft: null,
    transferReason: null,
    transcriptText: '',
    latestCustomerText: 'COD po ba?',
    hasImage: false,
  }),
  `${cbB.systemInstruction}\n\n${cbB.userPrompt}`
);

// 1b. Answer checker prompt split
const ckA = buildCheckerPromptParts({
  latestCustomerText: 'Magkano 25kg?',
  recentThreadLines: 'Hi',
  draftReply: '₱1,640 po.',
  matchedProducts: [makeProduct({ name: 'Rice Barrel 25kg', effectivePrice: 1640 })],
  matchedFaqs: [],
  preorderLeadTimeNote: settings.preorderLeadTimeNote,
});
const ckB = buildCheckerPromptParts({
  latestCustomerText: 'May warranty?',
  recentThreadLines: '',
  draftReply: 'Yes po.',
  matchedProducts: [],
  matchedFaqs: [],
  preorderLeadTimeNote: settings.preorderLeadTimeNote,
});
assert.equal(ckA.systemInstruction, ckB.systemInstruction);
assert.ok(ckA.systemInstruction.length >= 3000);
assert.equal(ckA.systemInstruction.includes('Rice Barrel 25kg'), false);
assert.equal(ckA.userPrompt.includes('Rice Barrel 25kg'), true);
assert.equal(
  buildCheckerPrompt({
    latestCustomerText: 'May warranty?',
    recentThreadLines: '',
    draftReply: 'Yes po.',
    matchedProducts: [],
    matchedFaqs: [],
    preorderLeadTimeNote: settings.preorderLeadTimeNote,
  }),
  `${ckB.systemInstruction}\n\n${ckB.userPrompt}`
);

// 1c. Follow-up prompt split
const fuA = buildFollowupPromptParts({
  settings,
  stage: 1,
  reason: 'budget',
  products: '- Pan ₱1000',
  recBlock: '',
  repeatInstallmentLine: '\n- REPEAT INSTALLMENT STATUS: Qualified',
  transcript: 'Customer: mahal po',
  customerText: 'mahal po',
});
const fuB = buildFollowupPromptParts({
  settings,
  stage: 3,
  reason: 'asked',
  products: 'None found.',
  recBlock: '',
  repeatInstallmentLine: '',
  transcript: '',
  customerText: 'hm?',
});
assert.equal(fuA.systemInstruction, fuB.systemInstruction);
assert.ok(fuA.systemInstruction.length >= 3000);
assert.equal(fuA.systemInstruction.includes('Touch 1'), false);
assert.equal(fuA.systemInstruction.includes('Budget was the worry'), false);
assert.equal(fuA.userPrompt.includes('Touch 1'), true);
assert.equal(fuB.userPrompt.includes('Touch 3'), true);

// 1d. Copilot Analyzer prompt split
const enabledTypes: MessengerAiActionType[] = ['payment_proof', 'order_edit_items', 'order_cancel'];
const makeBurstCtx = (name: string, excerpt: string): BurstContext => ({
  burst: { psid: '123', logIds: ['1'], messages: [], chatExcerpt: excerpt, attachmentUrl: null },
  customer: { id: null, fullName: name, mobileNumber: null, addressSummary: null, storeCredit: 0 },
  openOrders: [],
  recentClosedOrders: [],
  waitingPrompts: [],
  recentThread: [],
  formattedEarlierThread: '',
  lastStaffQuestion: null,
  chatbotHint: null,
  customerProfileHint: null,
  visualMatchCount: 0,
  candidateVariants: [],
  matchedAliases: [],
  lessons: [],
  assigneeIds: [],
  assigneeName: null,
});
const anA = buildAnalyzerPromptParts(makeBurstCtx('Maria', 'nagsend na po 1000'), enabledTypes, false);
const anB = buildAnalyzerPromptParts(makeBurstCtx('Pedro', 'cancel na po'), enabledTypes, true);
assert.equal(anA.systemInstruction, anB.systemInstruction);
assert.ok(anA.systemInstruction.length >= 3000);
assert.equal(anA.systemInstruction.includes('Maria'), false);
assert.equal(anA.userPrompt.includes('Maria'), true);
assert.equal(buildAnalyzerPrompt(makeBurstCtx('Pedro', 'cancel na po'), enabledTypes, true), `${anB.systemInstruction}\n\n${anB.userPrompt}`);

// 2. compactProductsBlock trimming (#5)
const fillers = Array.from({ length: 25 }, (_, i) =>
  makeProduct({
    productId: `pad-${i}`,
    name: `Filler Item ${i}`,
    variantName: `Size ${i}`,
    effectivePrice: 500 + i,
    sellingPrice: 500 + i,
    descriptionSnippet: `FILLER_SNIPPET_${i}`,
  })
);
const targetItem = makeProduct({
  productId: 'prod-target',
  name: 'Shallow Stockpot 45cm',
  variantName: '45cm',
  effectivePrice: 1750,
  sellingPrice: 1750,
  descriptionSnippet: 'TARGET_SNIPPET_45CM',
});
const trimmed = compactProductsBlock([...fillers, targetItem], 'Ang Shallow Stockpot 45cm po ay ₱1,750.');
const trimmedLines = trimmed.split('\n').filter(Boolean);
assert.equal(trimmedLines.length, 7, 'Should keep 1 mentioned + 6 unmentioned');
assert.equal(trimmed.includes('TARGET_SNIPPET_45CM'), true, 'Mentioned item keeps snippet');
assert.equal(trimmed.includes('FILLER_SNIPPET_'), false, 'Unmentioned items drop snippets');

const twelveMentioned = Array.from({ length: 12 }, (_, i) =>
  makeProduct({
    productId: `rb-${i}`,
    name: `Rice Barrel ${i + 5}kg`,
    variantName: `${i + 5}kg`,
    effectivePrice: 1000 + i * 100,
    sellingPrice: 1000 + i * 100,
  })
);
const multiDraft = twelveMentioned.map((p) => `${p.name} ₱${p.effectivePrice}`).join('\n');
const multiBlock = compactProductsBlock([...twelveMentioned, ...fillers], multiDraft);
const multiLines = multiBlock.split('\n').filter(Boolean);
assert.equal(multiLines.length, 18, 'Should keep all 12 mentioned items + 6 unmentioned');
for (const p of twelveMentioned) {
  assert.equal(multiBlock.includes(p.name), true, `Missing mentioned item ${p.name}`);
}

// 3. sliceNormalizedEmbedding (#6 Option B)
const sample3072 = Array.from({ length: 3072 }, (_, i) => (i < 768 ? 1 : 99));
const sliced = sliceNormalizedEmbedding(sample3072, 768);
assert.ok(sliced && sliced.length === 768);
const normLen = Math.sqrt(sliced.reduce((sum, x) => sum + x * x, 0));
assert.ok(Math.abs(normLen - 1) < 1e-6, `Expected unit vector norm, got ${normLen}`);
assert.equal(sliceNormalizedEmbedding([1, 2, 3], 768), null);
assert.equal(sliceNormalizedEmbedding(null, 768), null);

// 4. shouldAttachCommentPostImage (#7)
const sampleMatch = [makeProduct()];
assert.equal(
  shouldAttachCommentPostImage({
    comment: { postCaption: 'Rice Barrel 25kg heavy duty stainless', postImageUrl: 'https://img/x.jpg' },
    matchedProducts: sampleMatch,
    matchedFromPostText: true,
  }),
  false,
  'Skip image when caption present and post text matched a catalog product'
);
assert.equal(
  shouldAttachCommentPostImage({
    comment: { postCaption: '', postImageUrl: 'https://img/x.jpg' },
    matchedProducts: sampleMatch,
    matchedFromPostText: true,
  }),
  true,
  'Keep image when postCaption is empty'
);
assert.equal(
  shouldAttachCommentPostImage({
    comment: { postCaption: 'Haha viral meme clip', postImageUrl: 'https://img/x.jpg' },
    matchedProducts: sampleMatch,
    matchedFromPostText: false,
  }),
  true,
  'Keep image when match did not come from post text'
);
assert.equal(
  shouldAttachCommentPostImage({
    comment: { postCaption: 'Some caption', postImageUrl: 'https://img/x.jpg' },
    matchedProducts: [],
    matchedFromPostText: false,
  }),
  true,
  'Keep image when no products matched'
);
assert.equal(
  shouldAttachCommentPostImage({
    comment: { postCaption: 'Some caption', postImageUrl: null },
    matchedProducts: [],
    matchedFromPostText: false,
  }),
  false,
  'Do not attach when there is no image URL'
);

// 5. Canonical sorted enabledTypes / enabledTopics & "below" wording (#1 Nitpick 1 & Improvement 3)
const anOrder1 = buildAnalyzerPromptParts(makeBurstCtx('Maria', 'hi'), ['payment_proof', 'order_cancel', 'order_edit_items'], false);
const anOrder2 = buildAnalyzerPromptParts(makeBurstCtx('Maria', 'hi'), ['order_edit_items', 'payment_proof', 'order_cancel'], false);
assert.equal(anOrder1.systemInstruction, anOrder2.systemInstruction, 'enabledTypes order must not change systemInstruction');
assert.equal(anOrder1.systemInstruction.includes('SALES CHATBOT INSTRUCTION below'), true, 'Rule 1 must say below');
assert.equal(anOrder1.systemInstruction.includes('SALES CHATBOT INSTRUCTION above'), false, 'Rule 1 must not say above');

const cbOrder1 = buildChatbotPromptParts({
  settings,
  enabledTopics: ['product_inquiry', 'buying_consultation', 'faq_policy'],
  context: { customer: null, matchedProducts: [], matchedFaqs: [], pastAnswers: [], adReferral: null, recentPostComment: null, allMatchedCategories: [] },
  buyerNeeds: {} as never,
  orderDraft: null,
  transferReason: null,
  transcriptText: '',
  latestCustomerText: 'hi',
  hasImage: false,
});
const cbOrder2 = buildChatbotPromptParts({
  settings,
  enabledTopics: ['faq_policy', 'product_inquiry', 'buying_consultation'],
  context: { customer: null, matchedProducts: [], matchedFaqs: [], pastAnswers: [], adReferral: null, recentPostComment: null, allMatchedCategories: [] },
  buyerNeeds: {} as never,
  orderDraft: null,
  transferReason: null,
  transcriptText: '',
  latestCustomerText: 'hi',
  hasImage: false,
});
assert.equal(cbOrder1.systemInstruction, cbOrder2.systemInstruction, 'enabledTopics order must not change systemInstruction');

// 6. compactProductsBlock stop-word filtering, pinned outbound photos, short words, & derived downpayments (#5 Improvement 4)
const genericFillers = [
  makeProduct({ productId: 'g-1', name: 'Stainless Steel Pan with Lid', variantName: 'Black', effectivePrice: 900, sellingPrice: 900, descriptionSnippet: 'GENERIC_SNIPPET_1' }),
  makeProduct({ productId: 'g-2', name: 'Kaisa Villa Black Set', variantName: 'Heavy Duty', effectivePrice: 950, sellingPrice: 950, descriptionSnippet: 'GENERIC_SNIPPET_2' }),
];
const genericDraft = 'Stainless po ito with free guide, heavy duty black.';
const genericBlock = compactProductsBlock(genericFillers, genericDraft);
assert.equal(genericBlock.includes('GENERIC_SNIPPET_'), false, 'Generic cookware words must not keep snippets');

const pinnedPhotoItem = makeProduct({
  productId: 'photo-pin',
  name: 'Mystery Appliance',
  variantName: 'Standard',
  effectivePrice: 4444,
  sellingPrice: 4444,
  descriptionSnippet: 'PINNED_PHOTO_SNIPPET',
});
const pinnedBlock = compactProductsBlock([...fillers, pinnedPhotoItem], 'Ito po ang photo.', ['photo-pin']);
assert.equal(pinnedBlock.includes('PINNED_PHOTO_SNIPPET'), true, 'Pinned outbound photo product must keep snippet');

const shortWordProds = [
  makeProduct({ productId: 'sw-8l', name: 'Pressure Stockpot 8L', variantName: '8L', effectivePrice: 2222, sellingPrice: 2222, descriptionSnippet: 'SNIPPET_8L' }),
  makeProduct({ productId: 'sw-wok', name: 'Cast Iron Wok', variantName: '32cm', effectivePrice: 3333, sellingPrice: 3333, descriptionSnippet: 'SNIPPET_WOK' }),
  makeProduct({ productId: 'sw-dp', name: 'Rice Barrel 25kg', variantName: '25kg', effectivePrice: 1640, sellingPrice: 1640, descriptionSnippet: 'SNIPPET_DP_328' }),
];
const shortBlock = compactProductsBlock([...fillers, ...shortWordProds], 'Available po yung 8L at wok, ₱328 down sa lay-away.');
assert.equal(shortBlock.includes('SNIPPET_8L'), true, 'Short unit token 8L must match');
assert.equal(shortBlock.includes('SNIPPET_WOK'), true, 'Short product word wok must match');
assert.equal(shortBlock.includes('SNIPPET_DP_328'), true, '20% lay-away downpayment ₱328 must keep ₱1,640 item');

// 7. didPostTextMatchProducts guards against commenter size tokens on generic captions (#7 Improvement 2)
const riceBarrel = makeProduct({ name: 'Stainless Rice Barrel', variantName: '25kg' });
const vichelena = makeProduct({ name: 'Vichelena Casserole', variantName: '32cm' });
assert.equal(
  didPostTextMatchProducts('Available today! Heavy duty stainless!', [riceBarrel]),
  false,
  'Generic caption must not count as a post-text product match'
);
assert.equal(
  didPostTextMatchProducts('Stainless Rice Barrel Heavy Duty', [riceBarrel]),
  true,
  'Specific product caption must match'
);
assert.equal(
  didPostTextMatchProducts('Kaldero promo!', [vichelena]),
  true,
  'Synonym kaldero must match Vichelena Casserole'
);

// 8. parseFollowupDraftJson handles plain, fenced, and malformed JSON (Wave 1 Improvement 5)
assert.equal(parseFollowupDraftJson('{"draft":"Hi po!"}'), 'Hi po!');
assert.equal(parseFollowupDraftJson('```json\n{"draft":"Hello po!"}\n```'), 'Hello po!');
assert.equal(parseFollowupDraftJson('{bad json'), null);
assert.equal(parseFollowupDraftJson('   '), null);

// 9. embedKnowledgeText retries on 503 using gemini-embedding-001 only, and searchVerifiedFaqs guards dim (#6B Improvement 1 & Nitpick 3)
async function runAsyncEmbeddingTests(): Promise<void> {
  const origFetch = globalThis.fetch;
  const origKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  const calledUrls: string[] = [];
  let attempt = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);
    attempt++;
    if (attempt === 1) {
      return new Response('overloaded', { status: 503 });
    }
    return new Response(
      JSON.stringify({ embedding: { values: Array.from({ length: KNOWLEDGE_DIM }, () => 1) } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const vec = await embedKnowledgeText('magkano rice barrel', 'RETRIEVAL_QUERY');
    assert.ok(vec && vec.length === KNOWLEDGE_DIM, 'Expected 3072-dim vector after retry');
    assert.equal(calledUrls.length, 2, 'Should retry once after 503');
    assert.equal(
      calledUrls.every((u) => u.includes('gemini-embedding-001') && !u.includes('gemini-embedding-2-preview')),
      true,
      'Must use gemini-embedding-001 only'
    );

    calledUrls.length = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calledUrls.push(String(input));
      return new Response('down', { status: 503 });
    }) as typeof fetch;
    const failedVec = await embedKnowledgeText('magkano rice barrel', 'RETRIEVAL_QUERY');
    assert.equal(failedVec, null, 'Expected null after 3x 503');
    assert.equal(calledUrls.length, 3, 'Should attempt exactly 3 times');
    assert.equal(
      calledUrls.every((u) => u.includes('gemini-embedding-001') && !u.includes('gemini-embedding-2-preview')),
      true,
      'Must never fall back to gemini-embedding-2-preview'
    );

    let rpcCalled = false;
    const mockSupabase = {
      rpc: async () => {
        rpcCalled = true;
        return { data: [], error: null };
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            limit: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    } as never;
    await searchVerifiedFaqs(mockSupabase, 'test query', 4, {
      precomputedEmbedding: Array.from({ length: 768 }, () => 0.1),
    });
    assert.equal(rpcCalled, false, 'searchVerifiedFaqs must skip match_knowledge RPC on wrong vector dimension');
  } finally {
    globalThis.fetch = origFetch;
    if (origKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origKey;
  }

  console.log('GEMINI_COST_OPTIMIZATIONS_TESTS_PASSED');
}

runAsyncEmbeddingTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
