import type { CopilotHandoffIntent, MatchedProductContext } from '@/types';
import { isIndexableImageUrl } from '@/lib/services/product-image-embedding-service';
import { isHappyOrderReceivedCaption } from './chatbot-closing-classifier';
import { extractSearchKeywords, isPaymentReceiptCaption, namesAProduct } from './chatbot-product-ranking';

export const VISUAL_MATCH_MIN_SIMILARITY = 0.72;

export const UNVERIFIED_PHOTO_REPLY =
  'Hello po! Salamat po sa pag-send ng photo. Para sigurado po kami sa tamang presyo at size, pwede po bang pa-confirm ang pangalan o sukat ng item? Iche-check na rin po ito ng aming sales team para masagot kayo agad! 😊';

export interface CandidateReferencePhoto {
  productId: string;
  name: string;
  effectivePrice: number;
  matchSource: MatchedProductContext['matchSource'];
  similarity?: number;
  imageUrl: string;
}

/**
 * Picks up to `maxPhotos` distinct-family catalog reference photos so Gemini Vision can
 * compare the customer's attached photo side-by-side before quoting a price.
 */
export function selectCandidateReferencePhotos(
  matchedProducts: MatchedProductContext[],
  maxPhotos = 3
): CandidateReferencePhoto[] {
  const indexed = matchedProducts
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => isIndexableImageUrl(p.imageUrl));

  indexed.sort((a, b) => {
    const aImg = a.p.matchSource === 'image' ? 1 : 0;
    const bImg = b.p.matchSource === 'image' ? 1 : 0;
    if (aImg !== bImg) return bImg - aImg;
    if (aImg && bImg) {
      const simDiff = (b.p.similarity ?? 0) - (a.p.similarity ?? 0);
      if (Math.abs(simDiff) > 1e-6) return simDiff;
    }
    return a.idx - b.idx;
  });

  const seenFamilies = new Set<string>();
  const out: CandidateReferencePhoto[] = [];
  for (const { p } of indexed) {
    const familyKey = p.parentId || p.productId;
    if (seenFamilies.has(familyKey)) continue;
    seenFamilies.add(familyKey);
    out.push({
      productId: p.productId,
      name: p.name,
      effectivePrice: p.effectivePrice,
      matchSource: p.matchSource,
      similarity: p.similarity,
      imageUrl: String(p.imageUrl).trim(),
    });
    if (out.length >= maxPhotos) break;
  }
  return out;
}

/** Downloads an image URL as base64 within `timeoutMs` and a 3.5 MB ceiling, or returns null. */
export async function loadInlineImageFromUrl(
  url: string,
  timeoutMs = 4500
): Promise<{ mimeType: string; data: string } | null> {
  if (!url) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 3_500_000) return null;
    const rawMime = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!rawMime.startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 3_500_000) return null;
    return { mimeType: rawMime === 'image/jpg' ? 'image/jpeg' : rawMime, data: buf.toString('base64') };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export interface PhotoGuardInput {
  hasImage: boolean;
  customerImageLoaded: boolean;
  latestCustomerText: string;
  matchedProducts: MatchedProductContext[];
  photoMatchVerified: boolean | null;
  copilotHandoffIntent: CopilotHandoffIntent;
  shouldEscalate: boolean;
  escalationReason: string | null;
  confidence: number;
  draftReply: string;
}

export interface PhotoGuardResult {
  shouldEscalate: boolean;
  escalationReason: string | null;
  confidence: number;
  draftReply: string;
  guarded: boolean;
  /** True only when `draftReply` was replaced by `buildSafeUnverifiedPhotoReply`. */
  draftReplaced: boolean;
}

const PRICE_QUOTE_RE = /₱\s*\d|(?:\bphp|\bp)\s*\d{3,}/i;

const GENERAL_POLICY_SENTENCE_RE =
  /\b(cod|cash on delivery|shipping|ship|deliver(?:y|ed)?|courier|j&t|spx|bus|nationwide|sf|shipping fee|lay-?away|hulugan|installment|down\s*payment|no interest|zero interest|gcash|maya|bpi|bdo|bank transfer|warranty|replacement|return|location|located|address|branch|warehouse|pick-?up|walk-?in|manila|quezon|luzon|visayas|mindanao|cebu|davao|cavite|laguna|bulacan|pampanga)\b/i;

const ITEM_STOCK_CLAIM_RE = /\b(on\s+hand|in\s+stock|pre-?order|out\s+of\s+stock)\b/i;

/**
 * Preserves safe general store-policy answers (COD, shipping, location, lay-away/installment terms,
 * warranty) from `draftReply` when replacing an unverified product/price guess.
 */
