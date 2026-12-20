import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildAdSearchQuery,
  getRecentAdReferral,
} from '@/lib/services/chatbot/chatbot-ad-referral-service';
import {
  extractSearchKeywords,
  isPaymentReceiptCaption,
  namesAProduct,
  scoreProductText,
  sizesIn,
  stripSizes,
} from '@/lib/services/chatbot/chatbot-product-ranking';
import { isStickerImageUrl } from '@/lib/services/chatbot/meta-thread-state';
import type { SharedCatalogSnapshot } from '@/lib/services/customers/customer-profile-context';
import { shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import { embedImageUrl, toPgVector } from '@/lib/services/product-image-embedding-service';
import type { VariantSearchResult } from '@/types';
import { isValidProductAliasPhrase } from './messenger-learning-service';
import type { ChatbotSessionHint } from './messenger-thread-context';

export interface CopilotAliasRow {
  phrase_normalized: string;
  product_id: string;
  product_name: string;
}

const COLOR_HINT_RE = /\b(white|silver|gold|black|green|blue|red|pink|beige|gray|grey)\b/gi;
const PRICE_TOKEN_RE = /(?:₱|php|p)?\s*(\d{1,2},\d{3}|\d{3,5})(?:\.\d{2})?\b/gi;

/** Extracts plausible peso product prices (₱50–₱25,000) while ignoring phone numbers and years. */
export function extractPriceHints(text: string): number[] {
  const withoutPhones = text.replace(/(?:\+?63|0)\s*9\d{2}[\s-]?\d{3}[\s-]?\d{4}/g, ' ');
  const hints = new Set<number>();
  for (const m of withoutPhones.matchAll(PRICE_TOKEN_RE)) {
    const val = Number(m[1].replace(/,/g, ''));
    if (val >= 50 && val <= 25000 && val !== 2025 && val !== 2026 && val !== 2027) {
      hints.add(val);
    }
  }
  return Array.from(hints);
}

/** Lightweight leaf-variant catalog index for post-parse exact-name fallback. */
export function buildCatalogLeafSummary(catalog: SharedCatalogSnapshot): VariantSearchResult[] {
  const parentIds = new Set(catalog.productList.map((p) => p.parent_id).filter((id): id is string => Boolean(id)));
  return catalog.productList
    .filter((p) => !parentIds.has(p.id))
    .map((p) => ({
      id: p.id,
      name: p.name,
      sellingPrice: Number(p.is_on_sale && p.sale_price ? p.sale_price : p.selling_price || 0),
      shelfStock: shelfNumberOf({ shelf_stock: p.shelf_stock, stock_level: p.stock_level }, 0),
    }));
}

function matchesAliasPhrase(text: string, phrase: string): boolean {
  const p = phrase.trim().toLowerCase();
  return p.length <= 3 ? new RegExp(`\\b${p}\\b`, 'i').test(text) : text.includes(p);
}

/**
 * Shared smart product + visual retrieval for AI Copilot.
 * Reuses the Sales Chatbot's Taglish synonym ranking, unit parsing, vague-word thread lookback,
 * visual photo embeddings (for non-receipt photos), ad referrals, and Chatbot session picks.
 */
export async function retrieveCopilotCandidateVariants(
  supabase: SupabaseClient,
  params: {
    psid: string;
    burstText: string;
    attachmentUrl: string | null;
    earlierSearchText: string;
    catalog: SharedCatalogSnapshot;
    aliasRows: CopilotAliasRow[];
    chatbotHint: ChatbotSessionHint | null;
    asOfIso?: string;
    skipVisualSearch?: boolean;
  }
): Promise<{
  candidateVariants: VariantSearchResult[];
  matchedAliases: Array<{ phrase: string; productId: string; productName: string }>;
  visualMatchCount: number;
}> {
  const { psid, burstText, attachmentUrl, earlierSearchText, catalog, aliasRows, chatbotHint, asOfIso, skipVisualSearch } =
    params;

  // 1. Visual photo search on non-receipt photos (catches "paorder nito [photo]" AND prevents product photos from looking like payment proofs).
  const visualSimByProductId = new Map<string, number>();
  const visualMatchPromise = (async () => {
    // "Magkano po ito? Pwede hulog?" with a product photo still gets the photo search.
    if (!attachmentUrl || isStickerImageUrl(attachmentUrl) || skipVisualSearch || isPaymentReceiptCaption(burstText)) return;
    try {
      const vec = await embedImageUrl(attachmentUrl);
      const { data: imgMatches } = await supabase.rpc('match_products_by_image_embedding', {
        query_embedding: toPgVector(vec),
        match_threshold: 0.70,
        match_count: 6,
      });
      const rows = (imgMatches as Array<{ product_id: string; root_id: string; similarity: number }>) || [];
      for (const m of rows) {
        const sim = Number(m.similarity || 0);
        const pid = String(m.product_id || '');
        const rid = String(m.root_id || '');
        if (pid) visualSimByProductId.set(pid, Math.max(visualSimByProductId.get(pid) ?? 0, sim));
        if (rid && rid !== pid) {
          for (const prod of catalog.productList) {
            if (prod.parent_id === rid) {
              visualSimByProductId.set(prod.id, Math.max(visualSimByProductId.get(prod.id) ?? 0, sim * 0.92));
            }
          }
        }
      }
    } catch {
      // Fail-open if external image URL expired or embedding service timed out.
    }
  })();

  // 2. Recent ad referral (live mode only; skipped during historical replays to avoid time-travel).
  const adPromise = asOfIso ? Promise.resolve(null) : getRecentAdReferral(supabase, psid).catch(() => null);
  await Promise.all([visualMatchPromise, adPromise]);
  const ad = await adPromise;

  // 3. Learned aliases (burst priority > earlier thread priority).
  const lowerBurst = burstText.toLowerCase();
  const lowerCombined = `${lowerBurst}\n${earlierSearchText.toLowerCase()}`;
  const validAliases = aliasRows.filter((a) => isValidProductAliasPhrase(a.phrase_normalized));
  const burstAliases = validAliases.filter((a) => matchesAliasPhrase(lowerBurst, a.phrase_normalized));
  const threadAliases = validAliases.filter(
    (a) => !matchesAliasPhrase(lowerBurst, a.phrase_normalized) && matchesAliasPhrase(lowerCombined, a.phrase_normalized)
  );
  const matchedAliases = [...burstAliases, ...threadAliases].slice(0, 8).map((a) => ({
    phrase: a.phrase_normalized,
    productId: a.product_id,
    productName: a.product_name,
  }));
  const burstAliasIds = new Set(burstAliases.map((a) => a.product_id));
  const threadAliasIds = new Set(threadAliases.map((a) => a.product_id));

  // 4. Chatbot session draft / matched product hints.
  const draftProductIds = new Set(
    (chatbotHint?.orderDraft?.items ?? []).map((i) => i.productId).filter((id): id is string => Boolean(id))
  );
  const chatbotMatchedIds = new Set(
    (chatbotHint?.matchedProducts ?? []).map((p) => p.productId).filter(Boolean)
  );

  // 5. Smart Taglish keyword + unit + thread-lookback scoring.
  const burstKeywords = extractSearchKeywords(burstText, 8);
  const burstUnitLabels = burstKeywords.filter((k) => k.isUnit);
  const burstHasProductName = namesAProduct(burstText);
  const newestFirstEarlier = earlierSearchText.split('\n').reverse().join('\n');
  const earlierQuery = burstHasProductName
    ? earlierSearchText
    : `${sizesIn(burstText)}\n${stripSizes(newestFirstEarlier)}`;
  const earlierKeywords = extractSearchKeywords(earlierQuery, 12);
  const adKeywords = ad ? extractSearchKeywords(buildAdSearchQuery(burstText, ad), 8) : [];
  const orderedFallback =
    !burstHasProductName && !namesAProduct(earlierSearchText)
      ? [...adKeywords, ...earlierKeywords]
      : [...earlierKeywords, ...adKeywords];
  const seenThreadLabels = new Set(burstKeywords.map((bk) => bk.label));
  const threadKeywords = orderedFallback.filter((tk) => {
    if (seenThreadLabels.has(tk.label)) return false;
    seenThreadLabels.add(tk.label);
    return true;
  }).slice(0, 16);
  const burstColors = Array.from(new Set((burstText.toLowerCase().match(COLOR_HINT_RE) ?? []).map((c) => c.toLowerCase())));
  const priceHints = extractPriceHints(burstText);

  const byId = new Map(catalog.productList.map((p) => [p.id, p]));
  const parentIds = new Set(catalog.productList.map((p) => p.parent_id).filter((id): id is string => Boolean(id)));

  // Pre-score parent products so child variants inherit parent name hits (e.g. "kawa" -> "Stainless Steel Wok with Takip" parent -> 34cm/38cm/40cm variants).
  const parentKeywordScore = new Map<string, number>();
  for (const p of catalog.productList) {
    if (!parentIds.has(p.id)) continue;
    const rowLike = {
      name: p.name,
      variant_name: null,
      category: catalog.productCategoryMap.get(p.id) ?? null,
      description: null,
    };
    const s =
      scoreProductText(rowLike, burstKeywords) * 2 +
      scoreProductText(rowLike, threadKeywords) * (burstHasProductName ? 0.8 : 1.5);
    if (s > 0) parentKeywordScore.set(p.id, s);
  }

  const candidateVariants: VariantSearchResult[] = catalog.productList
    .filter((p) => !parentIds.has(p.id))
    .map((p) => {
      const rowLike = {
        name: p.name,
        variant_name: null,
        category: catalog.productCategoryMap.get(p.id) ?? null,
        description: null,
      };
      let score = 0;
      const visualSim = visualSimByProductId.get(p.id);
      if (visualSim) score += 25 + visualSim * 20;
      if (draftProductIds.has(p.id)) score += 30;
      else if (chatbotMatchedIds.has(p.id)) score += 15;

      if (burstAliasIds.has(p.id) || (p.parent_id && burstAliasIds.has(p.parent_id))) score += 45;
      else if (threadAliasIds.has(p.id) || (p.parent_id && threadAliasIds.has(p.parent_id))) score += 20;

      const burstKwScore = scoreProductText(rowLike, burstKeywords);
      const threadKwScore = scoreProductText(rowLike, threadKeywords);
      score += burstKwScore * 3;
      score += threadKwScore * (burstHasProductName ? 1.1 : 2.2);

      if (p.parent_id && parentKeywordScore.has(p.parent_id)) {
        score += parentKeywordScore.get(p.parent_id)! * 0.65;
      }

      // Exact unit/size match in variant name gets a strong boost so all requested sizes stay in top 25.
      const fullName = p.name;
      for (const uk of burstUnitLabels) {
        if (uk.test.test(fullName)) score += 8;
      }
      // Also check sizes mentioned in earlier thread when burst is a confirmation ("Opo tuloy po").
      if (!burstHasProductName) {
        for (const tk of threadKeywords) {
          if (tk.isUnit && tk.test.test(fullName)) score += 5;
        }
      }

      // Color tiebreaker (fixes Silver vs Gold, White vs Black).
      const lowerFull = fullName.toLowerCase();
      for (const color of burstColors) {
        if (lowerFull.includes(color)) score += 5;
      }

      // Price-hint boost (e.g. "Mine 500 Orocan", "5pcs 150") when product already has a text/parent hit.
      const effectivePrice = Number(p.is_on_sale && p.sale_price ? p.sale_price : p.selling_price || 0);
      if (score > 0 && priceHints.some((h) => Math.abs(effectivePrice - h) <= 10)) {
        score += 12;
      }

      const shelf = shelfNumberOf({ shelf_stock: p.shelf_stock, stock_level: p.stock_level }, 0);
      if (shelf > 0 && score > 0) score += 1;

      return {
        id: p.id,
        name: p.name,
        sellingPrice: effectivePrice,
        shelfStock: shelf,
        score,
        ...(visualSim ? { visualSimilarity: Math.round(visualSim * 100) / 100 } : {}),
        ...(draftProductIds.has(p.id) ? { fromChatbotDraft: true } : {}),
      };
    })
    .filter((x) => x.score >= 2.5)
    .sort((a, b) => b.score - a.score || b.shelfStock - a.shelfStock)
    .slice(0, 35)
    .map(({ score: _omit, ...variant }) => variant);

  // Ensure any product explicitly in chatbotHint.orderDraft is never pushed out of the 35-item list.
  const inList = new Set(candidateVariants.map((v) => v.id));
  for (const pid of draftProductIds) {
    if (inList.has(pid)) continue;
    const p = byId.get(pid);
    if (!p || parentIds.has(p.id)) continue;
    candidateVariants.unshift({
      id: p.id,
      name: p.name,
      sellingPrice: Number(p.is_on_sale && p.sale_price ? p.sale_price : p.selling_price || 0),
      shelfStock: shelfNumberOf({ shelf_stock: p.shelf_stock, stock_level: p.stock_level }, 0),
      fromChatbotDraft: true,
    });
  }

  return {
    candidateVariants: candidateVariants.slice(0, 35),
    matchedAliases,
    visualMatchCount: visualSimByProductId.size,
  };
}
