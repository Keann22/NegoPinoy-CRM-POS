/**
 * Chatbot Answer Checker — Layer 1 pure rule unit tests (zero DB, zero network, zero LLM calls).
 * Run: npx tsx scripts/tests/chatbot-answer-rules.test.ts
 */
import assert from 'node:assert/strict';
import type { ChatbotSettings, MatchedFaqItem, MatchedProductContext } from '@/types';
import {
  CHATBOT_POLICY_CONSTANTS,
  extractPesoAmounts,
  runChatbotAnswerRules,
} from '@/lib/services/chatbot/chatbot-answer-rules';
import { pickSoftEscalationMessage } from '@/lib/services/chatbot/chatbot-assurance-lines';
import { decideEscalationPath } from '@/lib/services/chatbot/chatbot-handback';
import { DEFAULT_ESCALATION_HANDOFF_MESSAGE } from '@/lib/services/chatbot/chatbot-escalation-handoff';

function makeProduct(overrides: Partial<MatchedProductContext> = {}): MatchedProductContext {
  return {
    productId: 'prod-1',
    parentId: null,
    name: 'Rice Barrel 25kg',
    variantName: '25kg',
    category: 'Food Storage',
    sellingPrice: 1640,
    effectivePrice: 1640,
    isOnSale: false,
    installmentPrice: 2000,
    shelfStock: 10,
    availabilityStatus: 'available_on_hand',
    supplierFlagStatus: null,
    supplierFlagNote: null,
    altProductNames: [],
    newPrice: null,
    checkAgainOn: null,
    descriptionSnippet: 'Stainless rice barrel 25kg',
    matchSource: 'text',
    ...overrides,
  };
}

function makeFaq(overrides: Partial<MatchedFaqItem> = {}): MatchedFaqItem {
  return {
    id: 'faq-1',
    question: 'Paano po ang Installment?',
    answer: 'Half (50%) ng installment price ang down payment, tapos 3 months via GCash. Halimbawa ₱6,500 -> ₱3,250 down.',
    similarity: 0.9,
    ...overrides,
  };
}

function makeSettings(overrides: Partial<ChatbotSettings> = {}): ChatbotSettings {
  return {
    id: 1,
    autoSendEnabled: true,
    shadowScanEnabled: true,
    onlyAfterMetaTransfer: false,
    quietWindowSeconds: 30,
    humanPauseHours: 12,
    maxDailyAiCalls: 300,
    lastAutoScanAt: null,
    preorderLeadTimeNote: 'Available po!',
    storePolicyPrompt: '',
    personaName: 'Negosyanteng Pinoy',
    defaultHonorific: "Ma'am/Sir",
    personaVoicePrompt: '',
    probingStyle: 'smart_hybrid',
    maxQuestionsPerTurn: 2,
    probingPlaybooks: [],
    exampleDialogues: [],
    escalationHandoffSendEnabled: true,
    escalationHandoffMessage: DEFAULT_ESCALATION_HANDOFF_MESSAGE,
    escalationTelegramEnabled: false,
    escalateDraftOnlyTopics: true,
    commentAiEnabled: false,
    commentAutoReplyPublic: false,
    commentAutoSendPm: false,
    commentMinConfidence: 0.8,
    followupAutoSendEnabled: false,
    followupStage3Enabled: true,
    followupIncludeProductPhoto: true,
    shopLinksEnabled: true,
    shopAutoCreateSukiCod: false,
    shopBaseUrl: null,
    answerCheckerMode: 'shadow',
    answerCheckerDailyCap: 300,
    updatedAt: new Date().toISOString(),
    updatedByName: null,
    ...overrides,
  };
}

// 1. Peso extraction
assert.deepEqual(extractPesoAmounts('Yung 25kg ay ₱1,640, Php 750, P500, o 2,460 pesos.'), [1640, 750, 2460, 500]);
assert.deepEqual(extractPesoAmounts('Link: https://shop.test/p/123?t=P9999'), []);

// 2. Correct catalog prices, x2 qty, rounded lay-away 20%, installment 50% + 3mo
const rice25 = makeProduct();
const wok34 = makeProduct({
  productId: 'prod-2',
  name: 'Stainless Wok 34cm',
  variantName: '34cm',
  sellingPrice: 750,
  effectivePrice: 750,
  installmentPrice: null,
});

