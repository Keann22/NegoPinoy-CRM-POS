import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatFollowupReason, FollowupRecommendationAngle } from '@/types/chat-followups.types';
import type { MatchedProductContext } from '@/types';
import { cleanProductImages, resolveProductImages } from '@/lib/product-images';
import { shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import { getActiveFlagRows } from '@/lib/services/supplier-stock/supplier-flag-service';
import { retrieveChatbotContext, type RetrievedChatbotContext } from './chatbot-retrieval-service';

/**
 * Picks 1 tailored, IN-STOCK (`shelfNumberOf() > 0`) product recommendation for Stage 2
 * follow-ups. Never picks Out-at-Supplier items, never invents prices, and never includes
 * product links/URLs (disabled until reviewed by owner).
 */

export interface CandidateCatalogProduct {
  id: string;
  parentId: string | null;
  name: string;
  variantName: string | null;
  category: string | null;
  sellingPrice: number;
  salePrice: number | null;
  isOnSale: boolean;
  installmentPrice: number | null;
  shelfStock: number | null;
  stockLevel: number | null;
  images: string[] | null;
}

export interface TailoredFollowupProduct {
  productId: string;
  name: string;
  price: number;
  installmentPrice: number | null;
  category: string | null;
  imageUrl: string | null;
  angle: FollowupRecommendationAngle;
  pitchHint: string;
}

const COMPLEMENTARY_TERMS: Array<{ match: RegExp; searchTerms: string[]; hint: string }> = [
  {
    match: /(wok|wokpan|kawali|kawa|kaldero|casserole|cookware|steamer|pot|pan)/i,
    searchTerms: ['oil drainer', 'sandok', 'syanse', 'mixing bowl', 'heat resistant'],
    hint: 'Natural add-on for their cookware inquiry ("sakto pong isabay para isang shipping fee na lang").',
  },
  {
    match: /(rice barrel|rice dispenser|lagayan ng bigas|food warmer|rack|organizer)/i,
    searchTerms: ['food warmer', 'measuring cup', 'mixing bowl', 'rack', 'strainer'],
    hint: 'Practical kitchen pairing that ships together for one shipping fee.',
  },
  {
    match: /(pressure cooker|blender|mixer|oven|air fryer|juicer)/i,
    searchTerms: ['mixing bowl', 'measuring cup', 'strainer', 'tong'],
    hint: 'Affordable prep companion to pair with their appliance inquiry.',
  },
];

function effectivePriceOf(p: CandidateCatalogProduct): number {
  if (p.isOnSale && p.salePrice != null && p.salePrice > 0) return Number(p.salePrice);
  return Number(p.sellingPrice || 0);
}

function displayNameOf(p: CandidateCatalogProduct): string {
  const v = (p.variantName || '').trim();
  return v && !p.name.includes(v) ? `${p.name} - ${v}` : p.name;
}

const INACTIVE_PRODUCT_RE = /^\[(DELETED|ARCHIVED)\]/i;

const GENERIC_FAMILY_STOP_WORDS = new Set([
  'stainless', 'steel', 'premium', 'heavy', 'duty', 'set', 'sets', 'pcs', 'piece', 'pieces',
  'with', 'and', 'for', 'the', 'new', 'big', 'small', 'medium', 'large', 'extra', 'size',
  'color', 'silver', 'gold', 'black', 'white', 'red', 'blue', 'green', 'pink', 'classic',
  'original', 'quality', 'kitchen', 'home', 'cute', 'mini', 'mega', 'super', 'pro', 'plus',
  'non', 'stick', 'handle', 'lid', 'takip', 'cover', 'tray', 'inch', 'inches', 'liter',
  'liters', 'layer', 'layers',
  // Store / brand names so same-brand unrelated categories never pass sharesProductFamily
  'astron', 'eureka', 'vichelena', 'kaisa', 'standard', 'kyowa', 'hanabishi', 'american',
  'heritage', 'dowell', 'fujidenzo', 'imari', 'imarflex', 'camel', 'union', 'asahi',
  'condura', 'cosova', 'cyp',
]);

function normalizeFamilyToken(token: string): string {
  if (token === 'wok' || token === 'wokpan' || token === 'kawali' || token === 'kawa') return 'wok';
  if (token === 'kaldero' || token === 'casserole') return 'casserole';
  return token;
}

export function sharesProductFamily(nameA: string, nameB: string): boolean {
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z\s]/g, ' ')
        .split(/\s+/)
        .map((t) => normalizeFamilyToken(t))
        .filter((t) => t.length >= 3 && !GENERIC_FAMILY_STOP_WORDS.has(t))
    );
  const a = tokenize(nameA);
  if (a.size === 0) return false;
  const b = tokenize(nameB);
  for (const t of a) {
    if (b.has(t)) return true;
  }
  return false;
}

