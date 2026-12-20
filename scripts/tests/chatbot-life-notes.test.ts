import assert from 'node:assert/strict';
import {
  addDaysPht,
  filterActiveLifeClues,
  formatLifeClueForPrompt,
  isLifeClueActive,
  mergeBuyerNeeds,
  mergeLifeClues,
  parseDetectedLifeNotes,
} from '../../src/lib/services/chatbot/chatbot-life-notes';
import { buildChatbotPrompt } from '../../src/lib/services/chatbot/chatbot-persona-prompt';
import type { ChatbotSettings, CustomerLifeClue } from '../../src/types';

const TODAY = '2026-12-10';

// 1. Normal buying-relevant notes & default TTLs
{
  const parsed = parseDetectedLifeNotes(
    [
      {
        kind: 'negosyo',
        clue: 'Opening a small karinderya on Monday',
        evidence: 'magbubukas kasi ako ng maliit na karinderya',
      },
      {
        kind: 'occasion',
        clue: 'Buying a birthday gift for mom',
        evidence: 'regalo kay nanay sa birthday niya',
      },
      {
        kind: 'gentle_care',
        clue: 'Shared a recent family emergency — keep tone extra patient',
        evidence: 'family emergency',
      },
    ],
    { todayPht: TODAY, source: 'chatbot' }
  );

  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].kind, 'negosyo');
  assert.equal(parsed[0].relevantUntil, null);
  assert.equal(parsed[0].source, 'chatbot');
  assert.equal(parsed[0].notedAt, TODAY);

  assert.equal(parsed[1].kind, 'occasion');
  assert.equal(parsed[1].relevantUntil, addDaysPht(TODAY, 21));

  assert.equal(parsed[2].kind, 'gentle_care');
  assert.equal(parsed[2].relevantUntil, addDaysPht(TODAY, 30));
}

// 2. Privacy hard-guard: raw medical/marital/debt details are stripped or abstracted
{
  const parsed = parseDetectedLifeNotes(
    [
      {
        kind: 'home',
        clue: 'Prefers oil-free / healthy cooking (steamer, air fryer)',
        evidence: 'may diabetes at high blood si tatay',
      },
      {
        kind: 'home',
        clue: 'Father has diabetes and hypertension',
        evidence: 'diabetes',
      },
      {
        kind: 'gentle_care',
        clue: 'Na-ospital ang anak kaya sa 15 pa makakahulog',
        evidence: 'na-ospital anak ko',
      },
      {
        kind: 'budget',
        clue: 'Baon sa utang at hiwalay sa asawa',
        evidence: 'hiwalay sa asawa, baon sa utang',
      },
    ],
    { todayPht: TODAY, source: 'chatbot', maxItems: 6 }
  );

  // First note keeps safe clue, strips raw medical evidence
  assert.equal(parsed[0].clue, 'Prefers oil-free / healthy cooking (steamer, air fryer)');
  assert.equal(parsed[0].evidence, 'Shared in Messenger chat');

  // Second note (raw medical in clue without gentle_care) is dropped
  // Fourth note (raw debt/marital in clue without gentle_care) is dropped
  // Third note (gentle_care) is abstracted safely
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].kind, 'gentle_care');
  assert.equal(parsed[1].clue, 'Shared a recent personal/family matter — keep tone extra warm and patient');
  assert.equal(parsed[1].evidence, 'Shared in Messenger chat');
}

// 3. Expiry boundary: today <= relevantUntil is active, today > relevantUntil is expired
{
  const activeToday: CustomerLifeClue = {
    clue: 'Mom birthday gift',
    evidence: 'birthday',
    kind: 'occasion',
    relevantUntil: TODAY,
  };
  const expiredYesterday: CustomerLifeClue = {
    clue: 'Old occasion',
    evidence: 'old',
    kind: 'occasion',
    relevantUntil: '2026-12-09',
  };
  const evergreen: CustomerLifeClue = {
    clue: 'OFW buyer in Dubai',
    evidence: 'Dubai',
    kind: 'family',
    relevantUntil: null,
  };

  assert.equal(isLifeClueActive(activeToday, TODAY), true);
  assert.equal(isLifeClueActive(expiredYesterday, TODAY), false);
  assert.equal(isLifeClueActive(evergreen, TODAY), true);

  const activeList = filterActiveLifeClues([activeToday, expiredYesterday, evergreen], TODAY);
  assert.equal(activeList.length, 2);
  assert.deepEqual(
    activeList.map((c) => c.clue),
    ['Mom birthday gift', 'OFW buyer in Dubai']
  );
}

// 4. Deduplication & max-item capping in mergeLifeClues
{
  const existing: CustomerLifeClue[] = [
    { clue: 'Opening a small karinderya eatery', evidence: 'karinderya', kind: 'negosyo', notedAt: '2026-12-01' },
    { clue: 'Expired event', evidence: 'old', kind: 'occasion', relevantUntil: '2026-12-05' },
    { clue: 'Prefers compact space-saving items', evidence: 'small kitchen', kind: 'home', notedAt: '2026-12-02' },
  ];
  const incoming: CustomerLifeClue[] = [
    { clue: 'Opening a small karinderya', evidence: 'karinderya Monday', kind: 'negosyo', notedAt: TODAY },
    { clue: 'OFW buyer sending gifts to family', evidence: 'Dubai', kind: 'family', notedAt: TODAY },
  ];

  const merged = mergeLifeClues(existing, incoming, { todayPht: TODAY, maxItems: 6 });
  assert.equal(merged.length, 3);
  assert.equal(merged[0].clue, 'OFW buyer sending gifts to family');
  assert.equal(merged[1].clue, 'Opening a small karinderya');
  assert.equal(merged[2].clue, 'Prefers compact space-saving items');
}

