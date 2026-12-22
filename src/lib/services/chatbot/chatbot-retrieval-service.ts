import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  MatchedFaqItem,
  MatchedProductContext,
  PastAnswerExample,
} from '@/types';
import { ChatbotError, embedKnowledgeText, searchVerifiedFaqs, sliceNormalizedEmbedding } from './chatbot-knowledge-service';
import { syncPancakeAdReferralForPsid } from '@/lib/services/pancake/pancake-ad-context-service';
import {
  buildAdSearchQuery,
  buildAdTextOnlyQuery,
  getRecentAdReferral,
  getRecentPostCommentContext,
  type AdReferralContext,
  type RecentPostCommentContext,
} from './chatbot-ad-referral-service';
import { loadCustomerContext, type RetrievedCustomerProfile } from './chatbot-customer-context';
import { PAST_ANSWER_DIM, searchPastAnswers } from './chatbot-past-answers-service';
import {
  extractSearchKeywords,
  namesAProduct,
  sizesIn,
  stripSizes,
} from './chatbot-product-ranking';
import { loadProductAliases, searchProductsForInquiry, VISUAL_MATCH_THRESHOLD } from './chatbot-product-search';

export { searchProductsForInquiry } from './chatbot-product-search';
export type { CustomerOrderContextItem, RetrievedCustomerProfile } from './chatbot-customer-context';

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

const FRESH_AD_MS = 24 * 3_600_000;

function isFreshAdReferral(ad: AdReferralContext): boolean {
  const ms = Date.parse(ad.clickedAt);
  return Number.isFinite(ms) && Date.now() - ms <= FRESH_AD_MS;
}