/** Pure selector: filters shelf_stock > 0, active flags, recent purchases, and scores best pick. */
export function selectTailoredFollowupProduct(params: {
  reason: ChatFollowupReason;
  primaryMatches: MatchedProductContext[];
  candidates: CandidateCatalogProduct[];
  flaggedProductIds: ReadonlySet<string>;
  recentlyBoughtProductIds: ReadonlySet<string>;
  parentIdsWithChildren?: ReadonlySet<string>;
  sukiRecommendedNames?: string[];
  hasContextSignal?: boolean;
}): TailoredFollowupProduct | null {
  const primary = params.primaryMatches[0] ?? null;
  const primaryPrice = primary?.effectivePrice ?? 0;

  const eligible = params.candidates.filter((c) => {
    const cleanName = c.name?.trim();
    if (!cleanName || INACTIVE_PRODUCT_RE.test(cleanName)) return false;
    if (params.parentIdsWithChildren?.has(c.id)) return false;
    const price = effectivePriceOf(c);
    if (!Number.isFinite(price) || price <= 0) return false;
    if (shelfNumberOf({ shelf_stock: c.shelfStock, stock_level: c.stockLevel }, 0) <= 0) return false;
    if (params.flaggedProductIds.has(c.id)) return false;
    if (c.parentId && params.flaggedProductIds.has(c.parentId)) return false;
    if (params.recentlyBoughtProductIds.has(c.id)) return false;
    return true;
  });

  if (eligible.length === 0) return null;

  const withImageScore = (c: CandidateCatalogProduct) => (cleanProductImages(c.images).length > 0 ? 10 : 0);
  const toResult = (
    c: CandidateCatalogProduct,
    angle: FollowupRecommendationAngle,
    pitchHint: string
  ): TailoredFollowupProduct => ({
    productId: c.id,
    name: displayNameOf(c),
    price: effectivePriceOf(c),
    installmentPrice: c.installmentPrice && c.installmentPrice > 0 ? Number(c.installmentPrice) : null,
    category: c.category,
    imageUrl: cleanProductImages(c.images)[0] ?? null,
    angle,
    pitchHint,
  });

  // 1. Budget hesitation or high-ticket primary (> ₱1,500): cheaper in-stock alternative in same product family
  if ((params.reason === 'budget' || primaryPrice > 1500) && primaryPrice > 0) {
    const cheaper = eligible
      .filter((c) => c.id !== primary?.productId && effectivePriceOf(c) < primaryPrice * 0.85)
      .filter((c) => !primary?.category || !c.category || c.category === primary.category)
      .filter(
        (c) =>
          (Boolean(primary?.parentId) && c.parentId === primary?.parentId) ||
          (Boolean(primary?.name) && sharesProductFamily(primary!.name, c.name))
      )
      .sort((a, b) => withImageScore(b) - withImageScore(a) || effectivePriceOf(b) - effectivePriceOf(a));
    if (cheaper.length > 0) {
      return toResult(
        cheaper[0],
        'budget_alternative',
        `More budget-friendly in-stock option vs ₱${primaryPrice} (also eligible for 20% Lay-away).`
      );
    }
  }

  // 2. Returning suki profile recommendation if available in shelf stock
  if (params.sukiRecommendedNames?.length) {
    const sukiLower = params.sukiRecommendedNames.map((n) => n.toLowerCase());
    const sukiHit = eligible.find((c) =>
      sukiLower.some((s) => c.name.toLowerCase().includes(s) || s.includes(c.name.toLowerCase()))
    );
    if (sukiHit) {
      return toResult(sukiHit, 'suki_pick', 'Tailored suki recommendation based on their profile.');
    }
  }

  // 3. Complementary add-on pairing (different product from primary; prefer mid-value ₱150+ pairings over ultra-cheap items)
  const primaryText = `${primary?.name ?? ''} ${primary?.category ?? ''}`;
  const pairingRule = COMPLEMENTARY_TERMS.find((r) => r.match.test(primaryText));
  if (pairingRule) {
    const maxSweetSpot = Math.max(600, primaryPrice > 0 ? primaryPrice * 0.65 : 600);
    const isMidValueBand = (p: CandidateCatalogProduct) => {
      const price = effectivePriceOf(p);
      return price >= 150 && price <= maxSweetSpot ? 1 : 0;
    };
    const pairings = eligible
      .filter((c) => c.id !== primary?.productId && (!primary?.parentId || c.parentId !== primary.parentId))
      .filter((c) => pairingRule.searchTerms.some((t) => c.name.toLowerCase().includes(t)))
      .sort(
        (a, b) =>
          withImageScore(b) - withImageScore(a) ||
          isMidValueBand(b) - isMidValueBand(a) ||
          effectivePriceOf(a) - effectivePriceOf(b)
      );
    if (pairings.length > 0) {
      return toResult(pairings[0], 'complementary_pairing', pairingRule.hint);
    }
  }

  // Do not pitch random unrelated catalog items if there is no inquiry/pairing/suki context
  if (!primary && !pairingRule && !params.sukiRecommendedNames?.length && !params.hasContextSignal) {
    return null;
  }

  // 4. Fallback: best in-stock variant or sibling in the same product family with photo
  const familyEligible = eligible.filter(
    (c) =>
      c.id !== primary?.productId &&
      ((Boolean(primary?.parentId) && c.parentId === primary?.parentId) ||
        (Boolean(primary?.name) && sharesProductFamily(primary!.name, c.name)))
  );
  if (familyEligible.length === 0) return null;
  const sorted = [...familyEligible].sort((a, b) => withImageScore(b) - withImageScore(a));
  return toResult(sorted[0], 'size_fit', 'In-stock ready-to-ship pick matching their inquiry.');
}

