import assert from 'node:assert/strict';
import { rankShopSuggestions } from '../../src/lib/shop/shop-recommendation-rules';
import type { ShopProductItem } from '../../src/types';

function makeProduct(overrides: Partial<ShopProductItem> & { id: string; name: string }): ShopProductItem {
  return {
    category: 'Cookware',
    description: '',
    images: ['https://sgkjdtwqqbrpmrfukhja.supabase.co/storage/v1/object/public/products/test.jpg'],
    variants: [
      {
        id: `${overrides.id}-v1`,
        name: overrides.name,
        label: 'Standard',
        regularPrice: 1200,
        salePrice: null,
        effectivePrice: 1200,
        installmentPrice: null,
        priceType: 'regular',
        imageUrl: 'https://sgkjdtwqqbrpmrfukhja.supabase.co/storage/v1/object/public/products/test.jpg',
        isPreorderFlagged: false,
        preorderNote: null,
        isInStock: true,
      },
    ],
    minPrice: 1200,
    maxPrice: 1200,
    hasSale: false,
    isFeatured: false,
    isInductionReady: false,
    isInStock: true,
    ...overrides,
  };
}

const catalog: ShopProductItem[] = [
  makeProduct({
    id: 'rice-barrel-25',
    name: 'Stainless Rice Barrel 25kg',
    category: 'Kitchen Storage',
    minPrice: 1640,
    maxPrice: 1640,
  }),
  makeProduct({
    id: 'wok-38',
    name: 'Ms. D Stainless Wokpan 38cm',
    category: 'Cookware',
    isInductionReady: true,
    minPrice: 1450,
    maxPrice: 1450,
  }),
  makeProduct({
    id: 'oil-drainer',
    name: 'Stainless Oil Drainer Rack',
    category: 'Kitchen Accessories',
    minPrice: 320,
    maxPrice: 320,
  }),
  makeProduct({
    id: 'food-warmer',
    name: 'Commercial Chafing Dish Food Warmer Set',
    category: 'Catering',
    isFeatured: true,
    minPrice: 2200,
    maxPrice: 2200,
  }),
  makeProduct({
    id: 'no-stock',
    name: 'Out of Stock Pressure Cooker',
    category: 'Appliances',
    isInStock: false,
    isFeatured: true,
  }),
  makeProduct({
    id: 'no-photo',
    name: 'No Photo Kettle',
    category: 'Cookware',
    images: [],
    isFeatured: true,
  }),
  makeProduct({
    id: 'induction-pot',
    name: 'Kaisa Induction Casserole Set',
    category: 'Cookware',
    isInductionReady: true,
    hasSale: true,
    minPrice: 1850,
    maxPrice: 1850,
  }),
];

// 1. Past inquiry outranks generic featured items and gets 'Base sa inquiry mo'
const resInquiry = rankShopSuggestions(
  catalog,
  {
    unboughtInquiryItems: ['rice barrel 25kg'],
    recentChatTexts: ['magkano po rice barrel 25kg?'],
  },
  { mode: 'home', limit: 4 }
);
assert.equal(resInquiry.suggestions[0]?.item.id, 'rice-barrel-25');
assert.equal(resInquiry.suggestions[0]?.badgeLabel, 'Base sa inquiry mo');
assert.equal(resInquiry.isPersonalized, true);

// 2. Excludes out-of-stock, no-photo, and recently bought items (unless reseller)
assert.ok(!resInquiry.suggestions.some((s) => s.item.id === 'no-stock'));
assert.ok(!resInquiry.suggestions.some((s) => s.item.id === 'no-photo'));

const resBought = rankShopSuggestions(
  catalog,
  {
    unboughtInquiryItems: ['rice barrel 25kg'],
    recentlyBoughtProductIds: new Set(['rice-barrel-25']),
  },
  { mode: 'home', limit: 4 }
);
assert.ok(!resBought.suggestions.some((s) => s.item.id === 'rice-barrel-25'));

// Reseller can still see repeat-buy items
const resReseller = rankShopSuggestions(
  catalog,
  {
    personaType: 'reseller',
    unboughtInquiryItems: ['rice barrel 25kg'],
    recentlyBoughtProductIds: new Set(['rice-barrel-25']),
  },
  { mode: 'home', limit: 4 }
);
assert.ok(resReseller.suggestions.some((s) => s.item.id === 'rice-barrel-25'));

// 3. Ad referral / comment click match gets 'Nakita mo sa FB'
const resAd = rankShopSuggestions(
  catalog,
  {
    adAndCommentTexts: ['Heavy duty stainless wokpan 38cm'],
  },
  { mode: 'home', limit: 4 }
);
assert.equal(resAd.suggestions[0]?.item.id, 'wok-38');
assert.equal(resAd.suggestions[0]?.badgeLabel, 'Nakita mo sa FB');

// 4. Complementary pairing on Product / Cart mode
const resCart = rankShopSuggestions(
  catalog,
  {
    anchorProducts: [catalog[1]], // wok-38
    excludeProductIds: new Set(['wok-38']),
  },
  { mode: 'cart', limit: 4 }
);
assert.equal(resCart.suggestions[0]?.item.id, 'oil-drainer');
assert.equal(resCart.suggestions[0]?.badgeLabel, 'Isabay na · 1 SF lang');

// 5. Induction user boost
const resInduction = rankShopSuggestions(
  catalog,
  {
    isInductionUser: true,
  },
  { mode: 'home', limit: 4 }
);
assert.ok(resInduction.suggestions.some((s) => s.item.isInductionReady));

// 6. Anonymous fallback returns featured/sale in-stock items cleanly
const resAnon = rankShopSuggestions(catalog, {}, { mode: 'home', limit: 4 });
assert.ok(resAnon.suggestions.length > 0);
assert.equal(resAnon.isPersonalized, false);
assert.equal(resAnon.headline, 'Mga Paborito ng Suki');

console.log('All shop-recommendations tests passed!');
