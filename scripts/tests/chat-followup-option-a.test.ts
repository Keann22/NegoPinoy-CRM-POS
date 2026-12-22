import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  followupDueAt,
  followupReason,
  isFollowupSeriesClosed,
  isHighIntentReason,
  nextFollowupStage,
} from '@/lib/services/chatbot/chat-followup-rules';
import {
  buildTemplateFollowupDraft,
  sanitizeFollowupDraft,
} from '@/lib/services/chatbot/chat-followup-draft';
import {
  isAmbiguousDeliveryError,
  normalizeFollowupCompareText,
} from '@/lib/services/chatbot/chat-followup-delivery';
import {
  draftMentionsRecommendedProduct,
  hasRealPageReplyAfter,
  isBlockingFollowupActionType,
  stripMissingPhotoNote,
} from '@/lib/services/chatbot/chat-followup-guards';
import {
  selectTailoredFollowupProduct,
  sharesProductFamily,
  type CandidateCatalogProduct,
} from '@/lib/services/chatbot/chat-followup-recommender';
import {
  couldAnyStageBeDueNow,
  extractLatestMetaAssigneeFromLogs,
} from '@/lib/services/chatbot/chat-followup-prefilter';
import {
  computeFollowupCronBudgetMs,
  computeFollowupPerformanceMetrics,
} from '@/lib/services/chatbot/chat-followup-service';
import type { ThreadLogRow } from '@/lib/services/chatbot/meta-thread-state';
import type { MatchedProductContext } from '@/types';

const pht = (isoLocal: string) => new Date(`${isoLocal}+08:00`).getTime();

// 1. High-intent vs standard Stage 1 timing
{
  const lastMs = pht('2026-12-13T09:00:00');
  const s1Ready = followupDueAt(1, lastMs, { reason: 'ready' });
  const s1Asked = followupDueAt(1, lastMs, { reason: 'asked' });
  assert.equal(s1Ready, lastMs + 2 * 3600_000, 'High-intent Stage 1 should be 2h');
  assert.equal(s1Asked, lastMs + 3 * 3600_000, 'Standard Stage 1 should be 3h');
  assert.equal(isHighIntentReason('ready'), true);
  assert.equal(isHighIntentReason('deciding'), true);
  assert.equal(isHighIntentReason('budget'), true);
  assert.equal(isHighIntentReason('asked'), false);
  assert.equal(isHighIntentReason('thinking'), false);
}

// 2. Option A Stage 3 gating: cold leads stop at Stage 2; high-intent needs >= 6h gap and >= 45m before 24h close
{
  const morningMs = pht('2026-12-13T09:00:00'); // 9:00 AM PHT
  const s1 = followupDueAt(1, morningMs, { reason: 'ready' }); // 11:00 AM
  assert.ok(s1 != null);
  const s2 = followupDueAt(2, morningMs, { reason: 'ready', prevStageAtMs: s1 }); // 7:00 PM same day
  assert.ok(s2 != null);
  const s3High = followupDueAt(3, morningMs, { reason: 'ready', prevStageAtMs: s2 }); // 8:00 AM next day (13h after s2, 1h before 9 AM close)
  assert.ok(s3High != null, 'Morning high-intent lead should fit Stage 3 at 8 AM next day');
  assert.ok(s3High - s2 >= 6 * 3600_000, 'Stage 3 must be >= 6h after Stage 2');

  const s3Cold = followupDueAt(3, morningMs, { reason: 'asked', prevStageAtMs: s2 });
  assert.equal(s3Cold, null, 'Cold asked lead must NOT get Stage 3');

  // Evening lead (7 PM PHT): Stage 1 moves to 8 AM (+13h), Stage 2 = 12 PM (+17h) -> Stage 3 (>= 6h = 6 PM) fits at 6 PM? Wait: 7 PM + 21.5h = 4:30 PM (< 6 PM), so minStage3 = 6 PM, closes = 7 PM -> 1h left (>= 45m)!
  // Whereas 8 PM PHT lead: Stage 1 = 8 AM (+12h), Stage 2 = 12 PM (+16h) -> minStage3 = 6 PM, 21.5h = 5:30 PM -> pushed to 6 PM (2h left).
  // Late night 10:30 PM PHT lead: Stage 1 = 8 AM (+9.5h), Stage 2 = 8:30 AM + 4h = 12:00 PM (+13.5h), minStage3 = 6:00 PM, closes = 10:30 PM -> fits.
  // 1:00 PM PHT lead: Stage 1 = 3:00 PM (+2h), Stage 2 = 8:00 AM next day (since 11 PM is night and 8:30 PM is < 6h? Wait: 8:30 PM - 3 PM = 5.5h >= 4h -> 8:30 PM!).
  // If Stage 2 is 8:30 PM, minStage3 = 2:30 AM -> morning 8:00 AM next day, closes 1:00 PM -> fits.
  // Test explicit < 6h constraint: if Stage 2 was sent late (e.g. 19h after customer_last_at), Stage 3 cannot fit because 19h + 6h = 25h > 24h!
  const lateS2 = morningMs + 19 * 3600_000;
  const s3Impossible = followupDueAt(3, morningMs, { reason: 'ready', prevStageAtMs: lateS2 });
  assert.equal(s3Impossible, null, 'Stage 3 must return null when Stage 2 + 6h exceeds 24h window');
}

