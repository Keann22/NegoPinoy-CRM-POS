/**
 * Offline unit tests for chatbot ad-product retrieval & English quick-reply handling.
 * Zero live DB, zero network, zero Gemini API calls.
 * Run: npx tsx scripts/tests/chatbot-ad-retrieval.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractSearchKeywords,
  namesAProduct,
} from '@/lib/services/chatbot/chatbot-product-ranking';
import {
  buildAdSearchQuery,
  buildAdTextOnlyQuery,
} from '@/lib/services/chatbot/chatbot-ad-referral-service';
import { retrieveCommentReplyProducts } from '@/lib/services/chatbot/chatbot-comment-reply-service';
import { searchProductsForInquiry } from '@/lib/services/chatbot/chatbot-product-search';
import { retrieveChatbotContext } from '@/lib/services/chatbot/chatbot-retrieval-service';
import {
  chatContextForSearch,
  classifyMetaThread,
  isMetaSystemOrNoise,
} from '@/lib/services/chatbot/meta-thread-state';
import { retrieveCopilotCandidateVariants } from '@/lib/services/messenger-ai/messenger-product-retrieval';
import { buildCopilotThreadContext } from '@/lib/services/messenger-ai/messenger-thread-context';

type Row = Record<string, unknown>;

function ilikeMatch(value: unknown, pattern: string): boolean {
  const str = String(value ?? '').toLowerCase();
  const escaped = pattern
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(str);
}

function makeFakeSupabase(seed: {
  products: Row[];
  referrals: Row[];
  comments?: Row[];
  rpc?: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: null }>;
}) {
  const tableQueries: Record<string, number> = {};
  const tables: Record<string, Row[]> = {
    products: seed.products,
    messenger_product_aliases: [],
    messenger_ad_referrals: seed.referrals,
    pancake_post_comments: seed.comments ?? [],
    supplier_stock_flags: [],
    customers: [],
    orders: [],
    chatbot_sessions: [],
  };

  const makeChain = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;
    let single = false;

    const run = () => {
      tableQueries[table] = (tableQueries[table] ?? 0) + 1;
      let rows = (tables[table] ?? []).filter((r) => filters.every((fn) => fn(r)));
      if (orderCol) {
        const col = orderCol;
        rows = [...rows].sort((a, b) => {
          const av = String(a[col] ?? '');
          const bv = String(b[col] ?? '');
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (limitN !== null) rows = rows.slice(0, limitN);
      return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
    };

    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return chain;
      },
      neq: (col: string, val: unknown) => {
        filters.push((r) => r[col] !== val);
        return chain;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return chain;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return chain;
      },
      ilike: (col: string, pat: string) => {
        filters.push((r) => ilikeMatch(r[col], pat));
        return chain;
      },
      gte: (col: string, val: unknown) => {
        filters.push((r) => String(r[col] ?? '') >= String(val));
        return chain;
      },
      not: (col: string, op: string, val: string) => {
        if (op === 'ilike') {
          filters.push((r) => !ilikeMatch(r[col], val));
        }
        return chain;
      },
      or: (expr: string) => {
        const parts = expr.split(',').map((p) => p.trim()).filter(Boolean);
        filters.push((r) =>
          parts.some((part) => {
            const notNullMatch = part.match(/^([a-z0-9_]+)\.not\.is\.null$/i);
            if (notNullMatch) {
              return r[notNullMatch[1]] != null;
            }
            const ilikeExpr = part.match(/^([a-z0-9_]+)\.ilike\.(.+)$/i);
            if (ilikeExpr) {
              return ilikeMatch(r[ilikeExpr[1]], ilikeExpr[2]);
            }
            return true;
          })
        );
        return chain;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return chain;
      },
      limit: (n: number) => {
        limitN = n;
        return chain;
      },
      maybeSingle: async () => {
        single = true;
        return run();
      },
      single: async () => {
        single = true;
        return run();
      },
      then: (resolve: (v: unknown) => void) => resolve(run()),
    };
    return chain;
  };

  return {
    tableQueries,
    from: (table: string) => makeChain(table),
    rpc: (fn: string, args?: Record<string, unknown>) =>
      seed.rpc ? seed.rpc(fn, args) : Promise.resolve({ data: [], error: null }),
  } as unknown as SupabaseClient & { tableQueries: Record<string, number> };
}

const sampleProducts: Row[] = [
  {
    id: 'vichelena-parent',
    parent_id: null,
    name: 'VICHELENA COOKWARE SETS',
    variant_name: null,
    category: 'Cookware',
    description: 'Vichelena Germany Stainless Steel Cookware Sets',
    specs: null,
    selling_price: 0,
    sale_price: null,
    is_on_sale: false,
    installment_price: null,
    shelf_stock: 0,
    stock_level: 0,
    images: null,
  },
  {
    id: 'vichelena-v6',
    parent_id: 'vichelena-parent',
    name: 'VICHELENA COOKWARE SETS  - (V6)',
    variant_name: '(V6)',
    category: 'Cookware',
    description: '6pcs stainless cookware set',
    specs: null,
    selling_price: 1850,
    sale_price: null,
    is_on_sale: false,
    installment_price: 2100,
    shelf_stock: 0,
    stock_level: 0,
    images: null,
  },
  {
    id: 'vichelena-v8',
    parent_id: 'vichelena-parent',
    name: 'VICHELENA COOKWARE SETS  - (V8)',
    variant_name: '(V8)',
    category: 'Cookware',
    description: '8pcs stainless cookware set',
    specs: null,
    selling_price: 2350,
    sale_price: null,
    is_on_sale: false,
    installment_price: 2640,
    shelf_stock: 5,
    stock_level: 5,
    images: null,
  },
  {
    id: 'plate-set',
    parent_id: null,
    name: 'Floral plate set (Babasagin) -DESIGN #2',
    variant_name: 'Floral plate set (Babasagin) -DESIGN #2',
    category: '',
    description: '24-Piece dinnerware set, dishwasher safe, many designs included',
    specs: null,
    selling_price: 1500,
    sale_price: null,
    is_on_sale: false,
    installment_price: null,
    shelf_stock: 0,
    stock_level: 0,
    images: null,
  },
  {
    id: 'knife-set',
    parent_id: null,
    name: 'Zepter NONSTICK KNIFE SET with Peeler',
    variant_name: null,
    category: 'General Items',
    description: '6-Piece Knife Set, ovenproof and dishwasher safe',
    specs: null,
    selling_price: 700,
    sale_price: null,
    is_on_sale: false,
    installment_price: null,
    shelf_stock: 2,
    stock_level: 2,
    images: null,
  },
  {
    id: 'pan-24cm',
    parent_id: null,
    name: 'Stainless Frying pan - 24cm',
    variant_name: '24cm',
    category: 'Cookware',
    description: '24cm stainless frying pan',
    specs: null,
    selling_price: 650,
    sale_price: null,
    is_on_sale: false,
    installment_price: null,
    shelf_stock: 4,
    stock_level: 4,
    images: null,
  },
  {
    id: 'stockpot-35cm',
    parent_id: null,
    name: 'STOCK POTS (thick version) SHALLOW - 35cm',
    variant_name: '35cm',
    category: 'Cookware',
    description: 'Big stainless steel stockpot',
    specs: null,
    selling_price: 1450,
    sale_price: null,
    is_on_sale: false,
    installment_price: null,
    shelf_stock: 3,
    stock_level: 3,
    images: null,
  },
  {
    id: 'mickey-mug',
    parent_id: null,
    name: 'M!ckey and Friends long Mug - MICKEY',
    variant_name: 'MICKEY',
    category: 'Tableware',
    description: 'Mickey long mug',
    specs: null,
    selling_price: 465,
    sale_price: null,
    is_on_sale: false,
    installment_price: null,
    shelf_stock: 3,
    stock_level: 3,
    images: null,
  },
  {
    id: 'new-arrival-blender',
    parent_id: null,
    name: 'New Arrival Blender',
    variant_name: null,
    category: 'Appliances',
    description: 'Heavy duty kitchen blender',
    specs: null,
    selling_price: 1200,
    sale_price: null,
    is_on_sale: false,
    installment_price: null,
    shelf_stock: 2,
    stock_level: 2,
    images: null,
  },
];

async function run() {
  // 1. namesAProduct treats English ad quick-replies as vague, while real product queries stay specific.
  assert.equal(namesAProduct("How many pieces are included?\nWhat's the price of this set?"), false);
  assert.equal(namesAProduct('Is it dishwasher safe?'), false);
  assert.equal(
    namesAProduct("How many pieces are included?\nWhat's the price of this set?\nIs it dishwasher safe?"),
    false
  );
  assert.equal(namesAProduct('Magkano ang presyo bawat set'), false);
  assert.equal(namesAProduct('meron po ba kayong 24cm lang ma pan po stainles'), true);
  assert.equal(namesAProduct('How much each Rice Barrel'), true);
  // Contractions, hyphenated attributes, and common English quick-replies must be treated as vague.
  assert.equal(namesAProduct("Doesn't it rust?"), false);
  assert.equal(namesAProduct("Isn't this stainless steel?"), false);
  assert.equal(namesAProduct("I don't know which size to get"), false);
  assert.equal(namesAProduct('Is it non-stick?'), false);
  assert.equal(namesAProduct('Can I see more photos?'), false);
  assert.equal(namesAProduct('Are these items induction compatible?'), false);
  assert.equal(namesAProduct('Do you offer cash on delivery?'), false);
  assert.equal(namesAProduct('Is this available in other colors?'), false);
  assert.equal(namesAProduct('Can I make a purchase?'), false);
  assert.equal(namesAProduct('glue stick'), true);
  assert.equal(extractSearchKeywords('kawaling', 6)[0]?.namePatterns.includes('%wok%'), true);
  assert.equal(extractSearchKeywords('kaserola', 6)[0]?.namePatterns.includes('%vichelena%'), true);

  // 2. buildAdSearchQuery retains customer sizes + ad metadata and drops question filler.
  const adQuery = buildAdSearchQuery('10L magkano? How many pieces are included?', {
    campaignName: 'Vichelena 3 cookware set',
    adTitle: 'Vichelena 3 cookware set — Vichelena 3 cookware set Ad',
    postCaption: 'GERMAN STAINLESS COOKWARE SETS FLEXING',
  });
  const adKeywords = extractSearchKeywords(adQuery, 10).map((k) => k.label);
  assert.equal(adKeywords.includes('10l'), true);
  assert.equal(adKeywords.includes('vichelena'), true);
  assert.equal(adKeywords.includes('cookware'), true);
  assert.equal(adKeywords.includes('many'), false);
  assert.equal(adKeywords.includes('included'), false);

  // 2b. Multi-size & promo-question postCaption must not evict campaignName / adTitle.
  const multiSizeQuery = buildAdSearchQuery('Hm po?', {
    campaignName: 'Big Stock Pot',
    adTitle: 'Big Stock Pot',
    postCaption: 'BIG STOCK POTS 25cm 30cm 35cm 40cm 45cm 50cm 55cm 60cm 65cm 70cm! Message us now!',
  });
  const multiSizeLabels = extractSearchKeywords(multiSizeQuery, 10).map((k) => k.label);
  assert.equal(multiSizeLabels.includes('25cm'), false);
  assert.equal(multiSizeLabels.includes('pot'), true);

  const promoCaptionQuery = buildAdSearchQuery('10L magkano?', {
    campaignName: 'Big Stock Pot',
    adTitle: 'Big Stock Pot',
    postCaption:
      'Gusto mo ba ng matibay na pang-negosyo? Sulit sa budget!\nMessage us now for promo price!\nMay COD nationwide at hulugan!\nGrab yours today, heavy duty stainless!',
  });
  const promoLabels = extractSearchKeywords(promoCaptionQuery, 10).map((k) => k.label);
  assert.equal(promoLabels.includes('10l'), true);
  assert.equal(promoLabels.includes('pot'), true);

  // 3a. English quick-reply on Vichelena ad returns Vichelena variants at the top.
  const sbVichelena = makeFakeSupabase({
    products: sampleProducts,
    referrals: [
      {
        id: 'ref_1',
        customer_psid: 'psid_razel',
        ad_id: '120239330398420475',
        campaign_name: 'Vichelena 3 cookware set',
        ad_title: 'Vichelena 3 cookware set — Vichelena 3 cookware set Ad',
        post_caption: 'GERMAN STAINLESS COOKWARE SETS FLEXING',
        photo_url: null,
        source: 'pancake_api',
        clicked_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
  });
  const ctxEnglish = await retrieveChatbotContext(sbVichelena, {
    psid: 'psid_razel',
    searchText: "How many pieces are included?\nWhat's the price of this set?",
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  const englishIds = ctxEnglish.matchedProducts.map((p) => p.productId);
  assert.equal(englishIds[0]?.startsWith('vichelena-'), true);
  assert.equal(englishIds.includes('vichelena-v6'), true);
  assert.equal(englishIds.includes('vichelena-v8'), true);

  // 3b. Unfamiliar non-stopword question ("ovenproof") on an ad still includes Vichelena variants.
  const ctxOvenproof = await retrieveChatbotContext(sbVichelena, {
    psid: 'psid_razel',
    searchText: "Is it ovenproof? What's the price of this set?",
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  const ovenproofIds = ctxOvenproof.matchedProducts.map((p) => p.productId);
  assert.equal(ovenproofIds.includes('vichelena-v6'), true);
  assert.equal(ovenproofIds.includes('vichelena-v8'), true);

  // 3c. Explicit different-product inquiry ("24cm pan") + Big Stock Pot ad keeps 24cm pan first.
  const sbStockpot = makeFakeSupabase({
    products: sampleProducts,
    referrals: [
      {
        id: 'ref_2',
        customer_psid: 'psid_jocelyn',
        ad_id: 'ad_stockpot',
        campaign_name: 'Big Stock Pot',
        ad_title: 'Big Stock Pot',
        post_caption: 'Stainless Steel Stockpots',
        photo_url: null,
        source: 'pancake_api',
        clicked_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
  });
  const ctxExplicit = await retrieveChatbotContext(sbStockpot, {
    psid: 'psid_jocelyn',
    searchText: '24cm pan',
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  assert.equal(ctxExplicit.matchedProducts[0]?.productId, 'pan-24cm');

  // 3d. Vague contextText does NOT hijack ad; product-naming contextText ("Mickey Mug") stays ahead of older ad.
  const ctxVagueHistory = await retrieveChatbotContext(sbVichelena, {
    psid: 'psid_razel',
    searchText: "What's the price of this set?",
    contextText: 'How many pieces are included?',
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  assert.equal(ctxVagueHistory.matchedProducts[0]?.productId.startsWith('vichelena-'), true);

  const ctxNamedHistory = await retrieveChatbotContext(sbVichelena, {
    psid: 'psid_razel',
    searchText: 'Magkano po ito?',
    contextText: 'Mickey Mug po sana',
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  assert.equal(ctxNamedHistory.matchedProducts[0]?.productId, 'mickey-mug');

  // 3e. Explicit >8-variant product line ("Rice Barrel") with 3-day-old ad keeps all 12 variants;
  //     with a fresh (<24h) ad, keeps top 10 explicit + up to 5 ad variants.
  const riceBarrels: Row[] = Array.from({ length: 12 }, (_, idx) => ({
    id: `rb-${idx + 1}`,
    parent_id: null,
    name: `Stainless Rice Barrel - ${(idx + 5) * 5}kg`,
    variant_name: `${(idx + 5) * 5}kg`,
    category: 'Storage',
    description: 'Stainless rice barrel',
    specs: null,
    selling_price: 750 + idx * 100,
    sale_price: null,
    is_on_sale: false,
    installment_price: null,
    shelf_stock: 2,
    stock_level: 2,
    images: null,
  }));
  const threeDaysAgoIso = new Date(Date.now() - 3 * 86400_000).toISOString();
  const sbStaleAdMultiVar = makeFakeSupabase({
    products: [...sampleProducts, ...riceBarrels],
    referrals: [
      {
        id: 'ref_stale',
        customer_psid: 'psid_rb',
        ad_id: 'ad_vichelena',
        campaign_name: 'Vichelena 3 cookware set',
        ad_title: 'Vichelena 3 cookware set',
        post_caption: 'GERMAN STAINLESS COOKWARE SETS',
        photo_url: null,
        source: 'pancake_api',
        clicked_at: threeDaysAgoIso,
        created_at: threeDaysAgoIso,
      },
    ],
  });
  const ctxRbStale = await retrieveChatbotContext(sbStaleAdMultiVar, {
    psid: 'psid_rb',
    searchText: 'Hm rice barrel',
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  assert.equal(ctxRbStale.matchedProducts.filter((p) => p.productId.startsWith('rb-')).length, 12);

  const sbFreshAdMultiVar = makeFakeSupabase({
    products: [...sampleProducts, ...riceBarrels],
    referrals: [
      {
        id: 'ref_fresh',
        customer_psid: 'psid_rb_fresh',
        ad_id: 'ad_vichelena',
        campaign_name: 'Vichelena 3 cookware set',
        ad_title: 'Vichelena 3 cookware set',
        post_caption: 'GERMAN STAINLESS COOKWARE SETS',
        photo_url: null,
        source: 'pancake_api',
        clicked_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
  });
  const ctxRbFresh = await retrieveChatbotContext(sbFreshAdMultiVar, {
    psid: 'psid_rb_fresh',
    searchText: 'Hm rice barrel',
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  const freshRbCount = ctxRbFresh.matchedProducts.filter((p) => p.productId.startsWith('rb-')).length;
  assert.equal(freshRbCount >= 10, true);
  assert.equal(ctxRbFresh.matchedProducts.some((p) => p.productId.startsWith('vichelena-')), true);

  // 3f. postComment fallback with ownImage=true does NOT re-run image embedding fetch.
  const sbComment = makeFakeSupabase({
    products: sampleProducts,
    referrals: [],
    comments: [
      {
        id: 'c1',
        customer_psid: 'psid_comment',
        comment_text: 'hm po',
        post_id: 'post_1',
        post_caption: 'ZzzzzUnmatchedPostCaption',
        post_image_url: 'https://example.invalid/post.jpg',
        commented_at: new Date().toISOString(),
      },
    ],
  });
  let imageFetchCount = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes('example.invalid')) imageFetchCount++;
    throw new Error('offline test fetch');
  }) as typeof fetch;
  try {
    await retrieveChatbotContext(sbComment, {
      psid: 'psid_comment',
      searchText: 'Hm po?',
      attachmentUrl: 'https://example.invalid/customer.jpg',
      hideOwnPastAnswers: true,
      skipKnowledgeSearch: true,
    });
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(imageFetchCount, 1, 'ownImage must not be re-embedded in postComment fallback');

  // 3g. Named ad with photo_url runs text-first and skips thumbnail visual override;
  //     generic/photo-only ad with photo_url falls back to visual search.
  const sbNamedWithThumb = makeFakeSupabase({
    products: sampleProducts,
    referrals: [
      {
        id: 'ref_thumb_named',
        customer_psid: 'psid_thumb_named',
        ad_id: 'ad_thumb_named',
        campaign_name: 'Vichelena 3 cookware set',
        ad_title: 'Vichelena 3 cookware set — Vichelena 3 cookware set Ad',
        post_caption: 'GERMAN STAINLESS COOKWARE SETS FLEXING',
        photo_url: 'https://example.invalid/vichelena-thumb.jpg',
        source: 'pancake_api',
        clicked_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
  });
  const sbGenericWithThumb = makeFakeSupabase({
    products: sampleProducts,
    referrals: [
      {
        id: 'ref_thumb_generic',
        customer_psid: 'psid_thumb_generic',
        ad_id: 'ad_thumb_generic',
        campaign_name: 'New Sales Ad',
        ad_title: 'New Sales Ad',
        post_caption: null,
        photo_url: 'https://example.invalid/generic-ad-thumb.jpg',
        source: 'pancake_api',
        clicked_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
  });
  let namedThumbFetchCount = 0;
  let genericThumbFetchCount = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes('vichelena-thumb.jpg')) namedThumbFetchCount++;
    if (u.includes('generic-ad-thumb.jpg')) genericThumbFetchCount++;
    throw new Error('offline test fetch');
  }) as typeof fetch;
  try {
    const resNamed = await retrieveChatbotContext(sbNamedWithThumb, {
      psid: 'psid_thumb_named',
      searchText: "How many pieces are included?\nWhat's the price of this set?",
      hideOwnPastAnswers: true,
      skipKnowledgeSearch: true,
    });
    assert.equal(resNamed.matchedProducts[0]?.productId.startsWith('vichelena-'), true);
    assert.equal(namedThumbFetchCount, 0, 'Named ad should not fetch thumbnail for visual override');

    await retrieveChatbotContext(sbGenericWithThumb, {
      psid: 'psid_thumb_generic',
      searchText: 'Hm po?',
      hideOwnPastAnswers: true,
      skipKnowledgeSearch: true,
    });
    assert.equal(genericThumbFetchCount, 1, 'Generic/photo-only ad should fall back to visual search');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. [Sent an attachment: ad_click] (agent or customer) is treated as system noise;
  //    chatContextForSearch strips Meta AI handoff lines.
  assert.equal(isMetaSystemOrNoise('[Sent an attachment: ad_click]'), true);
  const cls = classifyMetaThread([
    {
      id: '1',
      sender_type: 'agent',
      message_text: '[Sent an attachment: ad_click]',
      created_at: '2026-12-20T00:30:40.000Z',
      metadata: { source: 'pancake_live_sync' },
    },
    {
      id: '1b',
      sender_type: 'customer',
      message_text: '[Sent an attachment: ad_click]',
      created_at: '2026-12-20T00:30:41.000Z',
      metadata: { source: 'pancake_live_sync' },
    },
    {
      id: '2',
      sender_type: 'customer',
      message_text: 'How many pieces are included?',
      created_at: '2026-12-20T00:30:42.000Z',
      metadata: {},
    },
  ]);
  assert.equal(cls.state, 'idle');
  assert.equal(cls.cleanTranscript.length, 1);
  assert.equal(cls.cleanTranscript[0]?.sender, 'customer');

  const filteredCtx = chatContextForSearch(
    [
      {
        sender: 'customer',
        text: 'How many pieces are included?',
        createdAt: '2026-12-20T00:30:42.000Z',
        hasImage: false,
      },
      {
        sender: 'bot',
        text: "I've connected you with our team so they can help you.",
        createdAt: '2026-12-20T00:30:45.000Z',
        hasImage: false,
      },
    ],
    "What's the price of this set?"
  );
  assert.equal(filteredCtx.includes('connected you'), false);

  // 5. Copilot retrieveCopilotCandidateVariants ranks ad variants at the top on English quick-reply
  //    even when adTitle is empty and earlierSearchText is long & vague.
  const copilotCatalog = {
    productList: sampleProducts.map((p) => ({
      id: String(p.id),
      parent_id: p.parent_id ? String(p.parent_id) : null,
      name: String(p.name),
      selling_price: Number(p.selling_price || 0),
      sale_price: null,
      is_on_sale: false,
      shelf_stock: Number(p.shelf_stock || 0),
      stock_level: Number(p.stock_level || 0),
    })),
    productCategoryMap: new Map(sampleProducts.map((p) => [String(p.id), String(p.category || '')])),
  };
  const copilotRes = await retrieveCopilotCandidateVariants(sbVichelena, {
    psid: 'psid_razel',
    burstText: "How many pieces are included?\nWhat's the price of this set?",
    attachmentUrl: null,
    earlierSearchText: "Doesn't it rust?\nCan I see more photos?\nDo you offer cash on delivery?",
    catalog: copilotCatalog,
    aliasRows: [],
    chatbotHint: null,
    skipVisualSearch: true,
  });
  assert.equal(copilotRes.candidateVariants[0]?.id.startsWith('vichelena-'), true);

  // 6. Generic Meta ad names ("New Sales Ad"), photo-only ads + customer sizes ("38cm"),
  //    and vague-only captions must fall back to ad.photoUrl visual search even when
  //    catalog has "New Arrival Blender" or 38cm/stainless items.
  assert.equal(
    buildAdTextOnlyQuery({
      campaignName: 'New Sales Ad',
      adTitle: 'New Engagement Ad — New Sales Ad',
      postCaption: null,
    }),
    ''
  );
  const sbGenericCases = makeFakeSupabase({
    products: sampleProducts,
    referrals: [
      {
        id: 'ref_photo_size',
        customer_psid: 'psid_photo_size',
        ad_id: 'ad_photo_size',
        campaign_name: null,
        ad_title: null,
        post_caption: null,
        photo_url: 'https://example.invalid/photo-only-38cm.jpg',
        source: 'pancake_api',
        clicked_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      {
        id: 'ref_vague_cap',
        customer_psid: 'psid_vague_cap',
        ad_id: 'ad_vague_cap',
        campaign_name: 'New Sales Ad',
        ad_title: 'New Sales Ad',
        post_caption: 'HEAVY DUTY STAINLESS STEEL SET PROMO SALE',
        photo_url: 'https://example.invalid/vague-caption.jpg',
        source: 'pancake_api',
        clicked_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
    comments: [
      {
        id: 'c_vague',
        customer_psid: 'psid_vague_comment',
        comment_text: 'hm po',
        post_id: 'post_vague',
        post_caption: 'HEAVY DUTY STAINLESS STEEL SET PROMO SALE',
        post_image_url: 'https://example.invalid/vague-comment.jpg',
        commented_at: new Date().toISOString(),
      },
    ],
  });
  let photoSizeFetches = 0;
  let vagueCapFetches = 0;
  let vagueCommentFetches = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes('photo-only-38cm.jpg')) photoSizeFetches++;
    if (u.includes('vague-caption.jpg')) vagueCapFetches++;
    if (u.includes('vague-comment.jpg')) vagueCommentFetches++;
    throw new Error('offline test fetch');
  }) as typeof fetch;
  try {
    await retrieveChatbotContext(sbGenericCases, {
      psid: 'psid_photo_size',
      searchText: 'May 38cm po ba?',
      hideOwnPastAnswers: true,
      skipKnowledgeSearch: true,
    });
    await retrieveChatbotContext(sbGenericCases, {
      psid: 'psid_vague_cap',
      searchText: 'Hm po?',
      hideOwnPastAnswers: true,
      skipKnowledgeSearch: true,
    });
    await retrieveChatbotContext(sbGenericCases, {
      psid: 'psid_vague_comment',
      searchText: 'Hm po?',
      hideOwnPastAnswers: true,
      skipKnowledgeSearch: true,
    });
    assert.equal(photoSizeFetches, 1, 'Photo-only ad with 38cm query must fall back to visual search');
    assert.equal(vagueCapFetches, 1, 'Vague-caption + New Sales Ad must fall back to visual search');
    assert.equal(vagueCommentFetches, 1, 'Vague-caption postComment must fall back to visual search');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 7. retrieveCommentReplyProducts uses text-first + visual fallback (no thumbnail eviction).
  let commentNamedFetches = 0;
  let commentGenericFetches = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes('comment-vichelena.jpg')) commentNamedFetches++;
    if (u.includes('comment-generic.jpg')) commentGenericFetches++;
    throw new Error('offline test fetch');
  }) as typeof fetch;
  try {
    const namedCommentProds = await retrieveCommentReplyProducts(sbGenericCases, {
      commentText: 'Hm po?',
      adCampaignName: 'Vichelena 3 cookware set',
      postCaption: 'GERMAN STAINLESS COOKWARE SETS FLEXING',
      postImageUrl: 'https://example.invalid/comment-vichelena.jpg',
    });
    assert.equal(namedCommentProds[0]?.productId.startsWith('vichelena-'), true);
    assert.equal(commentNamedFetches, 0, 'Named post comment must not fetch thumbnail for visual override');

    await retrieveCommentReplyProducts(sbGenericCases, {
      commentText: 'Hm po?',
      adCampaignName: 'New Sales Ad',
      postCaption: 'PROMO SALE HEAVY DUTY SET',
      postImageUrl: 'https://example.invalid/comment-generic.jpg',
    });
    assert.equal(commentGenericFetches, 1, 'Generic post comment must fall back to visual search');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 8. Returning-customer fresh ad click beats 5-day-old chat history, while older ad still
  //    defers to newer named chat history.
  const fiveDaysAgoIso = new Date(Date.now() - 5 * 86400_000).toISOString();
  const fiveMinsAgoIso = new Date(Date.now() - 5 * 60_000).toISOString();
  const ctxFreshAdOverOldChat = await retrieveChatbotContext(sbStaleAdMultiVar, {
    psid: 'psid_rb_fresh',
    searchText: "What's the price of this set?",
    contextText: 'Hm rice barrel',
    contextLatestAt: fiveDaysAgoIso,
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  // Make sure sbFreshAdMultiVar (clickedAt = now) puts Vichelena ahead of 5-day-old rice barrel.
  const ctxFreshAdReturning = await retrieveChatbotContext(sbFreshAdMultiVar, {
    psid: 'psid_rb_fresh',
    searchText: "What's the price of this set?",
    contextText: 'Hm rice barrel',
    contextLatestAt: fiveDaysAgoIso,
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  assert.equal(ctxFreshAdReturning.matchedProducts[0]?.productId.startsWith('vichelena-'), true);
  void ctxFreshAdOverOldChat;

  const ctxNewerChatOverOldAd = await retrieveChatbotContext(sbStaleAdMultiVar, {
    psid: 'psid_rb',
    searchText: 'Magkano po ito?',
    contextText: 'Mickey Mug po sana',
    contextLatestAt: fiveMinsAgoIso,
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  assert.equal(ctxNewerChatOverOldAd.matchedProducts[0]?.productId, 'mickey-mug');

  // 9. buildCopilotThreadContext: 24h Meta AI stale guard, same-second bot vs Meta AI,
  //    handoff line filtering in cleanTextForSearch, and Tagalog/English handoff stopwords.
  assert.equal(namesAProduct("I've connected you with our team so they can help you."), false);
  assert.equal(namesAProduct('Naikonekta na po kita sa aming team member.'), false);
  const copilotThread = buildCopilotThreadContext(
    [
      {
        id: 'm1',
        sender_type: 'agent',
        message_text: 'Your AI agent will respond.',
        created_at: '2026-12-10T01:00:00.000Z',
      },
      {
        id: 'm2',
        sender_type: 'agent',
        message_text: "I've connected you with our team so they can help you.",
        created_at: '2026-12-10T01:01:00.000Z',
      },
      {
        id: 'm3',
        sender_type: 'agent',
        message_text: 'Our bot reply',
        created_at: '2026-12-10T01:01:00.000Z',
        metadata: { sent_by_bot: true },
      },
      {
        id: 'm4',
        sender_type: 'agent',
        message_text: 'Human Business Suite reply 30h later',
        created_at: '2026-12-11T07:05:00.000Z',
      },
    ],
    null
  );
  assert.equal(copilotThread.lines[0]?.speaker, 'meta_ai');
  assert.equal(copilotThread.lines[1]?.speaker, 'bot', 'Same-second sent_by_bot must stay bot, not meta_ai');
  assert.equal(copilotThread.lines[2]?.speaker, 'sales', '>24h reply after Meta AI must be sales, not meta_ai');
  assert.equal(copilotThread.cleanTextForSearch.includes('connected you'), false);

  // 10. Alias query efficiency: empty text skips alias table; retrieveChatbotContext queries it at most once.
  const sbAliasCount = makeFakeSupabase({
    products: sampleProducts,
    referrals: [
      {
        id: 'ref_alias_cnt',
        customer_psid: 'psid_alias_cnt',
        ad_id: 'ad_alias_cnt',
        campaign_name: 'Vichelena 3 cookware set',
        ad_title: 'Vichelena 3 cookware set',
        post_caption: 'GERMAN STAINLESS COOKWARE SETS',
        photo_url: null,
        source: 'pancake_api',
        clicked_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
  });
  await searchProductsForInquiry(sbAliasCount, '', undefined, 6);
  assert.equal(sbAliasCount.tableQueries.messenger_product_aliases ?? 0, 0, 'Empty query must skip alias lookup');

  await retrieveChatbotContext(sbAliasCount, {
    psid: 'psid_alias_cnt',
    searchText: 'Hm po?',
    contextText: '24cm pan po',
    hideOwnPastAnswers: true,
    skipKnowledgeSearch: true,
  });
  assert.equal(
    sbAliasCount.tableQueries.messenger_product_aliases ?? 0,
    1,
    'retrieveChatbotContext must load aliases at most once'
  );

  console.log('All chatbot-ad-retrieval tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
