/**
 * Chatbot Answer Checker — Layer 1 pure rule unit tests (zero DB, zero network, zero LLM calls).
 * Run: npx tsx scripts/tests/chatbot-answer-rules.test.ts
 */
import assert from 'node:assert/strict';
import type { ChatbotSettings, MatchedFaqItem, MatchedProductContext } from '@/types';
import {
  CHATBOT_POLICY_CONSTANTS,
  extractPesoAmounts,
  formatPolicyFactsForChecker,
  runChatbotAnswerRules,
} from '@/lib/services/chatbot/chatbot-answer-rules';
import { parseAnswerCheckerJson } from '@/lib/services/chatbot/chatbot-answer-checker';
import { buildCheckerPrompt, compactProductsBlock } from '@/lib/services/chatbot/chatbot-answer-checker-prompt';
import { extractSearchKeywords, namesAProduct } from '@/lib/services/chatbot/chatbot-product-ranking';
import { pickSoftEscalationMessage } from '@/lib/services/chatbot/chatbot-assurance-lines';
import { decideEscalationPath, isSensitiveEscalationCardReasoning } from '@/lib/services/chatbot/chatbot-handback';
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

// 1. Peso extraction (glued Taglish suffix + case-sensitive P)
assert.deepEqual(extractPesoAmounts('Yung 25kg ay ₱1,640, Php 750, P500, o 2,460 pesos.'), [1640, 750, 2460, 500]);
assert.deepEqual(extractPesoAmounts('Link: https://shop.test/p/123?t=P9999'), []);
assert.deepEqual(extractPesoAmounts('₱1,640po at ₱750each, p 50 lang'), [1640, 750]);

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

// 11. Audit regression tests
// 11a. Wrong price + GCash "pakisend ng screenshot ng receipt para ma-verify" must still trigger price_not_in_catalog
const wrongPriceWithGcashFaq = runChatbotAnswerRules({
  draftReply:
    'Ang Rice Barrel 25kg ay ₱888! Send sa GCash 0917 186 9554 at pakisend po ng screenshot ng receipt para ma-verify agad.',
  matchedProducts: [rice25],
  matchedFaqs: [],
  customerMessagesText: 'Magkano 25kg at paano bayaran?',
});
assert.equal(wrongPriceWithGcashFaq.problems.some((p) => p.code === 'price_not_in_catalog'), true);

// 11b. Genuine receipt acknowledgement passes cleanly
const genuineReceiptAck = runChatbotAnswerRules({
  draftReply: 'Natanggap ko po ang screenshot ng resibo para sa ₱2,808. Iche-check po ito ng aming team.',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Eto na po resibo ko',
});
assert.equal(genuineReceiptAck.problems.length, 0);

// 11c. Multi-line unofficial GCash & +63 format caught; formatted customer phone echoed is allowed
const multilineBadGcash = runChatbotAnswerRules({
  draftReply: 'Send po sa GCash:\n0917 999 8888\nSalamat po!',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Ano gcash nyo?',
});
assert.equal(multilineBadGcash.problems[0]?.code, 'policy_number');

const plus63BadGcash = runChatbotAnswerRules({
  draftReply: 'GCash number: +639179998888',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Ano gcash nyo?',
});
assert.equal(plus63BadGcash.problems[0]?.code, 'policy_number');

const echoedFormattedPhone = runChatbotAnswerRules({
  draftReply: 'Sige po, naka-note ang GCash number ninyo na 0917-555-1234.',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'GCash ko po ay 0917-555-1234',
});
assert.equal(echoedFormattedPhone.problems.length, 0);

// 11d. Store credit, order monthlyPayment, and pendingShopOrderSummary amounts are allowed
const crmAmountsAllowed = runChatbotAnswerRules({
  draftReply:
    'May store credit po kayo na ₱450, monthly payment ₱1,085, at pending web order total ₱2,390.',
  matchedProducts: [],
  matchedFaqs: [],
  customer: {
    storeCredit: 450,
    orders: [{ status: 'Confirmed', totalAmount: 3255, balanceDue: 2170, amountPaid: 1085, monthlyPayment: 1085 }],
  },
  customerMessagesText: 'Magkano balance ko?',
  pendingShopOrderSummary: 'WEB-1234 [pending_confirmation] | COD | Total ₱2,390',
});
assert.equal(crmAmountsAllowed.problems.length, 0);

// 11e. Stopped/waiting_restock with shelfStock > 0 is sellable; stopped sibling variant doesn't block in-stock sibling
const waitingWithShelf = makeProduct({
  productId: 'prod-wait-shelf',
  name: 'Rice Barrel 25kg',
  variantName: '25kg',
  shelfStock: 4,
  availabilityStatus: 'available_on_hand',
  supplierFlagStatus: 'waiting_restock',
});
const offerRemainingShelf = runChatbotAnswerRules({
  draftReply: 'Available po ang Rice Barrel 25kg sa ₱1,640, may 4 pcs pa on hand!',
  matchedProducts: [waitingWithShelf],
  matchedFaqs: [],
  customerMessagesText: 'May 25kg pa ba?',
});
assert.equal(offerRemainingShelf.problems.length, 0);