// 3. nextFollowupStage progression & stop statuses
{
  const rows = [
    { stage: 1 as const, status: 'sent', due_at: '2026-12-13T03:00:00Z', sent_at: '2026-12-13T03:05:00Z' },
  ];
  assert.equal(nextFollowupStage(rows, 'budget', true)?.stage, 2);
  assert.equal(
    nextFollowupStage(
      [...rows, { stage: 2 as const, status: 'sent', due_at: '2026-12-13T11:00:00Z', sent_at: '2026-12-13T11:05:00Z' }],
      'budget',
      true
    )?.stage,
    3
  );
  assert.equal(
    nextFollowupStage(
      [...rows, { stage: 2 as const, status: 'sent', due_at: '2026-12-13T11:00:00Z', sent_at: '2026-12-13T11:05:00Z' }],
      'budget',
      false
    ),
    null,
    'Stage 3 disabled in settings should stop at Stage 2'
  );
  assert.equal(
    nextFollowupStage(
      [...rows, { stage: 2 as const, status: 'replied', due_at: '2026-12-13T11:00:00Z', sent_at: '2026-12-13T11:05:00Z' }],
      'ready',
      true
    ),
    null,
    'Replied status must stop all further stages'
  );
}

// 4. sanitizeFollowupDraft strips URLs & markdown (no product links yet)
{
  const raw = '**Hi Ana!** Check out https://negopinoy.ph/products/123 or www.facebook.com/NegoPinoyPH po 😊';
  const clean = sanitizeFollowupDraft(raw);
  assert.ok(!clean.includes('https://'), 'Must strip https URLs');
  assert.ok(!clean.includes('www.'), 'Must strip www URLs');
  assert.ok(!clean.includes('**'), 'Must strip markdown');
  assert.ok(clean.includes('Hi Ana!'), 'Must keep greeting text');
}

// 5. Tailored Product Recommender filters shelf_stock <= 0, supplier flags, recent buys, and picks smart match
{
  const primary: MatchedProductContext = {
    productId: 'p-wok-60',
    parentId: 'parent-wok',
    name: 'Premium Stainless Wokpan 60cm',
    variantName: '60cm',
    category: 'Cookware',
    sellingPrice: 2305,
    effectivePrice: 2305,
    isOnSale: false,
    installmentPrice: null,
    shelfStock: 4,
    availabilityStatus: 'in_stock',
    supplierFlagStatus: null,
    supplierFlagNote: null,
    altProductNames: [],
    newPrice: null,
    checkAgainOn: null,
    descriptionSnippet: null,
    matchSource: 'text',
  };

  const candidates: CandidateCatalogProduct[] = [
    {
      id: 'p-oos',
      parentId: 'parent-wok',
      name: 'Premium Stainless Wokpan 32cm',
      variantName: '32cm',
      category: 'Cookware',
      sellingPrice: 570,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 0, // zero shelf stock -> must be excluded
      stockLevel: 5,
      images: ['https://example.com/32.jpg'],
    },
    {
      id: 'p-flagged',
      parentId: 'parent-wok',
      name: 'Premium Stainless Wokpan 34cm',
      variantName: '34cm',
      category: 'Cookware',
      sellingPrice: 625,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 3,
      stockLevel: 3,
      images: ['https://example.com/34.jpg'],
    },
    {
      id: 'p-36',
      parentId: 'parent-wok',
      name: 'Premium Stainless Wokpan 36cm',
      variantName: '36cm',
      category: 'Cookware',
      sellingPrice: 690,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 5,
      stockLevel: 5,
      images: ['https://example.com/36.jpg'],
    },
    {
      id: 'p-drainer',
      parentId: 'parent-drainer',
      name: 'Stainless Oil Drainer with Tray',
      variantName: 'Medium',
      category: 'Accessories',
      sellingPrice: 290,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 10,
      stockLevel: 10,
      images: ['https://example.com/drainer.jpg'],
    },
  ];

  const budgetPick = selectTailoredFollowupProduct({
    reason: 'budget',
    primaryMatches: [primary],
    candidates,
    flaggedProductIds: new Set(['p-flagged']),
    recentlyBoughtProductIds: new Set(),
  });
  assert.equal(budgetPick?.productId, 'p-36', 'Budget should pick in-stock cheaper alternative and skip OOS/flagged');
  assert.equal(budgetPick?.angle, 'budget_alternative');

  // If primary is affordable (e.g. ₱690), asked reason should pick complementary pairing (Oil Drainer)
  const affordablePrimary: MatchedProductContext = { ...primary, productId: 'p-36', effectivePrice: 690, sellingPrice: 690 };
  const pairingPick = selectTailoredFollowupProduct({
    reason: 'asked',
    primaryMatches: [affordablePrimary],
    candidates,
    flaggedProductIds: new Set(['p-flagged']),
    recentlyBoughtProductIds: new Set(),
  });
  assert.equal(pairingPick?.productId, 'p-drainer', 'Asked cookware should pair with Oil Drainer');
  assert.equal(pairingPick?.angle, 'complementary_pairing');

  // If Oil Drainer was recently bought, must exclude it
  const noRecentDup = selectTailoredFollowupProduct({
    reason: 'asked',
    primaryMatches: [affordablePrimary],
    candidates,
    flaggedProductIds: new Set(['p-flagged']),
    recentlyBoughtProductIds: new Set(['p-drainer']),
  });
  assert.notEqual(noRecentDup?.productId, 'p-drainer', 'Must exclude recently bought product');
}

