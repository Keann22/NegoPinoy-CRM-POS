import assert from 'node:assert/strict';
import {
  buildExplicitCacheCreateBody,
  buildGenerateContentBody,
  clearExplicitCacheMemoryForTests,
  EXPLICIT_CACHE_MIN_CHARS,
  getOrCreateExplicitCache,
  invalidateExplicitCache,
  isCachedContentError,
} from '@/lib/ai/gemini-context-cache';
import {
  parseCopilotScreenerJson,
  resolveCopilotThinkingBudget,
  screenBurstWithLiteModel,
  shouldBypassCopilotScreener,
} from '@/lib/services/messenger-ai/copilot-prefilter';
import {
  buildChatbotPromptParts,
  trimEarlierTranscript,
} from '@/lib/services/chatbot/chatbot-persona-prompt';
import { shouldSkipAiAnswerChecker } from '@/lib/services/chatbot/chatbot-burst-shortcuts';
import type { BurstContext } from '@/lib/services/messenger-ai/messenger-context-builder';
import type { ChatbotSettings, MatchedProductContext } from '@/types';

function makeBurstCtx(overrides: Partial<BurstContext> = {}): BurstContext {
  return {
    burst: {
      psid: 'psid-1',
      logIds: ['l1'],
      messages: [{ id: 'l1', text: 'Magkano po yung 32cm?', createdAt: '2026-12-23T01:00:00Z', imageUrl: null }],
      chatExcerpt: 'Magkano po yung 32cm?',
      attachmentUrl: null,
    },
    customer: { id: 'c1', fullName: 'Juan Dela Cruz' },
    openOrders: [],
    recentClosedOrders: [],
    waitingPrompts: [],
    candidateVariants: [],
    matchedAliases: [],
    lessons: [],
    recentThread: [],
    formattedEarlierThread: '',
    lastStaffQuestion: null,
    visualMatchCount: 0,
    assigneeIds: [],
    assigneeName: null,
    chatbotHint: null,
    ...overrides,
  } as BurstContext;
}

function makeSettings(): ChatbotSettings {
  return {
    shadowScanEnabled: true,
    autoSendEnabled: true,
    onlyAfterMetaTransfer: false,
    autoResumeOnCustomerReply: true,
    humanPauseHours: 12,
    maxDailyAiCalls: 1200,
    quietWindowSeconds: 30,
    personaName: 'Wais na Nanay',
    defaultHonorific: 'po',
    personaVoicePrompt: 'Warm, practical Filipino cookware helper.',
    storePolicyPrompt: 'COD nationwide, 20% Lay-away, 50% down Installment.',
    probingStyle: 'smart_hybrid',
    maxQuestionsPerTurn: 1,
    probingPlaybooks: [],
    exampleDialogues: [],
    commentAiEnabled: true,
    commentAutoSendPublic: false,
    commentAutoSendPm: false,
    commentMinConfidence: 0.8,
    answerCheckerMode: 'enforce',
    answerCheckerDailyCap: 600,
    preorderLeadTimeNote: 'Usually 2-3 days processing.',
    followupAutoSendEnabled: true,
    followupIncludeProductPhoto: true,
  } as ChatbotSettings;
}

function makeProduct(overrides: Partial<MatchedProductContext> = {}): MatchedProductContext {
  return {
    productId: 'p1',
    parentId: 'parent-wok',
    name: 'Stainless Wok 32cm',
    variantName: '32cm',
    category: 'Cookware',
    sellingPrice: 1200,
    effectivePrice: 1000,
    isOnSale: true,
    installmentPrice: null,
    newPrice: null,
    shelfStock: 5,
    availabilityStatus: 'available_on_hand',
    altProductNames: [],
    supplierFlagStatus: null,
    supplierFlagNote: null,
    descriptionSnippet: 'Heavy duty tri-ply stainless steel wok with tempered glass lid.',
    imageUrl: 'https://example.com/wok.jpg',
    matchSource: 'text',
    ...overrides,
  } as MatchedProductContext;
}