// 5. mergeBuyerNeeds preserves scalar needs and merges lifeNotes
{
  const prev = {
    useCase: 'negosyo',
    stoveType: 'Gas',
    lifeNotes: [{ clue: 'Prefers compact cookware', evidence: 'small kitchen', kind: 'home' as const }],
  };
  const next = mergeBuyerNeeds(
    prev,
    { householdSize: '4', stoveType: 'null' },
    [{ clue: 'Opening a karinderya', evidence: 'karinderya', kind: 'negosyo', notedAt: TODAY }],
    TODAY
  );
  assert.equal(next.useCase, 'negosyo');
  assert.equal(next.stoveType, 'Gas');
  assert.equal(next.householdSize, '4');
  assert.equal(next.lifeNotes?.length, 2);
}

// 6. buildChatbotPrompt includes Rule 16, Buying Assistant rules, active session lifeNotes, and omits expired ones
{
  const fakeSettings: ChatbotSettings = {
    id: 1,
    autoSendEnabled: false,
    shadowScanEnabled: false,
    onlyAfterMetaTransfer: true,
    quietWindowSeconds: 30,
    humanPauseHours: 12,
    maxDailyAiCalls: 300,
    lastAutoScanAt: null,
    preorderLeadTimeNote: 'Available po! 2-3 days processing.',
    storePolicyPrompt: 'COD nationwide.',
    personaName: 'Negosyanteng Pinoy',
    defaultHonorific: "Ma'am/Sir",
    personaVoicePrompt: 'Wais na Nanay tone.',
    probingStyle: 'smart_hybrid',
    maxQuestionsPerTurn: 2,
    probingPlaybooks: [],
    exampleDialogues: [],
    updatedAt: new Date().toISOString(),
    updatedByName: null,
  };

  const prompt = buildChatbotPrompt({
    settings: fakeSettings,
    enabledTopics: ['buying_consultation', 'product_inquiry'],
    context: {
      customer: null,
      matchedProducts: [],
      matchedFaqs: [],
      pastAnswers: [],
      adReferral: null,
    },
    buyerNeeds: {
      lifeNotes: [
        { clue: 'Opening a small karinderya', evidence: 'karinderya', kind: 'negosyo', relevantUntil: '2099-12-31' },
        { clue: 'Expired birthday note', evidence: 'old', kind: 'occasion', relevantUntil: '2020-01-01' },
      ],
    },
    orderDraft: null,
    transferReason: null,
    transcriptText: '',
    latestCustomerText: 'Magbubukas kasi ako ng maliit na karinderya sa Lunes.',
    hasImage: false,
  });

  assert.ok(prompt.includes('16. GENUINE HUMAN MOMENTS & WARM SUKI ACKNOWLEDGEMENT'));
  assert.ok(prompt.includes('SMART HYBRID PROBING'));
  assert.ok(prompt.includes('life_notes_detected'));
  assert.ok(prompt.includes('Opening a small karinderya'));
  assert.ok(!prompt.includes('Expired birthday note'));
  assert.equal(
    formatLifeClueForPrompt({ clue: 'Opening a small karinderya', evidence: 'x', kind: 'negosyo', relevantUntil: '2026-12-31' }),
    '[negosyo] Opening a small karinderya (until 2026-12-31)'
  );

  // 7. buildChatbotPrompt surfaces REPEAT INSTALLMENT STATUS (QUALIFIED vs NOT YET QUALIFIED)
  const baseCust = {
    id: 'cust-1',
    fullName: 'Maria Santos',
    sukiTier: null,
    stoveType: null,
    familySize: null,
    specialtyCuisine: null,
    preferredPayment: null,
    preferredHonorific: null,
    mobileNumber: null,
    deliveryAddress: null,
    storeCredit: 0,
    personaType: null,
    personaLabel: null,
    personaSummary: null,
    interests: [],
    priceTier: null,
    shippingPreference: null,
    paydayPattern: null,
    lifeClues: [],
    objectionsAndPainPoints: [],
    unboughtInquiries: [],
    salesTips: [],
    hasOverdueLayaway: false,
    orders: [],
  };

  const qualifiedPrompt = buildChatbotPrompt({
    settings: fakeSettings,
    enabledTopics: ['faq_policy'],
    context: { customer: { ...baseCust, hasCompletedInstallment: true }, matchedProducts: [], matchedFaqs: [], pastAnswers: [], adReferral: null },
    buyerNeeds: {},
    orderDraft: null,
    transferReason: null,
    transcriptText: '',
    latestCustomerText: 'No interest na po ba next installment?',
    hasImage: false,
  });
  assert.ok(qualifiedPrompt.includes('REPEAT INSTALLMENT STATUS (0% INTEREST / CASH PRICE): QUALIFIED'));
  assert.ok(qualifiedPrompt.includes('Down payment applies to ALL installments'));

  const notQualifiedPrompt = buildChatbotPrompt({
    settings: fakeSettings,
    enabledTopics: ['faq_policy'],
    context: { customer: { ...baseCust, hasCompletedInstallment: false }, matchedProducts: [], matchedFaqs: [], pastAnswers: [], adReferral: null },
    buyerNeeds: {},
    orderDraft: null,
    transferReason: null,
    transcriptText: '',
    latestCustomerText: 'No interest na po ba next installment?',
    hasImage: false,
  });
  assert.ok(notQualifiedPrompt.includes('REPEAT INSTALLMENT STATUS (0% INTEREST / CASH PRICE): NOT YET QUALIFIED'));
}

console.log('ALL_CHATBOT_LIFE_NOTES_TESTS_PASSED');