// 6. Stage 2 quiet-hours shift when minStage2 falls in night + 'sending' blocks nextFollowupStage
{
  const earlyMorningMs = pht('2026-12-13T05:30:00'); // closes 2026-12-14 05:30 AM
  const lateAfternoonS1 = pht('2026-12-13T17:30:00'); // 5:30 PM -> minStage2 = 9:30 PM (night!) -> shifts to 8 AM? Wait: 8 AM > 5:30 AM close -> null.
  assert.equal(followupDueAt(2, earlyMorningMs, { reason: 'asked', prevStageAtMs: lateAfternoonS1 }), null);

  const noonMs = pht('2026-12-13T12:00:00'); // closes 2026-12-14 12:00 PM
  const s1At530Pm = pht('2026-12-13T17:30:00'); // minStage2 = 9:30 PM (night!) -> shifts to 2026-12-14 08:00 AM (4h left before 12 PM close!)
  const shiftedS2 = followupDueAt(2, noonMs, { reason: 'ready', prevStageAtMs: s1At530Pm });
  assert.equal(shiftedS2, pht('2026-12-14T08:00:00'), 'Stage 2 with minStage2 in night must shift to 8 AM next day when within window');

  assert.equal(
    nextFollowupStage([{ stage: 1, status: 'sending', due_at: '2026-12-13T03:00:00Z' }], 'ready', true),
    null,
    'In-flight sending stage must block queuing next stage'
  );
}

// 7. Bare domain URL stripping + recommender [DELETED]/[ARCHIVED]/parent/standalone/suki/no-context guards
{
  const bare = sanitizeFollowupDraft('Check negopinoy.ph/products/wok or facebook.com/NegoPinoyPH or m.me/negopinoy po');
  assert.ok(!bare.includes('negopinoy.ph/'), 'Must strip bare .ph domain link');
  assert.ok(!bare.includes('facebook.com/'), 'Must strip bare facebook.com link');
  assert.ok(!bare.includes('m.me/'), 'Must strip bare m.me link');

  const standalonePrimary: MatchedProductContext = {
    productId: 'p-wok-solo',
    parentId: null,
    name: 'Kawa Wokpan Solo',
    variantName: null,
    category: 'Cookware',
    sellingPrice: 550,
    effectivePrice: 550,
    isOnSale: false,
    installmentPrice: null,
    shelfStock: 3,
    availabilityStatus: 'in_stock',
    supplierFlagStatus: null,
    supplierFlagNote: null,
    altProductNames: [],
    newPrice: null,
    checkAgainOn: null,
    descriptionSnippet: null,
    matchSource: 'text',
  };

  const trickyCandidates: CandidateCatalogProduct[] = [
    {
      id: 'p-deleted',
      parentId: null,
      name: '[DELETED] Old Wok',
      variantName: null,
      category: 'Cookware',
      sellingPrice: 300,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 10,
      stockLevel: 10,
      images: ['https://example.com/del.jpg'],
    },
    {
      id: 'p-archived',
      parentId: null,
      name: '[ARCHIVED] Old Sandok',
      variantName: null,
      category: 'Cookware',
      sellingPrice: 120,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 10,
      stockLevel: 10,
      images: ['https://example.com/arch.jpg'],
    },
    {
      id: 'p-main-with-children',
      parentId: null,
      name: 'Oil Drainer Set',
      variantName: null,
      category: 'Accessories',
      sellingPrice: 250,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 5,
      stockLevel: 5,
      images: ['https://example.com/main.jpg'],
    },
    {
      id: 'p-parent-flagged-child',
      parentId: 'flagged-parent',
      name: 'Sandok Stainless',
      variantName: 'Large',
      category: 'Accessories',
      sellingPrice: 150,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 5,
      stockLevel: 5,
      images: ['https://example.com/sandok.jpg'],
    },
    {
      id: 'p-standalone-pairing',
      parentId: null,
      name: 'Heat Resistant Sandok Solo',
      variantName: null,
      category: 'Accessories',
      sellingPrice: 180,
      salePrice: null,
      isOnSale: false,
      installmentPrice: null,
      shelfStock: 8,
      stockLevel: 8,
      images: ['https://example.com/solo.jpg'],
    },
  ];

  const standalonePick = selectTailoredFollowupProduct({
    reason: 'asked',
    primaryMatches: [standalonePrimary],
    candidates: trickyCandidates,
    flaggedProductIds: new Set(['flagged-parent']),
    recentlyBoughtProductIds: new Set(),
    parentIdsWithChildren: new Set(['p-main-with-children']),
  });
  assert.equal(
    standalonePick?.productId,
    'p-standalone-pairing',
    'Must pair standalone products (both parentId: null) while skipping deleted/archived/parent-with-children/parent-flagged'
  );
  assert.equal(standalonePick?.angle, 'complementary_pairing');

  const sukiPick = selectTailoredFollowupProduct({
    reason: 'asked',
    primaryMatches: [],
    candidates: trickyCandidates,
    flaggedProductIds: new Set(['flagged-parent']),
    recentlyBoughtProductIds: new Set(),
    parentIdsWithChildren: new Set(['p-main-with-children']),
    sukiRecommendedNames: ['Heat Resistant Sandok'],
  });
  assert.equal(sukiPick?.productId, 'p-standalone-pairing');
  assert.equal(sukiPick?.angle, 'suki_pick');

  const noContext = selectTailoredFollowupProduct({
    reason: 'asked',
    primaryMatches: [],
    candidates: trickyCandidates,
    flaggedProductIds: new Set(),
    recentlyBoughtProductIds: new Set(),
  });
  assert.equal(noContext, null, 'Must return null when there is no primary, pairing, or suki context');
}

