/**
 * Pure (zero-DB) product recommendation ranker for the Messenger `/shop`.
 * Combines past inquiries, ad/comment clicks, customer persona, induction fit,
 * and complementary "isabay sa shipping" pairings without calling any LLM.
 */
import {
  extractSearchKeywords,
  scoreProductText,
} from '@/lib/services/chatbot/chatbot-product-ranking';
import type {
  PersonaType,
  PriceTier,
  ShopProductItem,
  ShopSuggestedProduct,
  ShopSuggestionReasonKind,
  ShopSuggestionsResponse,
} from '@/types';

export interface CustomerRecommendationSignals {
  personaType?: PersonaType | string | null;
  personaRecommendedIds?: string[];
  personaRecommendedNames?: string[];
  unboughtInquiryItems?: string[];
  recentChatTexts?: string[];
  adAndCommentTexts?: string[];
  interests?: string[];
  favoriteCategories?: string[];
  priceTier?: PriceTier | string | null;
  isInductionUser?: boolean;
  recentlyBoughtProductIds?: ReadonlySet<string>;
  excludeProductIds?: ReadonlySet<string>;
  anchorProducts?: ShopProductItem[];
}

const COMPLEMENTARY_SHOP_RULES: Array<{ match: RegExp; companionTerms: string[] }> = [
  {
    match: /(wok|wokpan|kawali|kawa|kaldero|casserole|cookware|steamer|pot|pan)/i,
    companionTerms: ['oil drainer', 'sandok', 'syanse', 'mixing bowl', 'lid', 'tong'],
  },
  {
    match: /(rice barrel|rice dispenser|lagayan ng bigas|food warmer|rack|organizer)/i,
    companionTerms: ['food warmer', 'measuring cup', 'mixing bowl', 'rack', 'strainer', 'tray'],
  },
  {
    match: /(pressure cooker|blender|mixer|oven|air fryer|juicer|induction)/i,
    companionTerms: ['mixing bowl', 'measuring cup', 'strainer', 'tong', 'whisk', 'spatula'],
  },
  {
    match: /(chafing|food warmer|catering|negosyo|commercial)/i,
    companionTerms: ['serving spoon', 'tong', 'ladle', 'tray', 'food warmer'],
  },
];

const NEGOSYO_AFFINITY_RE =
  /(commercial|heavy duty|food warmer|chafing|rice barrel|dispenser|60cm|50cm|40cm|casserole|steamer|rack|mixer|blender|juicer)/i;

const OFW_GIFT_AFFINITY_RE =
  /(set|oven|air fryer|blender|cookware|rice|induction|pressure cooker|warmer)/i;

function personaMatchBadge(personaType?: string | null): string {
  switch (personaType) {
    case 'small_negosyo':
    case 'reseller':
      return 'Para sa negosyo mo';
    case 'ofw_sender':
      return 'Magandang padala';
    case 'nanay_home':
      return 'Bagay sa kusina mo';
    case 'gift_buyer':
      return 'Magandang pang-regalo';
    default:
      return 'Bagay sa Iyo';
  }
}

function isEligibleItem(
  item: ShopProductItem,
  signals: CustomerRecommendationSignals
): boolean {
  if (!item.isInStock) return false;
  if (!item.images || item.images.length === 0) return false;
  if (signals.excludeProductIds?.has(item.id)) return false;
  if (item.variants.some((v) => signals.excludeProductIds?.has(v.id))) return false;
  if (item.variants.every((v) => v.isPreorderFlagged)) return false;
  const isReseller = signals.personaType === 'reseller';
  if (!isReseller && signals.recentlyBoughtProductIds) {
    if (signals.recentlyBoughtProductIds.has(item.id)) return false;
    if (item.variants.some((v) => signals.recentlyBoughtProductIds!.has(v.id))) return false;
  }
  return true;
}

function priceTierBonus(item: ShopProductItem, tier?: string | null): number {
  if (!tier || tier === 'mixed') return 0;
  const p = item.minPrice;
  if (tier === 'budget' && p <= 900) return 14;
  if (tier === 'mid' && p >= 600 && p <= 2800) return 12;
  if (tier === 'premium' && p >= 1500) return 14;
  return 0;
}

