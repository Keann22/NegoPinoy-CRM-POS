import type { SupabaseClient } from '@supabase/supabase-js';
import type { MatchedFaqItem, MatchedProductContext, PastAnswerExample, ProductAvailabilityStatus } from '@/types';
import { shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import { embedImageBase64, embedImageUrl, toPgVector } from '@/lib/services/product-image-embedding-service';
import { listActiveFlags } from '@/lib/services/supplier-stock/supplier-flag-service';
import { phtToday } from '@/lib/shipping/ship-hold-rules';
import { ChatbotError, searchVerifiedFaqs } from './chatbot-knowledge-service';
import { searchPastAnswers } from './chatbot-past-answers-service';
import { extractSearchKeywords, scoreProductText } from './chatbot-product-ranking';

// Hard confidentiality wall: NEVER select initial_unit_cost, supplier_id, or supplier_pricing here.
const SAFE_PRODUCT_COLUMNS =
  'id, parent_id, name, variant_name, category, description, selling_price, sale_price, is_on_sale, installment_price, shelf_stock, stock_level, images';

const SPX_DEFAULT_RIDER_RE = /kuya wag nyo po sabihin/i;

export interface CustomerOrderContextItem {
  id: string;
  shortId: string;
  orderDate: string;
  status: string;
  paymentMethod: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  nextDueDate: string | null;
  monthlyPayment: number | null;
  trackingNumber: string | null;
  shippedAt: string | null;
  itemsSummary: string;
}

export interface RetrievedCustomerProfile {
  id: string;
  fullName: string | null;
  sukiTier: string | null;
  stoveType: string | null;
  familySize: string | null;
  specialtyCuisine: string | null;
  preferredPayment: string | null;
  preferredHonorific: string | null;
  mobileNumber: string | null;
  deliveryAddress: string | null;
  storeCredit: number;
  personaType: string | null;
  personaLabel: string | null;
  personaSummary: string | null;
  interests: string[];
  hasOverdueLayaway: boolean;
  orders: CustomerOrderContextItem[];
}

export interface RetrievedChatbotContext {
  customer: RetrievedCustomerProfile | null;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  pastAnswers: PastAnswerExample[];
  allMatchedCategories: string[];
}

interface RawSafeProduct {
  id: string;
  parent_id: string | null;
  name: string;
  variant_name: string | null;
  category: string | null;
  description: string | null;
  selling_price: number | null;
  sale_price: number | null;
  is_on_sale: boolean | null;
  installment_price: number | null;
  shelf_stock: number | null;
  stock_level: number | null;
}

async function loadCustomerContext(
  supabase: SupabaseClient,
  psid: string,
  customerIdOverride?: string | null
): Promise<RetrievedCustomerProfile | null> {
  let custRow: Record<string, unknown> | null = null;
  if (customerIdOverride) {
    const { data } = await supabase
      .from('customers')
      .select('id, full_name, suki_tier, stove_type, family_size, specialty_cuisine, preferred_payment, preferred_honorific, mobile_number, address_line, city, province, store_credit')
      .eq('id', customerIdOverride)
      .maybeSingle();
    custRow = data as Record<string, unknown> | null;
  } else if (psid) {
    const { data } = await supabase
      .from('customers')
      .select('id, full_name, suki_tier, stove_type, family_size, specialty_cuisine, preferred_payment, preferred_honorific, mobile_number, address_line, city, province, store_credit')
      .eq('psid', psid)
      .maybeSingle();
    custRow = data as Record<string, unknown> | null;
  }

  if (!custRow?.id) return null;
  const customerId = String(custRow.id);

  const [profileRes, ordersRes] = await Promise.all([
    supabase
      .from('customer_profiles')
      .select('persona_type, persona_label, summary, interests, next_action_type')
      .eq('customer_id', customerId)
      .maybeSingle(),
    supabase
      .from('orders')
      .select('id, order_date, status, payment_method, total_amount, amount_paid, balance_due, next_due_date, monthly_payment, tracking_number, shipped_at, delivery_instructions, order_items(quantity, products(name))')
      .eq('customer_id', customerId)
      .neq('status', 'Cancelled')
      .order('order_date', { ascending: false })
      .limit(8),
  ]);

  const today = phtToday();
  const orders: CustomerOrderContextItem[] = ((ordersRes.data || []) as Array<Record<string, unknown>>).map((o) => {
    const rawItems = Array.isArray(o.order_items) ? (o.order_items as Array<Record<string, unknown>>) : [];
    const itemsSummary = rawItems
      .map((it) => {
        const prod = it.products as { name?: string } | null;
        return `${Number(it.quantity || 1)}x ${prod?.name || 'Item'}`;
      })
      .join(', ');
    return {
      id: String(o.id),
      shortId: `#${String(o.id).slice(0, 7).toUpperCase()}`,
      orderDate: String(o.order_date || '').slice(0, 10),
      status: String(o.status || ''),
      paymentMethod: String(o.payment_method || ''),
      totalAmount: Number(o.total_amount || 0),
      amountPaid: Number(o.amount_paid || 0),
      balanceDue: Number(o.balance_due || 0),
      nextDueDate: o.next_due_date ? String(o.next_due_date).slice(0, 10) : null,
      monthlyPayment: o.monthly_payment != null ? Number(o.monthly_payment) : null,
      trackingNumber: o.tracking_number ? String(o.tracking_number) : null,
      shippedAt: o.shipped_at ? String(o.shipped_at).slice(0, 10) : null,
      itemsSummary,
    };
  });

  const hasOverdueLayaway =
    profileRes.data?.next_action_type === 'payment_followup' ||
    orders.some(
      (o) =>
        o.paymentMethod === 'Lay-away' &&
        o.balanceDue > 0 &&
        o.nextDueDate !== null &&
        o.nextDueDate < today &&
        !['Shipped', 'Completed', 'Delivered', 'Returned'].includes(o.status)
    );

  // Strip internal SPX rider reminder if address/note ever references it.
  const addressParts = [custRow.address_line, custRow.city, custRow.province]
    .filter((v) => v && !SPX_DEFAULT_RIDER_RE.test(String(v)))
    .map(String);

  return {
    id: customerId,
    fullName: custRow.full_name ? String(custRow.full_name) : null,
    sukiTier: custRow.suki_tier ? String(custRow.suki_tier) : null,
    stoveType: custRow.stove_type ? String(custRow.stove_type) : null,
    familySize: custRow.family_size ? String(custRow.family_size) : null,
    specialtyCuisine: custRow.specialty_cuisine ? String(custRow.specialty_cuisine) : null,
    preferredPayment: custRow.preferred_payment ? String(custRow.preferred_payment) : null,
    preferredHonorific: custRow.preferred_honorific ? String(custRow.preferred_honorific) : null,
    mobileNumber: custRow.mobile_number ? String(custRow.mobile_number) : null,
    deliveryAddress: addressParts.length ? addressParts.join(', ') : null,
    storeCredit: Number(custRow.store_credit || 0),
    personaType: profileRes.data?.persona_type ? String(profileRes.data.persona_type) : null,
    personaLabel: profileRes.data?.persona_label ? String(profileRes.data.persona_label) : null,
    personaSummary: profileRes.data?.summary ? String(profileRes.data.summary) : null,
    interests: Array.isArray(profileRes.data?.interests) ? profileRes.data.interests.map(String) : [],
    hasOverdueLayaway,
    orders,
  };
}

async function searchProductsForInquiry(
  supabase: SupabaseClient,
  queryText: string,
  imageInput?: { url?: string | null; dataUri?: string | null }
): Promise<MatchedProductContext[]> {
  const sourceById = new Map<string, { source: 'text' | 'alias' | 'image'; similarity?: number }>();
  const rawById = new Map<string, RawSafeProduct>();

  // 1. Visual product search from customer screenshot/photo
  const isLikelyReceipt = /\b(gcash|reference|ref\.?\s*no|sent\s+p?\d|successfully\s+sent|instapay|pesonet)\b/i.test(queryText);
  if (!isLikelyReceipt && (imageInput?.dataUri || imageInput?.url)) {
    try {
      const vec = imageInput.dataUri
        ? await embedImageBase64(imageInput.dataUri)
        : await embedImageUrl(imageInput.url!);
      const { data: imgMatches } = await supabase.rpc('match_products_by_image_embedding', {
        query_embedding: toPgVector(vec),
        match_threshold: 0.68,
        match_count: 6,
      });
      const matchedIds = Array.from(
        new Set(((imgMatches as Array<{ product_id: string; root_id: string; similarity: number }>) || []).flatMap((m) => [m.product_id, m.root_id]))
      ).filter(Boolean);

      for (const m of (imgMatches as Array<{ product_id: string; similarity: number }>) || []) {
        sourceById.set(String(m.product_id), { source: 'image', similarity: Number(m.similarity || 0) });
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
          if (!sourceById.has(p.id)) sourceById.set(p.id, { source: 'image' });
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
  const keywords = extractSearchKeywords(queryText);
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
      descriptionSnippet: r.description ? r.description.replace(/\s+/g, ' ').trim().slice(0, 220) : null,
      matchSource: src.source,
      similarity: src.similarity,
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
  }
): Promise<RetrievedChatbotContext> {
  try {
    const imageInput = { url: input.attachmentUrl, dataUri: input.imageDataUri };
    const productSearch = searchProductsForInquiry(supabase, input.searchText, imageInput).then((found) =>
      found.length || !input.contextText?.trim()
        ? found
        : searchProductsForInquiry(supabase, `${input.searchText}\n${input.contextText.slice(-500)}`, imageInput)
    );
    const [customer, matchedProducts, matchedFaqs, pastAnswers] = await Promise.all([
      loadCustomerContext(supabase, input.psid, input.customerId),
      productSearch,
      searchVerifiedFaqs(supabase, input.searchText, 4),
      searchPastAnswers(supabase, input.searchText, {
        excludePsid: input.hideOwnPastAnswers ? input.psid : null,
      }),
    ]);

    const cats = Array.from(
      new Set(matchedProducts.map((p) => p.category).filter((c): c is string => Boolean(c && c !== 'Uncategorized')))
    );

    return { customer, matchedProducts, matchedFaqs, pastAnswers, allMatchedCategories: cats };
  } catch (err) {
    if (err instanceof ChatbotError) throw err;
    throw err;
  }
}