// 8. Last-touch ROI attribution prevents double/triple counting across Touch 1/2/3
{
  const summary = computeFollowupPerformanceMetrics(
    [
      { id: 'f1', stage: 1, psid: 'psid-1', sentAtIso: '2026-12-10T01:00:00Z', replied: false },
      { id: 'f2', stage: 2, psid: 'psid-1', sentAtIso: '2026-12-10T09:00:00Z', replied: false },
      { id: 'f3', stage: 3, psid: 'psid-1', sentAtIso: '2026-12-10T18:00:00Z', replied: true },
    ],
    [
      {
        id: 'ord-1',
        psid: 'psid-1',
        createdAtMs: new Date('2026-12-11T02:00:00Z').getTime(),
        revenueExclSf: 1640,
      },
      {
        id: 'ord-2',
        psid: 'psid-1',
        createdAtMs: new Date('2026-12-11T05:00:00Z').getTime(),
        revenueExclSf: 500,
      },
    ],
    30
  );
  assert.equal(summary.totalOrders7d, 2, 'Each order must be counted once across all stages');
  assert.equal(summary.totalRevenue7d, 2140, 'Revenue must not be double/triple counted');
  assert.equal(summary.stages[0].orders7d, 0, 'Stage 1 should not get credit when Stage 3 touched last');
  assert.equal(summary.stages[1].orders7d, 0, 'Stage 2 should not get credit when Stage 3 touched last');
  assert.equal(summary.stages[2].orders7d, 2, 'Stage 3 gets last-touch attribution for both orders');
  assert.equal(summary.stages[2].conv7dPct, 100, 'Unique converted follow-ups should cap conv7dPct at 100%');
}

// 9. Follow-up auto-send guards: real page reply, recent human follow-up, missing photo note, blocking cards
{
  const lastCustMs = Date.parse('2026-12-21T01:00:00Z');
  const nowMs = Date.parse('2026-12-21T04:00:00Z');

  const onlyNoiseAndHolding: ThreadLogRow[] = [
    { id: '1', sender_type: 'customer', message_text: 'How much?', created_at: '2026-12-21T01:00:00Z' },
    {
      id: '2',
      sender_type: 'agent',
      message_text: 'Hi Lyn! Magandang Buhay! Salamat po sa pag-message sa Negosyanteng Pinoy PH.',
      created_at: '2026-12-21T01:00:05Z',
    },
    {
      id: '3',
      sender_type: 'agent',
      message_text: 'Hello po! Sandali lang po, ipinasa ko na po ang inyong tanong sa aming sales team.',
      created_at: '2026-12-21T01:01:00Z',
      metadata: { sent_by_bot: true },
    },
    {
      id: '4',
      sender_type: 'agent',
      message_text: 'Failed bot reply',
      created_at: '2026-12-21T01:02:00Z',
      metadata: { delivery: 'failed' },
    },
  ];
  assert.deepEqual(
    hasRealPageReplyAfter(onlyNoiseAndHolding, lastCustMs, nowMs),
    { ok: false, reason: 'no_real_reply' },
    'Welcome greetings, holding messages, and failed deliveries do not count as real replies'
  );

  const recentHumanFollowup: ThreadLogRow[] = [
    ...onlyNoiseAndHolding,
    {
      id: '5',
      sender_type: 'agent',
      message_text: 'Hello po maam, ₱1,640 po ito',
      created_at: '2026-12-21T01:05:00Z',
      metadata: { sent_by_bot: true },
    },
    {
      id: '6',
      sender_type: 'agent',
      message_text: 'Maam check in lang po if kukunin nyo na?',
      created_at: '2026-12-21T03:15:00Z',
    },
  ];
  assert.deepEqual(
    hasRealPageReplyAfter(recentHumanFollowup, lastCustMs, nowMs),
    { ok: false, reason: 'recent_human_followup' },
    'Human follow-up sent >=1h after customer msg and within last 2h must pause auto follow-up'
  );

  const normalBotReply: ThreadLogRow[] = [
    { id: '1', sender_type: 'customer', message_text: 'How much?', created_at: '2026-12-21T01:00:00Z' },
    {
      id: '2',
      sender_type: 'agent',
      message_text: '₱1,640 po ang 25kg rice barrel!',
      created_at: '2026-12-21T01:02:00Z',
      metadata: { sent_by_bot: true },
    },
  ];
  assert.deepEqual(hasRealPageReplyAfter(normalBotReply, lastCustMs, nowMs), { ok: true });

  assert.equal(
    stripMissingPhotoNote('Baka magustuhan nyo ito (nasa taas po yung photo). Check out!', false),
    'Baka magustuhan nyo ito. Check out!'
  );
  assert.equal(
    stripMissingPhotoNote('Baka magustuhan nyo ito (nasa baba po yung photo).', false),
    'Baka magustuhan nyo ito.'
  );
  assert.equal(
    stripMissingPhotoNote('Baka magustuhan nyo ito (nasa taas po yung photo).', true),
    'Baka magustuhan nyo ito (nasa taas po yung photo).'
  );

  assert.equal(isBlockingFollowupActionType('chatbot_escalation'), true);
  assert.equal(isBlockingFollowupActionType('payment_proof'), true);
  assert.equal(isBlockingFollowupActionType('delivery_promise'), false);
}