export function rankShopSuggestions(
  catalog: ShopProductItem[],
  signals: CustomerRecommendationSignals,
  opts: { limit: number; mode: 'home' | 'product' | 'cart' }
): ShopSuggestionsResponse {
  const limit = Math.max(1, Math.min(12, opts.limit));
  const eligible = catalog.filter((item) => isEligibleItem(item, signals));

  const inquiryText = [
    ...(signals.unboughtInquiryItems ?? []),
    ...(signals.recentChatTexts ?? []),
  ]
    .join(' ')
    .trim();
  const inquiryKeywords = inquiryText ? extractSearchKeywords(inquiryText, 10) : [];

  const adText = (signals.adAndCommentTexts ?? []).join(' ').trim();
  const adKeywords = adText ? extractSearchKeywords(adText, 8) : [];

  const interestText = (signals.interests ?? []).join(' ').trim();
  const interestKeywords = interestText ? extractSearchKeywords(interestText, 6) : [];

  const recIdSet = new Set((signals.personaRecommendedIds ?? []).filter(Boolean));
  const recNamesLower = (signals.personaRecommendedNames ?? [])
    .map((n) => n.trim().toLowerCase())
    .filter((n) => n.length >= 3);
  const favCatsLower = new Set(
    (signals.favoriteCategories ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean)
  );

  const anchorText = (signals.anchorProducts ?? [])
    .map((a) => `${a.name} ${a.category}`)
    .join(' ');
  const companionTerms = COMPLEMENTARY_SHOP_RULES.filter((r) => r.match.test(anchorText)).flatMap(
    (r) => r.companionTerms
  );
  const anchorCategories = new Set(
    (signals.anchorProducts ?? []).map((a) => a.category.toLowerCase()).filter(Boolean)
  );

  const hasCustomerSignals = Boolean(
    inquiryKeywords.length > 0 ||
      adKeywords.length > 0 ||
      recIdSet.size > 0 ||
      recNamesLower.length > 0 ||
      favCatsLower.size > 0 ||
      interestKeywords.length > 0 ||
      signals.isInductionUser ||
      signals.personaType
  );

  const scored = eligible.map((item) => {
    let score = 0;
    let reasonKind: ShopSuggestionReasonKind = 'suki_favorite';
    let badgeLabel = item.hasSale ? 'On Sale' : 'Suki Favorite';

    const textSample = {
      name: item.name,
      variant_name: item.variants.map((v) => v.label).join(' '),
      category: item.category || null,
      description: item.description || null,
    };
    const itemNameLower = item.name.toLowerCase();

    // 1. Past unbought inquiries & recent chat messages (highest priority)
    if (inquiryKeywords.length > 0) {
      const hitScore = scoreProductText(textSample, inquiryKeywords);
      if (hitScore >= 2) {
        score += 100 + Math.min(35, hitScore * 5);
        reasonKind = 'past_inquiry';
        badgeLabel = 'Base sa inquiry mo';
      }
    }

    // 2. Recent FB Ad click / post comment
    if (adKeywords.length > 0) {
      const adScore = scoreProductText(textSample, adKeywords);
      if (adScore >= 2) {
        score += 88 + Math.min(30, adScore * 5);
        if (reasonKind === 'suki_favorite') {
          reasonKind = 'ad_interest';
          badgeLabel = 'Nakita mo sa FB';
        }
      }
    }

    // 3. Persona AI recommended_items
    const isPersonaHit =
      recIdSet.has(item.id) ||
      item.variants.some((v) => recIdSet.has(v.id)) ||
      recNamesLower.some((r) => itemNameLower.includes(r) || r.includes(itemNameLower));
    if (isPersonaHit) {
      score += 95;
      if (reasonKind === 'suki_favorite') {
        reasonKind = 'persona_match';
        badgeLabel = personaMatchBadge(signals.personaType);
      }
    }

    // 4. Complementary add-on pairing (PDP / Cart)
    if (opts.mode !== 'home' && anchorText) {
      const matchesCompanion = companionTerms.some((term) => itemNameLower.includes(term));
      const sameCategoryAlt = item.category && anchorCategories.has(item.category.toLowerCase());
      if (matchesCompanion) {
        score += 85;
        if (reasonKind === 'suki_favorite') {
          reasonKind = 'complementary';
          badgeLabel = 'Isabay na · 1 SF lang';
        }
      } else if (sameCategoryAlt && item.minPrice <= 1200) {
        score += 38;
        if (reasonKind === 'suki_favorite') {
          reasonKind = 'complementary';
          badgeLabel = 'Bagay isabay';
        }
      }
    }

    // 5. Persona profile affinities (categories, interests, stove type, price tier)
    if (item.category && favCatsLower.has(item.category.toLowerCase())) {
      score += 30;
      if (reasonKind === 'suki_favorite') {
        reasonKind = 'persona_match';
        badgeLabel = personaMatchBadge(signals.personaType);
      }
    }
    if (interestKeywords.length > 0) {
      const intScore = scoreProductText(textSample, interestKeywords);
      if (intScore >= 2) {
        score += 26;
        if (reasonKind === 'suki_favorite') {
          reasonKind = 'persona_match';
          badgeLabel = personaMatchBadge(signals.personaType);
        }
      }
    }
    if (signals.isInductionUser && item.isInductionReady) {
      score += 34;
      if (reasonKind === 'suki_favorite') {
        reasonKind = 'induction_fit';
        badgeLabel = 'Induction Ready';
      }
    }
    if (signals.personaType === 'small_negosyo' && NEGOSYO_AFFINITY_RE.test(item.name)) {
      score += 22;
    }
    if (signals.personaType === 'ofw_sender' && OFW_GIFT_AFFINITY_RE.test(item.name)) {
      score += 18;
    }
    score += priceTierBonus(item, signals.priceTier);

    // 6. Storefront quality signals
    if (item.isFeatured) score += 20;
    if (item.hasSale) score += 12;

    return { item, score, reasonKind, badgeLabel };
  });

  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));

  // Diversify categories (at most 2 per category when other categories are available)
  const picked: ShopSuggestedProduct[] = [];
  const catCounts = new Map<string, number>();
  const deferred: typeof scored = [];

  for (const entry of scored) {
    if (picked.length >= limit) break;
    const catKey = (entry.item.category || 'other').toLowerCase();
    const count = catCounts.get(catKey) ?? 0;
    if (count < 2) {
      catCounts.set(catKey, count + 1);
      picked.push({
        item: entry.item,
        badgeLabel: entry.badgeLabel,
        reasonKind: entry.reasonKind,
      });
    } else {
      deferred.push(entry);
    }
  }
  for (const entry of deferred) {
    if (picked.length >= limit) break;
    picked.push({
      item: entry.item,
      badgeLabel: entry.badgeLabel,
      reasonKind: entry.reasonKind,
    });
  }

  const isPersonalized =
    hasCustomerSignals &&
    picked.some((p) => p.reasonKind !== 'suki_favorite' && p.reasonKind !== 'complementary');

  if (opts.mode === 'cart') {
    return {
      suggestions: picked,
      headline: 'Isabay na — isang SF na lang',
      subheadline: 'Mga paboritong kasama ng nasa cart mo',
      isPersonalized,
    };
  }
  if (opts.mode === 'product') {
    return {
      suggestions: picked,
      headline: 'Bagay Isabay sa Order Mo',
      subheadline: 'Isang shipping fee na lang pag sinabay sa cart',
      isPersonalized,
    };
  }
  return {
    suggestions: picked,
    headline: isPersonalized ? 'Suggested Para sa Iyo' : 'Mga Paborito ng Suki',
    subheadline: isPersonalized
      ? 'Base sa mga tanong mo at hilig na gamit'
      : 'Pinakamabenta at ready to ship nationwide',
    isPersonalized,
  };
}