const validDraft = runChatbotAnswerRules({
  draftReply:
    'Hello po Maam! Ang Rice Barrel 25kg ay ₱1,640 (2 pcs: ₱3,280). Pwede po sa Lay-away: 20% down payment ay ₱328 (o mga ₱330). Sa Installment (₱2,000), half (50%) down ay ₱1,000 at ₱334/month for 3 months.',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customerMessagesText: 'Magkano po 25kg rice barrel?',
});
assert.equal(validDraft.problems.length, 0, `Expected 0 problems, got ${JSON.stringify(validDraft.problems)}`);

// Customer budget echoed + FAQ example amount + pairwise sum of quoted items
const budgetAndFaq = runChatbotAnswerRules({
  draftReply:
    'Sa budget ninyong ₱1,500, sakto po ang Stainless Wok 34cm (₱750). Kung sabay sa Rice Barrel 25kg (₱1,640), total ₱2,390. Halimbawa sa installment ₱6,500 -> ₱3,250 down.',
  matchedProducts: [rice25, wok34],
  matchedFaqs: [makeFaq()],
  customerMessagesText: 'May budget po ako na 1500',
});
assert.equal(budgetAndFaq.problems.length, 0, `Expected 0 problems, got ${JSON.stringify(budgetAndFaq.problems)}`);

// 3. Wrong price not in catalog
const wrongPrice = runChatbotAnswerRules({
  draftReply: 'Ang 25kg rice barrel po ay ₱1,299 lang!',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customerMessagesText: 'Magkano po 25kg?',
});
assert.equal(wrongPrice.problems[0]?.code, 'price_not_in_catalog');
assert.equal(wrongPrice.problems[0]?.severity, 'hold');

// 4. Policy numbers (lay-away %, installment months/%, warranty days, GCash)
const badLayaway = runChatbotAnswerRules({
  draftReply: 'Pwede po sa lay-away, 50% down payment para ma-reserve ang ₱1,640 na item.',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customerMessagesText: 'Paano layaway?',
});
assert.equal(badLayaway.problems[0]?.code, 'policy_number');
assert.equal(badLayaway.problems[0]?.severity, 'hold');

const badInstallment = runChatbotAnswerRules({
  draftReply: 'Sa installment po ay 30% down payment at 6 months hulugan.',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customerMessagesText: 'Paano installment?',
});
assert.equal(badInstallment.problems.filter((p) => p.code === 'policy_number').length, 2);

const badWarranty = runChatbotAnswerRules({
  draftReply: 'May 30 days warranty po ang item.',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customerMessagesText: 'May warranty ba?',
});
assert.equal(badWarranty.problems[0]?.code, 'policy_number');

const goodWarrantyAndDelivery = runChatbotAnswerRules({
  draftReply: 'May 7 days replacement warranty po kami. Provincial delivery via SPX ay 4-7 days.',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customerMessagesText: 'May warranty at gaano katagal delivery?',
});
assert.equal(goodWarrantyAndDelivery.problems.length, 0);

const badGcash = runChatbotAnswerRules({
  draftReply: `I-send po sa GCash 0917 999 8888 (not ${CHATBOT_POLICY_CONSTANTS.officialGcashNumbers[0]}).`,
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Ano gcash nyo?',
});
assert.equal(badGcash.problems[0]?.code, 'policy_number');

// 5. Promises (payment received, order confirmed, free shipping, delivery date)
for (const badText of [
  'Na-receive na po namin ang bayad ninyo!',
  'Naka-receive po kami ng ₱2,808.00.',
  'Verified na po ang GCash payment ninyo.',
  'Confirmed na po ang order ninyo!',
  'Darating po bukas ang parcel ninyo.',
  'Free shipping po ito nationwide!',
]) {
  const res = runChatbotAnswerRules({
    draftReply: badText,
    matchedProducts: [rice25],
    matchedFaqs: [],
    customerMessagesText: 'Update po?',
  });
  assert.equal(res.problems.some((p) => p.code === 'promise' && p.severity === 'hold'), true, `Should flag: ${badText}`);
}

const safeAssuranceAndNegation = runChatbotAnswerRules({
  draftReply:
    'Natanggap ko po ang screenshot, iche-check po ng team. Paalala po: wala po kaming free shipping ang SPX at no cancellation/non-refundable ang lay-away.',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Nagbayad na po ako, free shipping ba?',
});
assert.equal(safeAssuranceAndNegation.problems.length, 0);