const stopped15kg = makeProduct({
  productId: 'prod-stop-15',
  name: 'Rice Barrel 15kg',
  variantName: '15kg',
  effectivePrice: 1200,
  sellingPrice: 1200,
  shelfStock: 0,
  availabilityStatus: 'unavailable_discontinued',
  supplierFlagStatus: 'stop_selling',
});
const offerInStockSibling = runChatbotAnswerRules({
  draftReply: 'Available po ang Rice Barrel 25kg sa ₱1,640, pwede po i-order!',
  matchedProducts: [rice25, stopped15kg],
  matchedFaqs: [],
  customerMessagesText: 'May rice barrel pa ba?',
});
assert.equal(offerInStockSibling.problems.length, 0);

// 11f. Reversed lay-away % and cross-sentence installment months
const reversedLayaway = runChatbotAnswerRules({
  draftReply: 'Sa lay-away po, ang down payment ay 50% para ma-reserve.',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Paano layaway?',
});
assert.equal(reversedLayaway.problems[0]?.code, 'policy_number');

const crossSentenceInstallment = runChatbotAnswerRules({
  draftReply: 'Pwede po ang installment. 6 months via GCash ang bayaran.',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Paano installment?',
});
assert.equal(crossSentenceInstallment.problems[0]?.code, 'policy_number');

// 11g. parseAnswerCheckerJson promotes fix + promise to hold
const promotedPromise = parseAnswerCheckerJson(
  JSON.stringify({ verdict: 'fix', problems: [{ code: 'promise', detail: 'Draft promises free shipping.' }] })
);
assert.equal(promotedPromise?.verdict, 'hold');
assert.equal(promotedPromise?.problems[0]?.severity, 'hold');

// 11h. decideEscalationPath with autoSendEnabled: false does not escalate on checkerBlocked
const shadowOnlyPath = decideEscalationPath({
  shouldEscalate: false,
  aiFailed: false,
  confidence: 0.95,
  ruleMode: 'auto_send',
  ruleMinConfidence: 0.85,
  escalateDraftOnlyTopics: true,
  autoSendEnabled: false,
  sensitiveStaged: false,
  escalationKind: 'soft',
  checkerBlocked: true,
});
assert.equal(shadowOnlyPath.needsEscalation, false);
assert.equal(shadowOnlyPath.cannotAnswer, false);

// 11i. isSensitiveEscalationCardReasoning ignores "Answer checker:" prefix
assert.equal(isSensitiveEscalationCardReasoning('Answer checker: Draft promises a refund.'), false);
assert.equal(isSensitiveEscalationCardReasoning('Customer asks for refund; Answer checker: Draft promises a refund.'), true);

// 12. 60-day simulation regression tests
// 12a. Decimal peso parsing & 1% courier insurance fee allowed on catalog item
assert.deepEqual(extractPesoAmounts('₱750 + ₱7.50 = ₱757.50'), [750, 7.5, 757.5]);
const bowls750 = makeProduct({
  productId: 'prod-bowls-750',
  name: '6pcs Mixing Bowls without lids',
  variantName: 'No cover',
  sellingPrice: 750,
  effectivePrice: 750,
  installmentPrice: null,
});
const courierFeeAllowed = runChatbotAnswerRules({
  draftReply: 'Ang 6pcs Mixing Bowls without lids ay ₱750 + ₱7.50 fee = ₱757.50.',
  matchedProducts: [bowls750],
  matchedFaqs: [],
  customerMessagesText: 'Yes po, pa-check SF',
});
assert.equal(courierFeeAllowed.problems.length, 0);

// 12b. Policy facts include preorder lead time, system-generated SF, and no walk-in returns
const policyFacts = formatPolicyFactsForChecker('Available po! Usually 2-3 days processing bago ma-ship.');
assert.equal(policyFacts.includes('Usually 2-3 days processing bago ma-ship'), true);
assert.equal(policyFacts.includes('system-generated by courier upon booking'), true);
assert.equal(policyFacts.includes('No walk-in returns'), true);

// 12c. compactProductsBlock prioritizes draft-mentioned item past index 20 and marks available_preorder
const manyProducts = [
  ...Array.from({ length: 25 }, (_, i) =>
    makeProduct({
      productId: `pad-${i}`,
      name: `Filler Item ${i}`,
      variantName: `Size ${i}`,
      effectivePrice: 500 + i,
      sellingPrice: 500 + i,
      installmentPrice: null,
      shelfStock: 1,
    })
  ),
  makeProduct({
    productId: 'prod-45cm',
    name: 'Shallow Stockpot 45cm',
    variantName: '45cm',
    effectivePrice: 1750,
    sellingPrice: 1750,
    installmentPrice: 2050,
    shelfStock: 0,
    availabilityStatus: 'available_preorder',
  }),
];
const compactBlock = compactProductsBlock(
  manyProducts,
  'Para sa Shallow Stockpot 45cm, ang installment price po ay ₱2,050.'
);
assert.equal(compactBlock.includes('Shallow Stockpot 45cm'), true);
assert.equal(compactBlock.includes('inst ₱2050'), true);
assert.equal(compactBlock.includes('available_preorder'), true);