function prioritizeRequestedSizes(products: MatchedProductContext[], searchText: string): MatchedProductContext[] {
  const sizeQuery = sizesIn(searchText);
  if (!sizeQuery || products.length <= 1) return products;
  const unitKeywords = extractSearchKeywords(sizeQuery, 4).filter((k) => k.isUnit);
  if (unitKeywords.length === 0) return products;
  const matching: MatchedProductContext[] = [];
  const rest: MatchedProductContext[] = [];
  for (const p of products) {
    const label = `${p.name} ${p.variantName || ''}`;
    if (unitKeywords.some((k) => k.test.test(label))) matching.push(p);
    else rest.push(p);
  }
  return matching.length > 0 ? [...matching, ...rest] : products;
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
    /** Timestamp of the newest product-naming line in `contextText`, so a newer ad click can win. */
    contextLatestAt?: string | null;
    /** Skip FAQ & past-answer vector searches when the caller does not use them (saves 2 embedding calls). */
    skipKnowledgeSearch?: boolean;
  }
): Promise<RetrievedChatbotContext> {
  try {
    const imageInput = { url: input.attachmentUrl, dataUri: input.imageDataUri };
    const aliasesPromise = loadProductAliases(supabase).catch(() => []);
    const adPromise = (async () => {
      if (!input.hideOwnPastAnswers) {
        await syncPancakeAdReferralForPsid(supabase, input.psid).catch(() => null);
      }
      return getRecentAdReferral(supabase, input.psid);
    })();
    const commentPromise = getRecentPostCommentContext(supabase, input.psid);
    // Customer's own words first; if they name nothing (or hit an unfamiliar word on an ad),
    // include the ad they clicked (title + photo) and/or product-naming chat context.
    const productSearch = (async () => {
      const aliases = await aliasesPromise;
      const own = await searchProductsForInquiry(supabase, input.searchText, imageInput, 6, { aliases });
      // Fresh visual photo match wins over older chat context; never re-run image embedding below.
      const hasVisualMatch = own.some(
        (p) => p.matchSource === 'image' && (p.similarity ?? 0) >= VISUAL_MATCH_THRESHOLD
      );
      if (hasVisualMatch) return own;
      const mergeLists = (...lists: MatchedProductContext[][]): MatchedProductContext[] => {
        const seen = new Set<string>();
        const out: MatchedProductContext[] = [];
        for (const list of lists) {
          for (const p of list) {
            if (seen.has(p.productId)) continue;
            seen.add(p.productId);
            out.push(p);
            if (out.length >= 15) return out;
          }
        }
        return out;
      };
      const ownImage = Boolean(input.attachmentUrl || input.imageDataUri);
      const searchByAd = async (
        withAdImage: boolean
      ): Promise<{ products: MatchedProductContext[]; fresh: boolean }> => {
        const ad = await adPromise;
        if (!ad) return { products: [], fresh: false };
        const fresh = isFreshAdReferral(ad);
        const adOnlyText = buildAdTextOnlyQuery(ad);
        if (adOnlyText && namesAProduct(adOnlyText)) {
          const adQuery = buildAdSearchQuery(input.searchText, ad);
          const byText = adQuery
            ? await searchProductsForInquiry(supabase, adQuery, undefined, 10, { aliases })
            : [];
          if (byText.length > 0) return { products: byText, fresh };
        }
        if (withAdImage && !ownImage && ad.photoUrl) {
          const byImage = await searchProductsForInquiry(supabase, '', { url: ad.photoUrl }, 10, { aliases });
          return { products: prioritizeRequestedSizes(byImage, input.searchText), fresh };
        }
        return { products: [], fresh };
      };
      // "Magkano bawat set / tong 38cm / yung malaki": the product is the one the chat/ad was about.
      const vague = !namesAProduct(input.searchText);
      if (own.length && !vague) {
        const { products: viaAd, fresh } = await searchByAd(false);
        if (!viaAd.length) return own;
        return fresh ? mergeLists(own.slice(0, 10), viaAd.slice(0, 5), own) : mergeLists(own, viaAd);
      }
      const ctxText = input.contextText?.trim() || '';
      const searchByChat = async (): Promise<MatchedProductContext[]> => {
        if (!ctxText) return [];
        // Newest chat lines first, sizes only from the customer, so the product words fit the search.
        const newestFirst = ctxText.slice(-900).split('\n').reverse().join('\n');
        return searchProductsForInquiry(
          supabase,
          `${sizesIn(input.searchText)}\n${stripSizes(newestFirst)}`,
          undefined,
          10,
          { aliases }
        );
      };
      const ctxNamesProduct = Boolean(ctxText && namesAProduct(ctxText));
      const ad = await adPromise;
      const adMs = ad ? Date.parse(ad.clickedAt) : NaN;
      const ctxMs = input.contextLatestAt ? Date.parse(input.contextLatestAt) : NaN;
      const adNewerThanContext =
        Boolean(ad) && Number.isFinite(adMs) && Number.isFinite(ctxMs) && adMs > ctxMs;

      if (adNewerThanContext) {
        const { products: viaAd } = await searchByAd(true);
        if (viaAd.length) {
          if (ctxNamesProduct) {
            const viaChat = await searchByChat();
            if (viaChat.length) return mergeLists(viaAd.slice(0, 10), viaChat.slice(0, 5), viaAd, own);
          }
          return mergeLists(viaAd, own);
        }
      }

      if (ctxNamesProduct) {
        const viaChat = await searchByChat();
        if (viaChat.length) {
          const { products: viaAd } = await searchByAd(false);
          return mergeLists(viaChat.slice(0, 10), viaAd.slice(0, 5), viaChat, own);
        }
      }
      const { products: viaAd } = await searchByAd(true);
      if (viaAd.length) return mergeLists(viaAd, own);
      if (ctxText && !ctxNamesProduct) {
        const viaChat = await searchByChat();
        if (viaChat.length) return mergeLists(viaChat, own);
      }
      const postComment = await commentPromise;
      if (postComment && (postComment.postCaption || postComment.postImageUrl)) {
        const commentAdObj = {
          campaignName: null,
          adTitle: null,
          postCaption: postComment.postCaption,
        };
        const commentOnlyText = buildAdTextOnlyQuery(commentAdObj);
        let viaComment: MatchedProductContext[] = [];
        if (commentOnlyText && namesAProduct(commentOnlyText)) {
          const commentQuery = buildAdSearchQuery(input.searchText, commentAdObj);
          viaComment = commentQuery
            ? await searchProductsForInquiry(supabase, commentQuery, undefined, 10, { aliases })
            : [];
        }
        if (!viaComment.length && !ownImage && postComment.postImageUrl) {
          const byCommentImg = await searchProductsForInquiry(
            supabase,
            '',
            { url: postComment.postImageUrl },
            10,
            { aliases }
          );
          viaComment = prioritizeRequestedSizes(byCommentImg, input.searchText);
        }
        if (viaComment.length) return mergeLists(viaComment, own);
      }
      return own;
    })();
    const knowledgePromise: Promise<[MatchedFaqItem[], PastAnswerExample[]]> = input.skipKnowledgeSearch
      ? Promise.resolve([[], []])
      : (async () => {
          const sharedEmbedding = await embedKnowledgeText(input.searchText, 'RETRIEVAL_QUERY').catch((err) => {
            if (err instanceof ChatbotError && err.status === 402) throw err;
            return null;
          });
          const pastVec = sliceNormalizedEmbedding(sharedEmbedding, PAST_ANSWER_DIM);
          return Promise.all([
            searchVerifiedFaqs(supabase, input.searchText, 4, { precomputedEmbedding: sharedEmbedding }),
            searchPastAnswers(supabase, input.searchText, {
              excludePsid: input.hideOwnPastAnswers ? input.psid : null,
              precomputedEmbedding: pastVec,
            }),
          ]);
        })();
    const [customer, matchedProducts, [matchedFaqs, pastAnswers], adReferral, recentPostComment] = await Promise.all([
      loadCustomerContext(supabase, input.psid, input.customerId),
      productSearch,
      knowledgePromise,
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
