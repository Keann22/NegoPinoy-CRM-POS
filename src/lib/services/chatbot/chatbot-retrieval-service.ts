import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ImageSearchMatch,
  MatchedFaqItem,
  MatchedProductContext,
  PastAnswerExample,
  ProductAvailabilityStatus,
  ProductSpecs,
} from '@/types';
import { resolveProductImages } from '@/lib/product-images';
import { formatProductSpecsLine } from '@/lib/product-specs';
import { shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import {
  embedImageBase64,
  embedImageUrl,
  isIndexableImageUrl,
  toPgVector,
} from '@/lib/services/product-image-embedding-service';
import { listActiveFlags } from '@/lib/services/supplier-stock/supplier-flag-service';
import { ChatbotError, searchVerifiedFaqs } from './chatbot-knowledge-service';
import { syncPancakeAdReferralForPsid } from '@/lib/services/pancake/pancake-ad-context-service';
import {
  getRecentAdReferral,
  getRecentPostCommentContext,
  type AdReferralContext,
  type RecentPostCommentContext,
} from './chatbot-ad-referral-service';
import { loadCustomerContext, type RetrievedCustomerProfile } from './chatbot-customer-context';
import { searchPastAnswers } from './chatbot-past-answers-service';
import {
  extractSearchKeywords,
  isPaymentReceiptCaption,
  namesAProduct,
  scoreProductText,
  sizesIn,
  stripSizes,
} from './chatbot-product-ranking';

// Hard confidentiality wall: NEVER select initial_unit_cost, supplier_id, or supplier_pricing here.
const SAFE_PRODUCT_COLUMNS =
  'id, parent_id, name, variant_name, category, description, specs, selling_price, sale_price, is_on_sale, installment_price, shelf_stock, stock_level, images';


export type { CustomerOrderContextItem, RetrievedCustomerProfile } from './chatbot-customer-context';

/** Staff-entered specs first (sizes, material, stove), then the description, shortened when specs exist. */
function specsAndDescription(specs: ProductSpecs | null, description: string | null): string | null {
  const specsLine = formatProductSpecsLine(specs);
  const desc = description ? description.replace(/\s+/g, ' ').trim() : '';
  if (!specsLine) return desc ? desc.slice(0, 220) : null;
  return desc ? `${specsLine} | ${desc.slice(0, 160)}` : specsLine;
}

export interface RetrievedChatbotContext {
  customer: RetrievedCustomerProfile | null;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  pastAnswers: PastAnswerExample[];
  /** The ad the customer clicked in the last 7 days, if Meta or Pancake sent one. */
  adReferral: AdReferralContext | null;
  /** Latest Facebook post comment by this customer in the last 7 days (from Pancake). */
  recentPostComment: RecentPostCommentContext | null;
  allMatchedCategories: string[];
}

interface RawSafeProduct {
  id: string;
  parent_id: string | null;
  name: string;
  variant_name: string | null;
  category: string | null;
  description: string | null;
  specs: ProductSpecs | null;
  selling_price: number | null;
  sale_price: number | null;
  is_on_sale: boolean | null;
  installment_price: number | null;
  shelf_stock: number | null;
  stock_level: number | null;
  images?: string[] | null;
}

const VISUAL_MATCH_THRESHOLD = 0.72;

export async function searchProductsForInquiry(
  supabase: SupabaseClient,
  queryText: string,
  imageInput?: { url?: string | null; dataUri?: string | null },
  maxKeywords = 6
): Promise<MatchedProductContext[]> {
  const sourceById = new Map<
    string,
    { source: 'text' | 'alias' | 'image'; similarity?: number; matchedImageUrl?: string | null }
  >();
  const rawById = new Map<string, RawSafeProduct>();

  // 1. Visual product search from customer screenshot/photo
  const isLikelyReceipt = isPaymentReceiptCaption(queryText);
  if (!isLikelyReceipt && (imageInput?.dataUri || imageInput?.url)) {
    try {
      const vec = imageInput.dataUri
        ? await embedImageBase64(imageInput.dataUri)
        : await embedImageUrl(imageInput.url!);
      const { data: imgMatches } = await supabase.rpc('match_products_by_image_embedding', {
        query_embedding: toPgVector(vec),
        match_threshold: VISUAL_MATCH_THRESHOLD,
        match_count: 6,
      });
      const typedMatches = (imgMatches as ImageSearchMatch[]) || [];
      const matchedIds = Array.from(
        new Set(typedMatches.flatMap((m) => [m.product_id, m.root_id]))
      ).filter(Boolean);

      for (const m of typedMatches) {
        const sim = Number(m.similarity || 0);
        const refImg = isIndexableImageUrl(m.matched_image_url) ? m.matched_image_url : null;
        const pid = String(m.product_id || '');
        const rid = String(m.root_id || '');
        if (pid) {
          const prev = sourceById.get(pid);
          if (!prev || (prev.similarity ?? 0) < sim) {
            sourceById.set(pid, { source: 'image', similarity: sim, matchedImageUrl: refImg });
          }
        }
        if (rid && rid !== pid) {
          const prevRoot = sourceById.get(rid);
          const rootSim = sim * 0.95;
          if (!prevRoot || (prevRoot.similarity ?? 0) < rootSim) {
            sourceById.set(rid, { source: 'image', similarity: rootSim, matchedImageUrl: refImg });
          }
        }
      }
      if (matchedIds.length > 0) {
        const { data: imgProds } = await supabase
          .from('products')
          .select(SAFE_PRODUCT_COLUMNS)
          .or(`id.in.(${matchedIds.join(',')}),parent_id.in.(${matchedIds.join(',')})`)
          .not('name', 'ilike', '[DELETED]%')
          .not('name', 'ilike', '[ARCHIVED]%')
          .limit(30);
        for (const p of (imgProds || []) as RawSafeProduct[]) {
          rawById.set(p.id, p);
          if (!sourceById.has(p.id)) {
            const parentSrc = p.parent_id ? sourceById.get(p.parent_id) : undefined;
            sourceById.set(
              p.id,
              parentSrc?.source === 'image'
                ? parentSrc
                : { source: 'image', similarity: VISUAL_MATCH_THRESHOLD }
            );
          }
        }
      }
    } catch (err) {
      console.warn('[ChatbotRetrieval] Visual search skipped:', err);
    }
  }

  // 2. Learned product aliases
  const lowerQuery = queryText.toLowerCase();
  const { data: aliases } = await supabase
    .from('messenger_product_aliases')
    .select('phrase_normalized, product_id') // column is phrase_normalized; 'phrase' never matched (fixed 2026-12-01)
    .order('hit_count', { ascending: false })
    .limit(120);
  const aliasProductIds = (aliases || [])
    .filter((a) => a.phrase_normalized && lowerQuery.includes(String(a.phrase_normalized).toLowerCase()))
    .map((a) => String(a.product_id))
    .slice(0, 8);

  if (aliasProductIds.length > 0) {
    const { data: aliasProds } = await supabase
      .from('products')
      .select(SAFE_PRODUCT_COLUMNS)
      .in('id', aliasProductIds)
      .not('name', 'ilike', '[DELETED]%')
      .not('name', 'ilike', '[ARCHIVED]%');
    for (const p of (aliasProds || []) as RawSafeProduct[]) {
      rawById.set(p.id, p);
      if (!sourceById.has(p.id)) sourceById.set(p.id, { source: 'alias' });
    }
  }

  // 3. Keyword search: each keyword on product names on its own (so one common
  //    word can't crowd out the rest), plus one category/description pass; then rank.
  const keywords = extractSearchKeywords(queryText, maxKeywords);
  const activeOnly = <T extends { not: (c: string, o: string, v: string) => T }>(q: T) =>
    q.not('name', 'ilike', '[DELETED]%').not('name', 'ilike', '[ARCHIVED]%');
  if (keywords.length > 0) {
    const nameQueries = keywords.flatMap((k) =>
      k.namePatterns.map((pat) =>
        activeOnly(supabase.from('products').select(SAFE_PRODUCT_COLUMNS).ilike('name', pat)).limit(40)
      )
    );
    const plainWords = keywords.filter((k) => !k.isUnit).map((k) => k.label);
    const descQuery = plainWords.length
      ? activeOnly(
          supabase
            .from('products')
            .select(SAFE_PRODUCT_COLUMNS)
            .or(plainWords.flatMap((w) => [`category.ilike.%${w}%`, `description.ilike.%${w}%`]).join(','))
        ).limit(25)
      : null;
    const results = await Promise.all([...nameQueries, ...(descQuery ? [descQuery] : [])]);
    for (const res of results) {
      for (const p of (res.data || []) as RawSafeProduct[]) {
        rawById.set(p.id, p);
        if (!sourceById.has(p.id)) sourceById.set(p.id, { source: 'text' });
      }
    }
  }

  const scoreOf = (r: RawSafeProduct) => {
    const src = sourceById.get(r.id);
    const boost = src?.source === 'image' ? 10 + (src.similarity || 0) * 10 : src?.source === 'alias' ? 8 : 0;
    return boost + scoreProductText(r, keywords);
  };
  const ranked = Array.from(rawById.values())
    .map((r) => ({ r, score: scoreOf(r) }))
    .filter((x) => x.score >= 1)
    .sort((a, b) => b.score - a.score);

  // Customers ask for the main product ("rice barrel"); offer its variants.
  const topParents = ranked.filter((x) => !x.r.parent_id).slice(0, 6).map((x) => x.r.id);
  if (topParents.length > 0) {
    const { data: childProds } = await activeOnly(
      supabase.from('products').select(SAFE_PRODUCT_COLUMNS).in('parent_id', topParents)
    ).limit(40);
    for (const p of (childProds || []) as RawSafeProduct[]) {
      if (rawById.has(p.id)) continue;
      rawById.set(p.id, p);
      // A variant of an alias/photo match keeps that boost (aliases point at the main product).
      const parentSrc = p.parent_id ? sourceById.get(p.parent_id) : undefined;
      sourceById.set(p.id, parentSrc && parentSrc.source !== 'text' ? parentSrc : { source: 'text' });
      ranked.push({ r: p, score: Math.max(1, scoreOf(p)) });
    }
    ranked.sort((a, b) => b.score - a.score);
  }

  // Variants only: drop a main product when its variants are in the list.
  const parentIdsWithChildren = new Set(ranked.map((x) => x.r.parent_id).filter((id): id is string => Boolean(id)));
  const leafRows = ranked
    .filter((x) => !parentIdsWithChildren.has(x.r.id))
    .slice(0, 15)
    .map((x) => x.r);
  if (leafRows.length === 0) return [];

  // Fetch parent images for variants that have no own photo and whose parent isn't in rawById.
  const missingParentIds = Array.from(
    new Set(
      leafRows
        .filter((r) => resolveProductImages(r.images).length === 0 && r.parent_id && !rawById.has(r.parent_id))
        .map((r) => r.parent_id!)
    )
  );
  const parentImagesById = new Map<string, string[] | null>();
  if (missingParentIds.length > 0) {
    const { data: parentImgRows } = await supabase
      .from('products')
      .select('id, images')
      .in('id', missingParentIds);
    for (const pr of (parentImgRows || []) as Array<{ id: string; images?: string[] | null }>) {
      parentImagesById.set(pr.id, pr.images ?? null);
    }
  }

  // 4. Enrich with Out at Supplier flags
  const activeFlags = await listActiveFlags(supabase, leafRows.map((r) => r.id));
  const flagByProd = new Map(activeFlags.map((f) => [f.productId, f]));

  return leafRows.map((r) => {
    const flag = flagByProd.get(r.id);
    const sellingPrice = Number(r.selling_price || 0);
    const isOnSale = Boolean(r.is_on_sale && r.sale_price && Number(r.sale_price) > 0);
    const effectivePrice =
      flag?.status === 'price_up' && flag.newPrice ? flag.newPrice : isOnSale ? Number(r.sale_price) : sellingPrice;
    const shelfStock = shelfNumberOf({ shelf_stock: r.shelf_stock, stock_level: r.stock_level }, 0);
    const freeToSell = Math.max(0, Number(r.stock_level || 0));

    let availabilityStatus: ProductAvailabilityStatus = shelfStock > 0 ? 'available_on_hand' : 'available_preorder';
    if (flag) {
      if (flag.status === 'stop_selling' && freeToSell <= 0) availabilityStatus = 'unavailable_discontinued';
      else if (flag.status === 'waiting_restock' && shelfStock <= 0) availabilityStatus = 'waiting_restock';
      else if (flag.status === 'other_variant' && shelfStock <= 0) availabilityStatus = 'only_other_variant';
      else if (flag.status === 'price_up') availabilityStatus = 'price_updated';
    }

    const src = sourceById.get(r.id) || { source: 'text' as const };
    const parentImgs = r.parent_id
      ? parentImagesById.get(r.parent_id) ?? rawById.get(r.parent_id)?.images
      : null;
    const fallbackImg = resolveProductImages(r.images, parentImgs)[0] ?? null;

    return {
      productId: r.id,
      parentId: r.parent_id,
      name: r.name,
      variantName: r.variant_name,
      category: r.category,
      sellingPrice,
      effectivePrice,
      isOnSale,
      installmentPrice: r.installment_price != null ? Number(r.installment_price) : null,
      shelfStock,
      availabilityStatus,
      supplierFlagStatus: flag?.status ?? null,
      supplierFlagNote: flag?.note ?? null,
      altProductNames: flag?.altProductNames ?? [],
      newPrice: flag?.newPrice ?? null,
      checkAgainOn: flag?.checkAgainOn ?? null,
      descriptionSnippet: specsAndDescription(r.specs, r.description),
      matchSource: src.source,
      similarity: src.similarity,
      imageUrl: src.matchedImageUrl || fallbackImg,
    };
  });
}

export async function retrieveChatbotContext(
  supabase: SupabaseClient,
  input: {
    psid: string;
    customerId?: string | null;
    searchText: string;
    attachmentUrl?: string | null;
    imageDataUri?: string | null;
    /** Replay test only: hide this customer's own chats from the past-answers library. */
    hideOwnPastAnswers?: boolean;
    /**
     * The last few chat lines before the customer's message. Used for the product search only
     * when the customer's own words find nothing ("Hm po", "Anong size ang pinakamalaki?"):
     * the product is usually named earlier, by Meta's AI, an ad card or sales.
     */
    contextText?: string;
    /** Skip FAQ & past-answer vector searches when the caller does not use them (saves 2 embedding calls). */
    skipKnowledgeSearch?: boolean;
  }
): Promise<RetrievedChatbotContext> {
  try {
    const imageInput = { url: input.attachmentUrl, dataUri: input.imageDataUri };
    const adPromise = (async () => {
      if (!input.hideOwnPastAnswers) {
        await syncPancakeAdReferralForPsid(supabase, input.psid).catch(() => null);
      }
      return getRecentAdReferral(supabase, input.psid);
    })();
    const commentPromise = getRecentPostCommentContext(supabase, input.psid);
    // Customer's own words first; if they name nothing, the ad they clicked (title + photo),
    // then the last chat lines.
    const productSearch = (async () => {
      const own = await searchProductsForInquiry(supabase, input.searchText, imageInput);
      // Fresh visual photo match wins over older chat context; never re-run image embedding below.
      const hasVisualMatch = own.some(
        (p) => p.matchSource === 'image' && (p.similarity ?? 0) >= VISUAL_MATCH_THRESHOLD
      );
      if (hasVisualMatch) return own;
      // "Magkano bawat set / tong 38cm / yung malaki": the product is the one the chat was about.
      const vague = !namesAProduct(input.searchText);
      if (own.length && !vague) return own;
      const merge = (first: MatchedProductContext[]) => {
        const seen = new Set(first.map((p) => p.productId));
        return [...first, ...own.filter((p) => !seen.has(p.productId))].slice(0, 15);
      };
      if (input.contextText?.trim()) {
        // Newest chat lines first, sizes only from the customer, so the product words fit the search.
        const newestFirst = input.contextText.slice(-900).split('\n').reverse().join('\n');
        const viaChat = await searchProductsForInquiry(supabase, `${sizesIn(input.searchText)}\n${stripSizes(newestFirst)}`, undefined, 10);
        if (viaChat.length) return merge(viaChat);
      }
      const ad = await adPromise;
      if (ad) {
        const ownImage = Boolean(input.attachmentUrl || input.imageDataUri);
        const adQuery = [
          input.searchText,
          ad.campaignName ?? '',
          ad.adTitle ?? '',
          ad.postCaption ? ad.postCaption.slice(0, 400) : '',
        ]
          .filter(Boolean)
          .join('\n');
        const viaAd = await searchProductsForInquiry(
          supabase,
          adQuery,
          ownImage ? imageInput : { url: ad.photoUrl }
        );
        if (viaAd.length) return merge(viaAd);
      }
      const postComment = await commentPromise;
      if (postComment && (postComment.postCaption || postComment.postImageUrl)) {
        const ownImage = Boolean(input.attachmentUrl || input.imageDataUri);
        const viaComment = await searchProductsForInquiry(
          supabase,
          `${input.searchText}\n${postComment.postCaption ? postComment.postCaption.slice(0, 400) : ''}`,
          ownImage ? imageInput : { url: postComment.postImageUrl }
        );
        if (viaComment.length) return merge(viaComment);
      }
      return own;
    })();
    const [customer, matchedProducts, matchedFaqs, pastAnswers, adReferral, recentPostComment] = await Promise.all([
      loadCustomerContext(supabase, input.psid, input.customerId),
      productSearch,
      input.skipKnowledgeSearch ? Promise.resolve([] as MatchedFaqItem[]) : searchVerifiedFaqs(supabase, input.searchText, 4),
      input.skipKnowledgeSearch
        ? Promise.resolve([] as PastAnswerExample[])
        : searchPastAnswers(supabase, input.searchText, {
            excludePsid: input.hideOwnPastAnswers ? input.psid : null,
          }),
      adPromise,
      commentPromise,
    ]);

    const cats = Array.from(
      new Set(matchedProducts.map((p) => p.category).filter((c): c is string => Boolean(c && c !== 'Uncategorized')))
    );

    return { customer, matchedProducts, matchedFaqs, pastAnswers, adReferral, recentPostComment, allMatchedCategories: cats };
  } catch (err) {
    if (err instanceof ChatbotError) throw err;
    throw err;
  }
}