// 10. Recommender must never pitch unrelated product families + template wording uses nasa taas & strips internal terms
{
  const microwavePrimary: MatchedProductContext = {
    productId: 'p-micro',
    parentId: null,
    name: 'Astron Digital Microwave Oven 20L',
    variantName: '20L',
    category: 'Appliances',
    sellingPrice: 3500,
    effectivePrice: 3500,
    isOnSale: false,
    installmentPrice: null,
    shelfStock: 2,
    availabilityStatus: 'in_stock',
    supplierFlagStatus: null,
    supplierFlagNote: null,
    altProductNames: [],
    newPrice: null,
    checkAgainOn: null,
    descriptionSnippet: null,
    matchSource: 'text',
  };
  const unrelatedAppliance: CandidateCatalogProduct = {
    id: 'p-blender',
    parentId: null,
    name: 'Eureka 1.25L Blender',
    variantName: null,
    category: 'Appliances',
    sellingPrice: 1350,
    salePrice: null,
    isOnSale: false,
    installmentPrice: null,
    shelfStock: 5,
    stockLevel: 5,
    images: ['https://example.com/blender.jpg'],
  };
  const unrelatedTape: CandidateCatalogProduct = {
    id: 'p-tape',
    parentId: null,
    name: 'Waterproof Tape - 5m',
    variantName: null,
    category: 'Hardware',
    sellingPrice: 50,
    salePrice: null,
    isOnSale: false,
    installmentPrice: null,
    shelfStock: 10,
    stockLevel: 10,
    images: ['https://example.com/tape.jpg'],
  };

  assert.equal(
    selectTailoredFollowupProduct({
      reason: 'budget',
      primaryMatches: [microwavePrimary],
      candidates: [unrelatedAppliance, unrelatedTape],
      flaggedProductIds: new Set(),
      recentlyBoughtProductIds: new Set(),
    }),
    null,
    'Budget/fallback must never pitch Eureka Blender or Waterproof Tape for a Microwave inquiry'
  );

  const tpl = buildTemplateFollowupDraft({
    stage: 2,
    reason: 'asked',
    customerName: 'Lyn',
    recommendedProduct: {
      productId: 'p-1',
      name: 'Stainless Sandok',
      price: 180,
      installmentPrice: null,
      category: 'Accessories',
      imageUrl: 'https://example.com/s.jpg',
      angle: 'complementary_pairing',
      pitchHint: 'pair',
    },
    willAttachPhoto: true,
  });
  assert.ok(tpl.includes('(nasa taas po yung photo)'), 'Stage 2 template must say nasa taas');
  assert.ok(!tpl.includes('nasa baba'), 'Stage 2 template must never say nasa baba');

  const cleanedInternal = sanitizeFollowupDraft('Our chatbot and CRM Copilot checked this for you.');
  assert.ok(!/\b(?:chatbot|CRM|Copilot)\b/i.test(cleanedInternal), 'Must strip internal tool terms');
}