export function buildSafeUnverifiedPhotoReply(
  draftReply: string,
  matchedProducts: MatchedProductContext[]
): string {
  const productTermRes = matchedProducts.flatMap((p) =>
    extractSearchKeywords(`${p.name} ${p.variantName || ''}`, 8)
      .filter((k) => k.isUnit || k.weight >= 3)
      .map((k) => k.test)
  );

  const kept: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of (draftReply || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const isBullet = /^[•*-]\s/.test(line);
    for (const rawSentence of line.split(/(?<=[.!?])\s+/)) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;
      if (PRICE_QUOTE_RE.test(sentence)) continue;
      if (ITEM_STOCK_CLAIM_RE.test(sentence)) continue;
      if (!GENERAL_POLICY_SENTENCE_RE.test(sentence)) continue;
      if (productTermRes.some((re) => re.test(sentence))) continue;
      if (isBullet && productTermRes.some((re) => re.test(line))) continue;
      if (!seen.has(sentence)) {
        seen.add(sentence);
        kept.push(sentence);
      }
    }
  }

  const preserved = kept.join(' ').trim();
  return preserved.length >= 20 ? `${UNVERIFIED_PHOTO_REPLY}\n\n${preserved}` : UNVERIFIED_PHOTO_REPLY;
}

/**
 * Hard server-side guard: prevents the chatbot from guessing a price on an unverified
 * or unreadable customer product photo when the customer did not name the product.
 */
export function applyUnverifiedPhotoGuard(input: PhotoGuardInput): PhotoGuardResult {
  if (
    !input.hasImage ||
    isPaymentReceiptCaption(input.latestCustomerText) ||
    input.copilotHandoffIntent === 'payment_proof'
  ) {
    return {
      shouldEscalate: input.shouldEscalate,
      escalationReason: input.escalationReason,
      confidence: input.confidence,
      draftReply: input.draftReply,
      guarded: false,
      draftReplaced: false,
    };
  }

  if (
    !input.shouldEscalate &&
    !PRICE_QUOTE_RE.test(input.draftReply) &&
    isHappyOrderReceivedCaption(input.latestCustomerText)
  ) {
    return {
      shouldEscalate: input.shouldEscalate,
      escalationReason: input.escalationReason,
      confidence: input.confidence,
      draftReply: input.draftReply,
      guarded: false,
      draftReplaced: false,
    };
  }

  const customerNamedProduct = namesAProduct(input.latestCustomerText);
  const hasVisualMatch = input.matchedProducts.some(
    (p) => p.matchSource === 'image' && (p.similarity ?? 0) >= VISUAL_MATCH_MIN_SIMILARITY
  );
  const quotesPrice = PRICE_QUOTE_RE.test(input.draftReply);

  if (input.photoMatchVerified === false) {
    const replaceDraft = quotesPrice && !customerNamedProduct;
    return {
      shouldEscalate: true,
      escalationReason:
        input.escalationReason || 'Unverified product photo — needs human confirmation of exact item and price.',
      confidence: Math.min(input.confidence, 0.6),
      draftReply: replaceDraft
        ? buildSafeUnverifiedPhotoReply(input.draftReply, input.matchedProducts)
        : input.draftReply,
      guarded: true,
      draftReplaced: replaceDraft,
    };
  }

  if (!input.customerImageLoaded && !customerNamedProduct && !hasVisualMatch) {
    const replaceDraft = quotesPrice;
    return {
      shouldEscalate: true,
      escalationReason:
        input.escalationReason || 'Customer photo could not be loaded for visual verification.',
      confidence: Math.min(input.confidence, 0.55),
      draftReply: replaceDraft
        ? buildSafeUnverifiedPhotoReply(input.draftReply, input.matchedProducts)
        : input.draftReply,
      guarded: true,
      draftReplaced: replaceDraft,
    };
  }

  if (!hasVisualMatch && !customerNamedProduct && input.photoMatchVerified !== true && quotesPrice) {
    return {
      shouldEscalate: true,
      escalationReason:
        input.escalationReason || 'No verified visual match for customer photo — prevented unverified price quote.',
      confidence: Math.min(input.confidence, 0.6),
      draftReply: buildSafeUnverifiedPhotoReply(input.draftReply, input.matchedProducts),
      guarded: true,
      draftReplaced: true,
    };
  }

  return {
    shouldEscalate: input.shouldEscalate,
    escalationReason: input.escalationReason,
    confidence: input.confidence,
    draftReply: input.draftReply,
    guarded: false,
    draftReplaced: false,
  };
}