// Mixed lay-away + installment clauses must not cross-contaminate percentages
const mixedLayawayInstallment = runChatbotAnswerRules({
  draftReply:
    'May COD, lay-away (20% down payment lang para ma-reserve), at installment din po tayo! May cash/layaway at installment options po (50% down payment COD, tapos 3 months to pay via GCash).',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Ano payment options?',
});
assert.equal(mixedLayawayInstallment.problems.length, 0, `Unexpected: ${JSON.stringify(mixedLayawayInstallment.problems)}`);

// 6. Stopped / waiting restock item offered as available
const stoppedItem = makeProduct({
  productId: 'prod-stop',
  name: 'Kawa Giant 60cm',
  variantName: '60cm',
  effectivePrice: 3200,
  sellingPrice: 3200,
  shelfStock: 0,
  availabilityStatus: 'unavailable_discontinued',
  supplierFlagStatus: 'stop_selling',
});
const offeredStopped = runChatbotAnswerRules({
  draftReply: 'Available po ang Kawa Giant 60cm sa ₱3,200, pwede po i-order!',
  matchedProducts: [stoppedItem],
  matchedFaqs: [],
  customerMessagesText: 'May 60cm kawa pa ba?',
});
assert.equal(offeredStopped.problems[0]?.code, 'stopped_item_offered');

const honestStopped = runChatbotAnswerRules({
  draftReply: 'Pasensya na po, wala na pong stock ang Kawa Giant 60cm ngayon.',
  matchedProducts: [stoppedItem],
  matchedFaqs: [],
  customerMessagesText: 'May 60cm kawa pa ba?',
});
assert.equal(honestStopped.problems.length, 0);

// 7. Overdue lay-away pitch
const overduePitch = runChatbotAnswerRules({
  draftReply: 'Ang Rice Barrel 25kg ay ₱1,640, pwede po i-order!',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customer: { hasOverdueLayaway: true },
  customerMessagesText: 'Magkano 25kg?',
});
assert.equal(overduePitch.problems[0]?.code, 'overdue_layaway_pitch');

const overdueFollowupOnly = runChatbotAnswerRules({
  draftReply: 'Hello po Maam, pa-check lang po ng pending lay-away balance ninyo sa aming sales team. Salamat po!',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customer: { hasOverdueLayaway: true },
  customerMessagesText: 'Hello po',
});
assert.equal(overdueFollowupOnly.problems.length, 0);

// 8. Pure hand-off when customer asked questions -> warn
const handoffOnly = runChatbotAnswerRules({
  draftReply: 'Sandali lang po, ipapasa ko po sa aming sales team para masagot kayo.',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customerMessagesText: 'Magkano po 25kg?',
  customerQuestions: ['Magkano po 25kg?'],
});
assert.equal(handoffOnly.problems[0]?.code, 'no_question_answered');
assert.equal(handoffOnly.problems[0]?.severity, 'warn');

// 9. Plain greeting / thanks passes cleanly
const plainThanks = runChatbotAnswerRules({
  draftReply: 'Salamat po! Ingat po kayo palagi!',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Thank you po!',
});
assert.equal(plainThanks.problems.length, 0);

// 10. Soft escalation wiring: checkerBlocked forces canSendDraft=false and holding reply
const settings = makeSettings();
const blockedSoft = pickSoftEscalationMessage({
  settings,
  ruleMode: 'auto_send',
  ruleMinConfidence: 0.8,
  confidence: 0.95,
  draftReply: 'Ang 25kg ay ₱999.',
  photoGuarded: false,
  existingPending: null,
  itemLabel: 'presyo',
  checkerBlocked: true,
});
assert.equal(blockedSoft.sentDraft, false);
assert.equal(blockedSoft.usedHoldingMessage, true);
assert.equal(blockedSoft.text, DEFAULT_ESCALATION_HANDOFF_MESSAGE);

const blockedPath = decideEscalationPath({
  shouldEscalate: false,
  aiFailed: false,
  confidence: 0.95,
  ruleMode: 'auto_send',
  ruleMinConfidence: 0.85,
  escalateDraftOnlyTopics: true,
  autoSendEnabled: true,
  sensitiveStaged: false,
  escalationKind: 'soft',
  checkerBlocked: true,
});
assert.equal(blockedPath.needsEscalation, true);
assert.equal(blockedPath.cannotAnswer, true);
assert.equal(blockedPath.draftOnlyOnly, false);

console.log('CHATBOT_ANSWER_RULES_TESTS_PASSED');