// 12d. Retrieval stopwords & Tagalog synonyms
assert.equal(namesAProduct('okie po thanks .. pa message po ako magkano shipping fee'), false);
assert.equal(namesAProduct('May ibang brand po ba kayo?'), false);
const lamesaKeywords = extractSearchKeywords('maliit n lamesa n stainless');
assert.equal(lamesaKeywords.some((k) => k.namePatterns.some((pat) => pat.includes('table'))), true);

// 13. Repeat-installment (2nd+ = cash price / 0% interest) policy & math rules
assert.equal(policyFacts.includes('CASH PRICE (0% interest'), true);
assert.equal(policyFacts.includes('ALL installments (1st and 2nd+) require 50%'), true);

const v12 = makeProduct({
  productId: 'prod-v12',
  name: 'Vichelena 12pcs Cookware Set',
  variantName: '12pcs',
  sellingPrice: 3420,
  effectivePrice: 3420,
  installmentPrice: 3680,
});
const repeatInstallmentPass = runChatbotAnswerRules({
  draftReply: 'Dahil tapos na po ang unang installment ninyo, cash price na po (0% interest): ₱3,420 total, ₱1,710 down payment (COD), tapos ₱570/month × 3 months via GCash.',
  matchedProducts: [v12],
  matchedFaqs: [],
  customer: { hasCompletedInstallment: true },
  customerMessagesText: 'Magkano po next installment ko sa V12?',
});
assert.equal(repeatInstallmentPass.problems.length, 0);

const checkerPromptQualified = buildCheckerPrompt({
  latestCustomerText: 'No interest na ba next installment ko?',
  recentThreadLines: '',
  draftReply: 'Opo, cash price na po.',
  matchedProducts: [v12],
  matchedFaqs: [],
  customer: { fullName: 'Suki', hasCompletedInstallment: true },
});
assert.equal(checkerPromptQualified.includes('Repeat installment: QUALIFIED (cash price / 0% interest)'), true);

const checkerPromptNotQualified = buildCheckerPrompt({
  latestCustomerText: 'No interest na ba next installment ko?',
  recentThreadLines: '',
  draftReply: 'Sa 1st installment may maliit na tubo po.',
  matchedProducts: [v12],
  matchedFaqs: [],
  customer: { fullName: 'First Timer', hasCompletedInstallment: false },
});
assert.equal(checkerPromptNotQualified.includes('Repeat installment: NOT yet qualified (no fully paid 1st installment)'), true);

// 14. Expanded store policy facts, official Maya/BDO/BPI/Palawan/WU accounts, 2-mo installment, and "kawale" typo synonym
assert.equal(policyFacts.includes('3rd Floor, Columbian International Tower, Santol St., Sampaloc, Manila'), true);
assert.equal(policyFacts.includes('012900000463'), true);
assert.equal(policyFacts.includes('3905842246'), true);
assert.equal(policyFacts.includes('0923 290 2128 (Danna Ornos ONLY)'), true);
assert.equal(policyFacts.includes('Palawan Express & Western Union (PHP ONLY'), true);
assert.equal(policyFacts.includes('Vichelena 8pcs has NO whistling kettle (12pcs ONLY)'), true);

const shortInstallmentOk = runChatbotAnswerRules({
  draftReply: 'Sa ₱1,000 na item, ₱500 down payment (COD) at ₱250/month for 2 months via GCash.',
  matchedProducts: [makeProduct({ productId: 'prod-1k', name: 'Sample 1K Item', sellingPrice: 1000, effectivePrice: 1000, installmentPrice: 1000 })],
  matchedFaqs: [],
  customerMessagesText: 'Pwede installment?',
});
assert.equal(shortInstallmentOk.problems.length, 0);

const paymentAccountsOk = runChatbotAnswerRules({
  draftReply:
    'Tumatanggap po kami ng GCash (0917 186 9554 / 0923 290 2128), Maya (0923 290 2128 Danna Ornos), BDO (012900000463), at BPI (3905842246).',
  matchedProducts: [],
  matchedFaqs: [],
  customerMessagesText: 'Ano po mode of payment ninyo?',
});
assert.equal(paymentAccountsOk.problems.length, 0);

const kawaleKeywords = extractSearchKeywords('mag kano ang pinakamalaking kawale maam');
assert.equal(kawaleKeywords.some((k) => k.namePatterns.some((pat) => pat.includes('wok') || pat.includes('kawali'))), true);

console.log('CHATBOT_ANSWER_RULES_TESTS_PASSED');