// 11. Build-audit hardening: Stage 2 photo-mention match, HTTP-5xx helpers, declined filter, brand family, Ma'am/Sir strip, & source checks
{
  // Live mismatch cases caught by audit
  assert.equal(
    draftMentionsRecommendedProduct(
      'Hello po! Para po sa Vichelena 12pcs set, ₱3,420 po ang cash price.',
      'New Kaisa 3in1 HoneyComb Cookware Set KV-9929'
    ),
    false,
    'Vichelena 12pcs draft must NOT attach New Kaisa KV-9929 photo'
  );
  assert.equal(
    draftMentionsRecommendedProduct(
      'Hello po, Daisy! Ang available po natin ay ang Standard Rice Cooker with Steamer (1.8L) sa halagang ₱1,950.',
      'CYP1 Mixing Bowls - 18cm'
    ),
    false,
    'Rice Cooker draft must NOT attach CYP1 Mixing Bowls photo'
  );
  assert.equal(
    draftMentionsRecommendedProduct(
      'Hello po! Pasensya na po kung naligaw kayo sa location namin, pero pwede po kayong mag-order.',
      'CYP1 Mixing Bowls - 18cm'
    ),
    false,
    'Location draft must NOT attach CYP1 Mixing Bowls photo'
  );
  assert.equal(
    draftMentionsRecommendedProduct(
      'Hello po ulit! Natingnan ninyo ba ang mga presyo ng Vichelena cookware sets na binigay ko sa taas?',
      'VICHELENA COOKWARE SETS  - (VL8)'
    ),
    false,
    'Generic Vichelena cookware draft must NOT attach VL8 photo without mentioning VL8'
  );

  // Valid Stage 2 matches
  assert.equal(
    draftMentionsRecommendedProduct(
      'Baka magustuhan ninyo itong Vichelena 8pcs VL8 na nagkakahalaga ng ₱2,250.',
      'VICHELENA COOKWARE SETS  - (VL8)'
    ),
    true
  );
  assert.equal(
    draftMentionsRecommendedProduct(
      'Baka gusto niyo rin silipin itong Extra Thick Oil Pot - 1200ml sa halagang ₱260.',
      'Extra Thick Oil Pots - 1200ml'
    ),
    true
  );
  assert.equal(
    draftMentionsRecommendedProduct(
      'Gusto niyo na pong isabay itong CYP1 Mixing Bowls sa ₱55?',
      'CYP1 Mixing Bowls - 18cm'
    ),
    true
  );

  // Ambiguous delivery & compare text
  assert.equal(isAmbiguousDeliveryError('Pancake send failed (HTTP 500)'), true);
  assert.equal(isAmbiguousDeliveryError('Request timed out'), true);
  assert.equal(isAmbiguousDeliveryError('Blocked by Meta 24-hour messaging window'), false);
  assert.equal(normalizeFollowupCompareText('Hello   po\n  Eloisa! '), 'Hello po Eloisa!');

  // Declined / bought elsewhere must not classify as 'ready'
  assert.equal(followupReason(['Sayang nka order na ako']), null);
  assert.equal(followupReason(['nakabili na po ako sa iba']), null);
  assert.equal(followupReason(['pass muna po, thank you']), null);
  assert.equal(followupReason(['Paano mag-order ng Stainless Oil Drainer?']), 'ready');

  // isFollowupSeriesClosed short-circuiting
  assert.equal(isFollowupSeriesClosed([{ stage: 1, status: 'replied' }], true), true);
  assert.equal(isFollowupSeriesClosed([{ stage: 2, status: 'sent' }], false), true);
  assert.equal(isFollowupSeriesClosed([{ stage: 1, status: 'sent' }], true), false);

  // Same-brand unrelated category must not match sharesProductFamily
  assert.equal(sharesProductFamily('Astron Digital Microwave Oven 20L', 'Astron Stand Fan 16"'), false);
  assert.equal(sharesProductFamily('Vichelena V8 Cookware Set', 'Vichelena VL8 Cookware Set'), true);

  // Complementary pairing prefers mid-value >= ₱150 over ₱55 item
  const wokPrimary: MatchedProductContext = {
    productId: 'p-wok',
    parentId: 'par-wok',
    name: 'Stainless Wokpan 36cm',
    variantName: '36cm',
    category: 'Cookware',
    sellingPrice: 690,
    effectivePrice: 690,
    isOnSale: false,
    installmentPrice: null,
    shelfStock: 5,
    availabilityStatus: 'in_stock',
    supplierFlagStatus: null,
    supplierFlagNote: null,
    altProductNames: [],
    newPrice: null,
    checkAgainOn: null,
    descriptionSnippet: null,
    matchSource: 'text',
  };
  const pairingPick = selectTailoredFollowupProduct({
    reason: 'asked',
    primaryMatches: [wokPrimary],
    candidates: [
      {
        id: 'p-bowl-55',
        parentId: null,
        name: 'CYP1 Mixing Bowls - 18cm',
        variantName: '18cm',
        category: 'Accessories',
        sellingPrice: 55,
        salePrice: null,
        isOnSale: false,
        installmentPrice: null,
        shelfStock: 10,
        stockLevel: 10,
        images: ['https://example.com/bowl.jpg'],
      },
      {
        id: 'p-drainer-290',
        parentId: null,
        name: 'Stainless Oil Drainer with Tray',
        variantName: 'Medium',
        category: 'Accessories',
        sellingPrice: 290,
        salePrice: null,
        isOnSale: false,
        installmentPrice: null,
        shelfStock: 10,
        stockLevel: 10,
        images: ['https://example.com/drainer.jpg'],
      },
    ],
    flaggedProductIds: new Set(),
    recentlyBoughtProductIds: new Set(),
  });
  assert.equal(pairingPick?.productId, 'p-drainer-290', 'Complementary pairing should prefer ₱150+ mid-value pairing over ₱55 item');

  // Ma'am/Sir stripped
  const noMaamSir = sanitizeFollowupDraft("Naiintindihan ko po, Ma'am/Sir! Salamat po.");
  assert.ok(!/ma'?am\s*\/\s*sir/i.test(noMaamSir), "Must strip Ma'am/Sir");

  // Source-level assertions for critical DB status & cron flags
  const guardsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/services/chatbot/chat-followup-guards.ts'),
    'utf8'
  );
  assert.ok(guardsSrc.includes(".eq('status', 'pending_confirm')"), 'Guards must query pending_confirm');
  assert.ok(guardsSrc.includes('pending_handoff_json'), 'Guards must check pending_handoff_json');
  assert.ok(!guardsSrc.includes(".eq('status', 'pending')"), 'Guards must not query nonexistent pending status');

  const cronSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/app/api/cron/chatbot-scan/route.ts'),
    'utf8'
  );
  assert.ok(cronSrc.includes('Boolean(fu?.ran)'), 'Cron must report Boolean(fu?.ran)');
  assert.ok(cronSrc.includes('Boolean(hw?.ran)'), 'Cron must report Boolean(hw?.ran)');
}