async function run() {
  // 1. buildExplicitCacheCreateBody
  const createBody = buildExplicitCacheCreateBody({
    model: 'gemini-2.5-flash',
    displayName: 'chatbot_reply-abc12345',
    systemHeader: 'Header instruction',
    staticPromptText: 'Static rules here',
    ttlSeconds: 1800,
  });
  assert.equal(createBody.model, 'models/gemini-2.5-flash');
  assert.equal(createBody.ttl, '1800s');
  const sysInst = createBody.systemInstruction as { parts: Array<{ text: string }> };
  assert.equal(sysInst.parts[0].text, 'Static rules here');
  const contents = createBody.contents as Array<{ role: string; parts: Array<{ text: string }> }>;
  assert.equal(contents.length, 2);
  assert.equal(contents[0].role, 'user');
  assert.equal(contents[1].role, 'model');
  assert.equal(contents[1].parts[0].text, '{"status":"ready"}');

  // 2. buildGenerateContentBody
  const cachedReq = buildGenerateContentBody({
    cachedContentName: 'cachedContents/xyz',
    systemInstruction: 'SHOULD BE OMITTED',
    parts: [{ text: 'hello' }],
    generationConfig: { temperature: 0 },
  });
  assert.equal(cachedReq.cachedContent, 'cachedContents/xyz');
  assert.equal('systemInstruction' in cachedReq, false);

  const uncachedReq = buildGenerateContentBody({
    cachedContentName: null,
    systemInstruction: 'INCLUDED',
    parts: [{ text: 'hello' }],
    generationConfig: { temperature: 0 },
  });
  assert.equal('cachedContent' in uncachedReq, false);
  assert.deepEqual(uncachedReq.systemInstruction, { parts: [{ text: 'INCLUDED' }] });

  // 3. isCachedContentError
  assert.equal(isCachedContentError(404, 'CachedContent not found'), true);
  assert.equal(isCachedContentError(400, 'cachedContents expired'), true);
  assert.equal(isCachedContentError(403, 'Permission denied on cachedContent'), true);
  assert.equal(isCachedContentError(429, 'cachedContent quota exceeded'), false);
  assert.equal(isCachedContentError(500, 'Internal cachedContent error'), false);

  // 4. getOrCreateExplicitCache: memory hit, disabled flag, fail-open + 400 cooldown, invalidation
  clearExplicitCacheMemoryForTests();
  const longStatic = 'A'.repeat(EXPLICIT_CACHE_MIN_CHARS + 100);
  let fetchCalls = 0;
  const okFetch = (async () => {
    fetchCalls++;
    return new Response(
      JSON.stringify({
        name: 'cachedContents/test-123',
        expireTime: new Date(Date.now() + 3600_000).toISOString(),
        usageMetadata: { totalTokenCount: 4000 },
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const prevCacheEnv = process.env.GEMINI_EXPLICIT_CACHE_ENABLED;
  process.env.GEMINI_EXPLICIT_CACHE_ENABLED = 'false';
  assert.equal(
    await getOrCreateExplicitCache({
      apiKey: 'k',
      cacheKey: 'chatbot_reply',
      model: 'gemini-2.5-flash',
      systemHeader: 'h',
      staticPromptText: longStatic,
      fetchFn: okFetch,
    }),
    null
  );
  assert.equal(fetchCalls, 0);
  delete process.env.GEMINI_EXPLICIT_CACHE_ENABLED;

  const first = await getOrCreateExplicitCache({
    apiKey: 'k',
    cacheKey: 'chatbot_reply',
    model: 'gemini-2.5-flash',
    systemHeader: 'h',
    staticPromptText: longStatic,
    fetchFn: okFetch,
  });
  const second = await getOrCreateExplicitCache({
    apiKey: 'k',
    cacheKey: 'chatbot_reply',
    model: 'gemini-2.5-flash',
    systemHeader: 'h',
    staticPromptText: longStatic,
    fetchFn: okFetch,
  });
  assert.equal(first, 'cachedContents/test-123');
  assert.equal(second, 'cachedContents/test-123');
  assert.equal(fetchCalls, 1);

  await invalidateExplicitCache({
    cacheKey: 'chatbot_reply',
    model: 'gemini-2.5-flash',
    systemHeader: 'h',
    staticPromptText: longStatic,
  });
  const third = await getOrCreateExplicitCache({
    apiKey: 'k',
    cacheKey: 'chatbot_reply',
    model: 'gemini-2.5-flash',
    systemHeader: 'h',
    staticPromptText: longStatic,
    fetchFn: okFetch,
  });
  assert.equal(third, 'cachedContents/test-123');
  assert.equal(fetchCalls, 2);

  // 400 / 403 / 429 failure triggers cooldown
  for (const status of [400, 403, 429]) {
    clearExplicitCacheMemoryForTests();
    let failCalls = 0;
    const failFetch = (async () => {
      failCalls++;
      return new Response(`err ${status}`, { status });
    }) as typeof fetch;
    assert.equal(
      await getOrCreateExplicitCache({
        apiKey: 'k',
        cacheKey: 'copilot_analyzer',
        model: 'gemini-2.5-flash',
        systemHeader: 'h',
        staticPromptText: longStatic,
        fetchFn: failFetch,
      }),
      null
    );
    assert.equal(
      await getOrCreateExplicitCache({
        apiKey: 'k',
        cacheKey: 'copilot_analyzer',
        model: 'gemini-2.5-flash',
        systemHeader: 'h',
        staticPromptText: longStatic,
        fetchFn: failFetch,
      }),
      null
    );
    assert.equal(failCalls, 1, `expected cooldown after HTTP ${status}`);
  }
  if (prevCacheEnv !== undefined) process.env.GEMINI_EXPLICIT_CACHE_ENABLED = prevCacheEnv;

  // 5. shouldBypassCopilotScreener
  assert.equal(shouldBypassCopilotScreener(makeBurstCtx()).bypass, false);
  assert.equal(
    shouldBypassCopilotScreener(makeBurstCtx({ burst: { ...makeBurstCtx().burst, attachmentUrl: 'https://img/a.jpg' } })).reason,
    'has_image'
  );
  assert.equal(
    shouldBypassCopilotScreener(
      makeBurstCtx({
        chatbotHint: {
          metaThreadState: null,
          transferReason: null,
          buyerNeeds: null,
          orderDraft: null,
          recentTopic: null,
          recentReasoning: null,
          matchedProducts: [],
          recommendedPicks: [],
          handoff: { needed: true, intent: 'new_order', instruction: 'stage', orderId: null },
        },
      })
    ).reason,
    'chatbot_handoff'
  );
  assert.equal(
    shouldBypassCopilotScreener(makeBurstCtx({ waitingPrompts: [{ promptId: 'wp1' } as never] })).reason,
    'open_waiting_prompt'
  );
  assert.equal(
    shouldBypassCopilotScreener(makeBurstCtx({ burst: { ...makeBurstCtx().burst, chatExcerpt: 'Nagbayad na po sa GCash' } })).reason,
    'action_hint_keyword'
  );
  assert.equal(
    shouldBypassCopilotScreener(makeBurstCtx({ burst: { ...makeBurstCtx().burst, chatExcerpt: '09171234567 po ito' } })).reason,
    'order_or_contact_signal'
  );
  for (const phone of ['0917-123-4567', '0917 123 4567', '+639171234567']) {
    assert.equal(
      shouldBypassCopilotScreener(makeBurstCtx({ burst: { ...makeBurstCtx().burst, chatExcerpt: `${phone} po ito` } })).reason,
      'order_or_contact_signal',
      `formatted phone should bypass screener: ${phone}`
    );
  }
  const prevPrefilter = process.env.COPILOT_PREFILTER_ENABLED;
  process.env.COPILOT_PREFILTER_ENABLED = 'false';
  assert.equal(shouldBypassCopilotScreener(makeBurstCtx()).reason, 'disabled');
  if (prevPrefilter !== undefined) process.env.COPILOT_PREFILTER_ENABLED = prevPrefilter;
  else delete process.env.COPILOT_PREFILTER_ENABLED;

  // 6. resolveCopilotThinkingBudget
  const prevThink = process.env.COPILOT_THINKING_BUDGET;
  delete process.env.COPILOT_THINKING_BUDGET;
  assert.equal(resolveCopilotThinkingBudget(makeBurstCtx(), false), 0);
  assert.equal(resolveCopilotThinkingBudget(makeBurstCtx(), true), 512);
  assert.equal(resolveCopilotThinkingBudget(makeBurstCtx({ openOrders: [{} as never, {} as never] }), false), 512);
  assert.equal(resolveCopilotThinkingBudget(makeBurstCtx({ waitingPrompts: [{} as never] }), false), 512);
  process.env.COPILOT_THINKING_BUDGET = '';
  assert.equal(resolveCopilotThinkingBudget(makeBurstCtx(), true), 512);
  process.env.COPILOT_THINKING_BUDGET = '   ';
  assert.equal(resolveCopilotThinkingBudget(makeBurstCtx(), true), 512);
  process.env.COPILOT_THINKING_BUDGET = '0';
  assert.equal(resolveCopilotThinkingBudget(makeBurstCtx(), true), 0);
  if (prevThink !== undefined) process.env.COPILOT_THINKING_BUDGET = prevThink;
  else delete process.env.COPILOT_THINKING_BUDGET;

  // 7. parseCopilotScreenerJson & screenBurstWithLiteModel fail-open
  assert.deepEqual(parseCopilotScreenerJson('```json\n{"needs_copilot": false, "reason": "price inquiry"}\n```'), {
    needsCopilot: false,
    reason: 'price inquiry',
  });
  assert.equal(parseCopilotScreenerJson('not-json'), null);
  const failScreen = await screenBurstWithLiteModel(
    makeBurstCtx(),
    'k',
    (async () => new Response('err', { status: 500 })) as typeof fetch
  );
  assert.equal(failScreen.needsCopilot, true);
  assert.equal(failScreen.reason, 'screener_fail_open');

  // 8. buildChatbotPromptParts dedupes specs & caps pastAnswers + trimEarlierTranscript
  const { userPrompt } = buildChatbotPromptParts({
    settings: makeSettings(),
    enabledTopics: ['product_inquiry'],
    context: {
      customer: null,
      matchedProducts: [
        makeProduct({ productId: 'p1', name: 'Wok 32cm', effectivePrice: 1000 }),
        makeProduct({ productId: 'p2', name: 'Wok 34cm', effectivePrice: 1200 }),
      ],
      matchedFaqs: [],
      pastAnswers: [1, 2, 3, 4].map((n) => ({
        question: `Q${n} ` + 'q'.repeat(250),
        answer: `A${n} ` + 'a'.repeat(400),
        answeredAt: '2026-12-01T00:00:00Z',
        answerUses: 1,
        similarity: 0.9,
      })) as never,
      adReferral: null,
      recentPostComment: null,
      allMatchedCategories: [],
    },
    buyerNeeds: {} as never,
    orderDraft: null,
    transferReason: null,
    transcriptText: Array.from({ length: 20 }, (_, i) => `Line ${i + 1}: hello`).join('\n'),
    latestCustomerText: 'Magkano po?',
    hasImage: false,
  });
  assert.equal((userPrompt.match(/\| Specs:/g) || []).length, 1);
  assert.ok(userPrompt.includes('Wok 32cm') && userPrompt.includes('Wok 34cm'));
  assert.equal((userPrompt.match(/HasPhoto=yes/g) || []).length, 2);
  assert.ok(userPrompt.includes('Q3 ') && !userPrompt.includes('Q4 '));
  assert.ok(!userPrompt.includes('Line 1: hello') && userPrompt.includes('Line 20: hello'));

  // Sibling specs sharing first 80 chars but differing after char 80 are preserved
  const sharedPrefix = 'Heavy duty tri-ply stainless steel cookware with ergonomic stay-cool handle and glass lid. ';
  assert.ok(sharedPrefix.length > 80);
  const { userPrompt: diffSpecsPrompt } = buildChatbotPromptParts({
    settings: makeSettings(),
    enabledTopics: ['product_inquiry'],
    context: {
      customer: null,
      matchedProducts: [
        makeProduct({ productId: 'p1', name: 'Wok 32cm', descriptionSnippet: `${sharedPrefix}Diameter 32cm, serves 3-4.` }),
        makeProduct({ productId: 'p2', name: 'Wok 34cm', descriptionSnippet: `${sharedPrefix}Diameter 34cm, serves 5-6.` }),
      ],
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
    latestCustomerText: 'Magkano po?',
    hasImage: false,
  });
  assert.equal((diffSpecsPrompt.match(/\| Specs:/g) || []).length, 2);
  assert.ok(diffSpecsPrompt.includes('Diameter 32cm') && diffSpecsPrompt.includes('Diameter 34cm'));

  const trimmed = trimEarlierTranscript(Array.from({ length: 20 }, (_, i) => `Msg ${i + 1}: ` + 'x'.repeat(200)).join('\n'));
  assert.ok(trimmed.length <= 2600);
  assert.ok(trimmed.includes('Msg 20:'));

  // 9. shouldSkipAiAnswerChecker greeting_no_price
  assert.deepEqual(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'none',
      ruleMode: 'auto_send',
      confidence: 0.95,
      ruleMinConfidence: 0.85,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
      topic: 'general_greeting',
      draftReply: 'Hello po! Kumusta po kayo? Ano pong hanap ninyo today?',
    }),
    { skipAll: false, skipAiOnly: true, reason: 'greeting_no_price' }
  );
  assert.equal(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'none',
      ruleMode: 'auto_send',
      confidence: 0.95,
      ruleMinConfidence: 0.85,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
      topic: 'general_greeting',
      draftReply: 'Hello po! ₱1,640 po ang 25kg rice barrel.',
    }).skipAiOnly,
    false
  );
  assert.equal(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'none',
      ruleMode: 'auto_send',
      confidence: 0.95,
      ruleMinConfidence: 0.85,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
      topic: 'general_greeting',
      draftReply: 'Hello po! Pwede po COD nationwide.',
    }).skipAiOnly,
    false
  );
  for (const [label, draftReply, extra] of [
    ['P500 price', 'Hello po! P500 lang po yan.', {}],
    ['20% down', 'Hello po! Pwede po 20% down payment.', {}],
    ['32cm size', 'Hello po! Meron po kami 32cm.', {}],
    ['hulugan keyword', 'Hello po! Pwede po hulugan.', {}],
    ['available keyword', 'Hello po! Available po ito ngayon.', {}],
    ['too long greeting', `Hello po! ${'Maraming salamat po sa message ninyo. '.repeat(7)}`, {}],
    ['outbound photo', 'Hello po! Kumusta po kayo?', { outboundPhotosCount: 1 }],
    ['shouldEscalate', 'Hello po! Sandali lang po.', { shouldEscalate: true }],
    ['matched product mention', 'Hello po! Maganda po yung blender natin.', { matchedProducts: [{ name: 'Kaisa Villa Blender Red', variantName: 'Red' }] }],
  ] as const) {
    assert.equal(
      shouldSkipAiAnswerChecker({
        preEscalationKind: 'none',
        ruleMode: 'auto_send',
        confidence: 0.95,
        ruleMinConfidence: 0.85,
        aiFailed: false,
        photoDraftReplaced: false,
        isPendingNudge: false,
        topic: 'general_greeting',
        draftReply,
        ...extra,
      }).skipAiOnly,
      false,
      `greeting_no_price must NOT skip: ${label}`
    );
  }

  assert.equal(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'none',
      ruleMode: 'auto_send',
      confidence: 0.95,
      ruleMinConfidence: 0.85,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
      topic: 'product_inquiry',
      draftReply: 'Hello po! Available po ito.',
    }).skipAiOnly,
    false
  );
  assert.equal(
    shouldSkipAiAnswerChecker({
      preEscalationKind: 'none',
      ruleMode: 'auto_send',
      confidence: 0.95,
      ruleMinConfidence: 0.85,
      aiFailed: false,
      photoDraftReplaced: false,
      isPendingNudge: false,
      topic: 'faq_policy',
      draftReply: 'Hello po! Open po kami Monday to Saturday.',
    }).skipAiOnly,
    false
  );

  console.log('gemini-explicit-cache-and-prefilter.test.ts: ALL PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