const PRODUCT_COLS =
  'id, parent_id, name, variant_name, category, selling_price, sale_price, is_on_sale, installment_price, shelf_stock, stock_level, images';

export async function pickTailoredFollowupProduct(
  supabase: SupabaseClient,
  input: {
    psid: string;
    reason: ChatFollowupReason;
    customerText: string;
    transcript: string;
    contextText?: string;
    contextLatestAt?: string | null;
    preloadedContext?: RetrievedChatbotContext;
  }
): Promise<{ product: TailoredFollowupProduct | null; context: RetrievedChatbotContext }> {
  const ctx =
    input.preloadedContext ??
    (await retrieveChatbotContext(supabase, {
      psid: input.psid,
      searchText: input.customerText,
      contextText: input.contextText ?? input.transcript.slice(-500),
      contextLatestAt: input.contextLatestAt,
      skipKnowledgeSearch: true,
    }));
  const primary = ctx.matchedProducts[0] ?? null;
  const primaryText = `${primary?.name ?? ''} ${primary?.category ?? ''} ${input.customerText}`;
  const pairingRule = COMPLEMENTARY_TERMS.find((r) => r.match.test(primaryText));

  // Load suki profile recommendations when customer is linked
  let sukiRecommendedNames: string[] = [];
  if (ctx.customer?.id) {
    const { data: prof } = await supabase
      .from('customer_profiles')
      .select('recommended_items')
      .eq('customer_id', ctx.customer.id)
      .maybeSingle();
    const rawRecs = Array.isArray(prof?.recommended_items) ? prof.recommended_items : [];
    sukiRecommendedNames = rawRecs
      .map((item) => {
        if (item && typeof item === 'object') {
          const rec = item as { productName?: unknown; product_name?: unknown };
          return String(rec.productName ?? rec.product_name ?? '').trim();
        }
        return '';
      })
      .filter(Boolean)
      .slice(0, 5);
  }

  const searchTerms = new Set<string>();
  if (pairingRule) pairingRule.searchTerms.forEach((t) => searchTerms.add(t));
  if (primary?.category) searchTerms.add(primary.category);
  sukiRecommendedNames.slice(0, 3).forEach((n) => searchTerms.add(n));

  if (searchTerms.size === 0) {
    return { product: null, context: ctx };
  }

  const cleanTerms = Array.from(searchTerms)
    .map((t) => t.replace(/[%_,()"'.*\\]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 2)
    .slice(0, 6);

  if (cleanTerms.length === 0) {
    return { product: null, context: ctx };
  }

  const orClauses = cleanTerms
    .map((t) => `name.ilike.%${t}%,category.ilike.%${t}%`)
    .join(',');

  const prodQuery = supabase
    .from('products')
    .select(PRODUCT_COLS)
    .gt('shelf_stock', 0)
    .not('name', 'ilike', '[DELETED]%')
    .not('name', 'ilike', '[ARCHIVED]%')
    .or(orClauses)
    .limit(35);

  const [prodRes, recentlyBoughtRes] = await Promise.all([
    prodQuery,
    ctx.customer?.id
      ? supabase
          .from('order_items')
          .select('product_id, orders!inner(customer_id, status, created_at)')
          .eq('orders.customer_id', ctx.customer.id)
          .neq('orders.status', 'Cancelled')
          .gte('orders.created_at', new Date(Date.now() - 90 * 86400_000).toISOString())
          .limit(30)
      : Promise.resolve({ data: [] as Array<{ product_id: string | null }> }),
  ]);

  if (prodRes.error) {
    console.warn('[FollowupRecommender] product query failed:', prodRes.error.message);
  }
  const rawRows = (prodRes.data ?? []) as Array<Record<string, unknown>>;
  const rootCandidateIds = Array.from(
    new Set(rawRows.filter((r) => !r.parent_id).map((r) => String(r.id)))
  );
  const parentIdsNeeded = Array.from(
    new Set(
      rawRows
        .filter((r) => r.parent_id && cleanProductImages(Array.isArray(r.images) ? r.images.map(String) : null).length === 0)
        .map((r) => String(r.parent_id))
    )
  );

  const [childCheckRes, parentImgRes] = await Promise.all([
    rootCandidateIds.length > 0
      ? supabase
          .from('products')
          .select('parent_id')
          .in('parent_id', rootCandidateIds)
          .not('name', 'ilike', '[DELETED]%')
          .not('name', 'ilike', '[ARCHIVED]%')
          .limit(200)
      : Promise.resolve({ data: [] as Array<{ parent_id: string | null }> }),
    parentIdsNeeded.length > 0
      ? supabase.from('products').select('id, images').in('id', parentIdsNeeded)
      : Promise.resolve({ data: [] as Array<{ id: string; images: string[] | null }> }),
  ]);

  const parentIdsWithChildren = new Set(
    (childCheckRes.data ?? []).map((r) => (r.parent_id ? String(r.parent_id) : '')).filter(Boolean)
  );
  const parentImagesById = new Map<string, string[]>();
  for (const p of parentImgRes.data ?? []) {
    parentImagesById.set(String(p.id), Array.isArray(p.images) ? p.images.map(String) : []);
  }

  const candidates: CandidateCatalogProduct[] = rawRows.map((r) => {
    const ownImages = Array.isArray(r.images) ? r.images.map(String) : null;
    const parentId = r.parent_id ? String(r.parent_id) : null;
    const resolvedImages = resolveProductImages(ownImages, parentId ? parentImagesById.get(parentId) : null);
    return {
      id: String(r.id),
      parentId,
      name: String(r.name || ''),
      variantName: r.variant_name ? String(r.variant_name) : null,
      category: r.category ? String(r.category) : null,
      sellingPrice: Number(r.selling_price || 0),
      salePrice: r.sale_price != null ? Number(r.sale_price) : null,
      isOnSale: Boolean(r.is_on_sale),
      installmentPrice: r.installment_price != null ? Number(r.installment_price) : null,
      shelfStock: r.shelf_stock != null ? Number(r.shelf_stock) : null,
      stockLevel: r.stock_level != null ? Number(r.stock_level) : null,
      images: resolvedImages,
    };
  });

  const flagLookupIds = Array.from(
    new Set(candidates.flatMap((c) => (c.parentId ? [c.id, c.parentId] : [c.id])))
  );
  const flags = await getActiveFlagRows(supabase, flagLookupIds).catch(() => []);
  const flaggedProductIds = new Set(flags.map((f) => f.product_id));
  const recentlyBoughtProductIds = new Set(
    (recentlyBoughtRes.data ?? [])
      .map((r) => (r.product_id ? String(r.product_id) : ''))
      .filter(Boolean)
  );

  return {
    product: selectTailoredFollowupProduct({
      reason: input.reason,
      primaryMatches: ctx.matchedProducts,
      candidates,
      flaggedProductIds,
      recentlyBoughtProductIds,
      parentIdsWithChildren,
      sukiRecommendedNames,
    }),
    context: ctx,
  };
}