// 12. Cron follow-up budget helper, cheap stage-due pre-filter, and log assignee extractor
{
  const nowMs = Date.parse('2026-12-22T02:00:00Z');
  assert.equal(computeFollowupCronBudgetMs(35_000, { nowMs }), 24_000);
  assert.equal(computeFollowupCronBudgetMs(20_000, { nowMs }), 14_000);
  assert.equal(
    computeFollowupCronBudgetMs(15_000, {
      nowMs,
      lastFollowupScanAt: new Date(nowMs - 2 * 60_000).toISOString(),
    }),
    0,
    'Fresh scan should not burn throttle lock on cramped leftover slice'
  );
  assert.equal(
    computeFollowupCronBudgetMs(15_000, {
      nowMs,
      lastFollowupScanAt: new Date(nowMs - 12 * 60_000).toISOString(),
    }),
    12_000,
    'Stale scan (>=10m) should use modest slice to avoid starvation'
  );
  assert.equal(
    computeFollowupCronBudgetMs(10_000, {
      nowMs,
      lastFollowupScanAt: new Date(nowMs - 20 * 60_000).toISOString(),
    }),
    0,
    'Less than 11s left should return 0 even when stale'
  );

  // couldAnyStageBeDueNow
  const baseRow = { id: 'r1', customer_psid: 'p1', customer_last_at: new Date(nowMs - 15 * 3600_000).toISOString() };
  assert.equal(couldAnyStageBeDueNow([], nowMs - 3 * 3600_000, true, nowMs), true);
  assert.equal(
    couldAnyStageBeDueNow(
      [{ ...baseRow, stage: 1, status: 'sent', due_at: new Date(nowMs - 2 * 3600_000).toISOString(), sent_at: new Date(nowMs - 1 * 3600_000).toISOString() }],
      nowMs - 15 * 3600_000,
      true,
      nowMs
    ),
    false,
    'Stage 1 sent 1h ago cannot be due for Stage 2 yet'
  );
  assert.equal(
    couldAnyStageBeDueNow(
      [{ ...baseRow, stage: 1, status: 'sent', due_at: new Date(nowMs - 6 * 3600_000).toISOString(), sent_at: new Date(nowMs - 5 * 3600_000).toISOString() }],
      nowMs - 11 * 3600_000,
      true,
      nowMs
    ),
    true,
    'Stage 1 sent 5h ago with customer msg 11h ago can be due for Stage 2'
  );
  assert.equal(
    couldAnyStageBeDueNow(
      [
        { ...baseRow, stage: 1, status: 'sent', due_at: new Date(nowMs - 14 * 3600_000).toISOString(), sent_at: new Date(nowMs - 14 * 3600_000).toISOString() },
        { ...baseRow, id: 'r2', stage: 2, status: 'sent', due_at: new Date(nowMs - 3 * 3600_000).toISOString(), sent_at: new Date(nowMs - 3 * 3600_000).toISOString() },
      ],
      nowMs - 22 * 3600_000,
      true,
      nowMs
    ),
    false,
    'Stage 2 sent 3h ago cannot be due for Stage 3 yet'
  );
  assert.equal(
    couldAnyStageBeDueNow(
      [
        { ...baseRow, stage: 1, status: 'sent', due_at: new Date(nowMs - 14 * 3600_000).toISOString(), sent_at: new Date(nowMs - 14 * 3600_000).toISOString() },
        { ...baseRow, id: 'r2', stage: 2, status: 'sent', due_at: new Date(nowMs - 7 * 3600_000).toISOString(), sent_at: new Date(nowMs - 7 * 3600_000).toISOString() },
      ],
      nowMs - 22 * 3600_000,
      true,
      nowMs
    ),
    true,
    'Stage 2 sent 7h ago with customer msg 22h ago can be due for Stage 3 when enabled'
  );
  assert.equal(
    couldAnyStageBeDueNow(
      [
        { ...baseRow, stage: 1, status: 'sent', due_at: new Date(nowMs - 14 * 3600_000).toISOString(), sent_at: new Date(nowMs - 14 * 3600_000).toISOString() },
        { ...baseRow, id: 'r2', stage: 2, status: 'sent', due_at: new Date(nowMs - 7 * 3600_000).toISOString(), sent_at: new Date(nowMs - 7 * 3600_000).toISOString() },
      ],
      nowMs - 22 * 3600_000,
      false,
      nowMs
    ),
    false,
    'Stage 2 sent 7h ago cannot be due for Stage 3 when stage3Enabled is false'
  );
  assert.equal(
    couldAnyStageBeDueNow(
      [{ ...baseRow, stage: 1, status: 'replied', due_at: new Date(nowMs - 6 * 3600_000).toISOString(), sent_at: null }],
      nowMs - 15 * 3600_000,
      true,
      nowMs
    ),
    false,
    'Closed series (replied) must return false'
  );
  assert.equal(
    couldAnyStageBeDueNow(
      [{ ...baseRow, stage: 1, status: 'skipped', due_at: new Date(nowMs - 6 * 3600_000).toISOString(), sent_at: null }],
      nowMs - 15 * 3600_000,
      true,
      nowMs
    ),
    false,
    'Closed series (skipped) must return false'
  );

  // extractLatestMetaAssigneeFromLogs
  assert.equal(
    extractLatestMetaAssigneeFromLogs([
      { sender_type: 'agent', message_text: 'This chat was assigned to Jessa Dalangin - Vergara through an automation.', created_at: '2026-12-22T00:00:00Z' },
      { sender_type: 'customer', message_text: 'Magkano po?', created_at: '2026-12-22T00:01:00Z' },
      { sender_type: 'agent', message_text: 'Keneth assigned this conversation to Czarina Suyat.', created_at: '2026-12-22T00:02:00Z' },
    ]),
    'Czarina Suyat'
  );
  assert.equal(
    extractLatestMetaAssigneeFromLogs([
      { sender_type: 'customer', message_text: 'Hello', created_at: '2026-12-22T00:01:00Z' },
    ]),
    null
  );

  // 8:30 PM PHT pull-forward regression checks (Stage 2 & Stage 3) + impossible Stage 3
  const noonPht = pht('2026-12-22T12:00:00');
  const s1At2pm = new Date(pht('2026-12-22T14:00:00')).toISOString();
  const s1Row = { id: 'pf-s1', customer_psid: 'p2', customer_last_at: new Date(noonPht).toISOString(), stage: 1 as const, status: 'sent', due_at: s1At2pm, sent_at: s1At2pm };
  assert.equal(
    couldAnyStageBeDueNow([s1Row], noonPht, true, pht('2026-12-22T20:25:00')),
    false,
    'Midday lead Stage 2 pulled to 8:30 PM PHT must not be due at 8:25 PM PHT'
  );
  assert.equal(
    couldAnyStageBeDueNow([s1Row], noonPht, true, pht('2026-12-22T20:35:00')),
    true,
    'Midday lead Stage 2 pulled to 8:30 PM PHT must be due at 8:35 PM PHT'
  );

  const twoAmPht = pht('2026-12-22T02:00:00');
  const s1At8am = new Date(pht('2026-12-22T08:00:00')).toISOString();
  const s2At12pm = new Date(pht('2026-12-22T12:00:00')).toISOString();
  const s3Rows = [
    { id: 'pf-a1', customer_psid: 'p3', customer_last_at: new Date(twoAmPht).toISOString(), stage: 1 as const, status: 'sent', due_at: s1At8am, sent_at: s1At8am },
    { id: 'pf-a2', customer_psid: 'p3', customer_last_at: new Date(twoAmPht).toISOString(), stage: 2 as const, status: 'sent', due_at: s2At12pm, sent_at: s2At12pm },
  ];
  assert.equal(
    couldAnyStageBeDueNow(s3Rows, twoAmPht, true, pht('2026-12-22T20:25:00')),
    false,
    'Overnight lead Stage 3 pulled to 8:30 PM PHT must not be due at 8:25 PM PHT'
  );
  assert.equal(
    couldAnyStageBeDueNow(s3Rows, twoAmPht, true, pht('2026-12-22T20:35:00')),
    true,
    'Overnight lead Stage 3 pulled to 8:30 PM PHT must be due at 8:35 PM PHT'
  );

  const lateS2Iso = new Date(noonPht + 19 * 3600_000).toISOString();
  assert.equal(
    couldAnyStageBeDueNow(
      [
        { ...s1Row, stage: 1 },
        { ...s1Row, id: 'pf-s2-late', stage: 2, due_at: lateS2Iso, sent_at: lateS2Iso },
      ],
      noonPht,
      true,
      noonPht + 22 * 3600_000
    ),
    false,
    'Stage 3 that cannot fit before 24h close must return false'
  );

  // Source-level assertions for build-audit fixes
  const cleanupSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/services/chatbot/chat-followup-cleanup.ts'),
    'utf8'
  );
  assert.ok(
    cleanupSrc.includes(".gt('window_closes_at', sendableCutoffIso)"),
    'Recovery update must stay disjoint from expired update'
  );
  const scanSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/services/chatbot/chat-followup-scan.ts'),
    'utf8'
  );
  assert.ok(
    scanSrc.indexOf('if (isNightNow() && !opts.dryRun)') < scanSrc.indexOf('chat_followup_candidates'),
    'Quiet-hours check must run before chat_followup_candidates RPC'
  );
  const prefilterSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/services/chatbot/chat-followup-prefilter.ts'),
    'utf8'
  );
  assert.ok(prefilterSrc.includes('existingResults.find'), 'Prefilter must check existingResults errors');
  assert.ok(prefilterSrc.includes('customersChecked'), 'Prefilter must expose customersChecked');
  const cronSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/app/api/cron/chatbot-scan/route.ts'),
    'utf8'
  );
  assert.ok(cronSrc.includes('deadlineMs - Date.now() >= 6_000'), 'Copilot gate must align with 6s reserve');
}

console.log('ALL_CHAT_FOLLOWUP_OPTION_A_TESTS_PASSED');
