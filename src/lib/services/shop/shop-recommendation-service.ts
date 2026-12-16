import type { SupabaseClient } from '@supabase/supabase-js';
import { isPaymentReceiptCaption } from '@/lib/services/chatbot/chatbot-product-ranking';
import { rankShopSuggestions } from '@/lib/shop/shop-recommendation-rules';
import { verifyShopToken } from '@/lib/shop/shop-token';
import type { ShopSuggestionsResponse } from '@/types';
import { getCachedShopCatalogSnapshot } from './shop-catalog-service';

export async function getPersonalizedShopSuggestions(
  supabase: SupabaseClient,
  opts: {
    token?: string | null;
    anchorProductId?: string | null;
    excludeProductIds?: string[];
    mode: 'home' | 'product' | 'cart';
    limit?: number;
  }
): Promise<ShopSuggestionsResponse> {
  const limit = Math.max(1, Math.min(12, opts.limit ?? 6));
  const verified = verifyShopToken(opts.token);
  const excludeSet = new Set((opts.excludeProductIds ?? []).filter(Boolean));
  if (opts.anchorProductId) excludeSet.add(opts.anchorProductId);

  const catalogPromise = getCachedShopCatalogSnapshot(supabase);

  if (!verified) {
    const { items } = await catalogPromise;
    const anchors = opts.anchorProductId
      ? items.filter(
          (i) =>
            i.id === opts.anchorProductId ||
            i.variants.some((v) => v.id === opts.anchorProductId)
        )
      : [];
    return rankShopSuggestions(
      items,
      { excludeProductIds: excludeSet, anchorProducts: anchors },
      { mode: opts.mode, limit }
    );
  }

  // Resolve customer row (by explicit customerId hint or Messenger PSID)
  let custRow: { id?: string; stove_type?: string | null } | null = null;
  if (verified.c) {
    const { data } = await supabase
      .from('customers')
      .select('id, stove_type')
      .eq('id', verified.c)
      .maybeSingle();
    custRow = data as { id?: string; stove_type?: string | null } | null;
  }
  if (!custRow && verified.p) {
    const { data } = await supabase
      .from('customers')
      .select('id, stove_type')
      .eq('psid', verified.p)
      .maybeSingle();
    custRow = data as { id?: string; stove_type?: string | null } | null;
  }

  const customerId = custRow?.id ? String(custRow.id) : null;
  const psid = verified.p;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400_000).toISOString();
  const fourteenDaysAgo = new Date(Date.now() - 14 * 86400_000).toISOString();
  const ninetyDaysAgo = new Date(Date.now() - 90 * 86400_000).toISOString();

  const [catalog, profileRes, logsRes, adRes, commentRes, boughtRes] = await Promise.all([
    catalogPromise,
    customerId
      ? supabase
          .from('customer_profiles')
          .select('persona_type, interests, unbought_inquiries, buying_style, recommended_items')
          .eq('customer_id', customerId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    psid
      ? supabase
          .from('conversation_logs')
          .select('message_text')
          .eq('customer_psid', psid)
          .eq('sender_type', 'customer')
          .gte('created_at', thirtyDaysAgo)
          .order('created_at', { ascending: false })
          .limit(12)
      : Promise.resolve({ data: [] }),
    psid
      ? supabase
          .from('messenger_ad_referrals')
          .select('ad_title, campaign_name, post_caption')
          .eq('customer_psid', psid)
          .gte('created_at', fourteenDaysAgo)
          .order('created_at', { ascending: false })
          .limit(3)
      : Promise.resolve({ data: [] }),
    psid
      ? supabase
          .from('pancake_post_comments')
          .select('comment_text, post_caption')
          .eq('customer_psid', psid)
          .gte('commented_at', fourteenDaysAgo)
          .order('commented_at', { ascending: false })
          .limit(3)
      : Promise.resolve({ data: [] }),
    customerId
      ? supabase
          .from('order_items')
          .select('product_id, orders!inner(customer_id, status, created_at)')
          .eq('orders.customer_id', customerId)
          .neq('orders.status', 'Cancelled')
          .gte('orders.created_at', ninetyDaysAgo)
          .limit(40)
      : Promise.resolve({ data: [] }),
  ]);

  const prof = (profileRes.data ?? null) as Record<string, unknown> | null;
  const buyingStyle = (prof?.buying_style && typeof prof.buying_style === 'object'
    ? prof.buying_style
    : {}) as Record<string, unknown>;

  const rawRecs = Array.isArray(prof?.recommended_items) ? prof.recommended_items : [];
  const personaRecommendedIds: string[] = [];
  const personaRecommendedNames: string[] = [];
  for (const r of rawRecs) {
    if (!r || typeof r !== 'object') continue;
    const obj = r as Record<string, unknown>;
    if (obj.productId) personaRecommendedIds.push(String(obj.productId));
    const nm = String(obj.productName ?? obj.product_name ?? '').trim();
    if (nm) personaRecommendedNames.push(nm);
  }

  const rawUnbought = Array.isArray(prof?.unbought_inquiries) ? prof.unbought_inquiries : [];
  const unboughtInquiryItems = rawUnbought
    .map((u) =>
      u && typeof u === 'object'
        ? String((u as Record<string, unknown>).item || '').trim()
        : String(u || '').trim()
    )
    .filter(Boolean);

  const recentChatTexts = ((logsRes.data ?? []) as Array<{ message_text?: string | null }>)
    .map((l) => String(l.message_text || '').trim())
    .filter((t) => t.length >= 3 && !isPaymentReceiptCaption(t));

  const adAndCommentTexts = [
    ...((adRes.data ?? []) as Array<Record<string, unknown>>).flatMap((a) => [
      a.ad_title,
      a.campaign_name,
      a.post_caption ? String(a.post_caption).slice(0, 240) : null,
    ]),
    ...((commentRes.data ?? []) as Array<Record<string, unknown>>).flatMap((c) => [
      c.comment_text,
      c.post_caption ? String(c.post_caption).slice(0, 240) : null,
    ]),
  ]
    .map((x) => String(x || '').trim())
    .filter(Boolean);

  const favoriteCategories = Array.isArray(buyingStyle.favoriteCategories)
    ? buyingStyle.favoriteCategories.map(String)
    : Array.isArray(buyingStyle.favorite_categories)
      ? buyingStyle.favorite_categories.map(String)
      : [];

  const priceTier =
    typeof (buyingStyle.priceTier ?? buyingStyle.price_tier) === 'string'
      ? String(buyingStyle.priceTier ?? buyingStyle.price_tier)
      : null;

  const recentlyBoughtProductIds = new Set(
    ((boughtRes.data ?? []) as Array<{ product_id?: string | null }>)
      .map((r) => (r.product_id ? String(r.product_id) : ''))
      .filter(Boolean)
  );

  const anchors = opts.anchorProductId
    ? catalog.items.filter(
        (i) =>
          i.id === opts.anchorProductId ||
          i.variants.some((v) => v.id === opts.anchorProductId)
      )
    : [];

  return rankShopSuggestions(
    catalog.items,
    {
      personaType: prof?.persona_type ? String(prof.persona_type) : null,
      personaRecommendedIds,
      personaRecommendedNames,
      unboughtInquiryItems,
      recentChatTexts,
      adAndCommentTexts,
      interests: Array.isArray(prof?.interests) ? prof.interests.map(String) : [],
      favoriteCategories,
      priceTier,
      isInductionUser: /induction/i.test(String(custRow?.stove_type || '')),
      recentlyBoughtProductIds,
      excludeProductIds: excludeSet,
      anchorProducts: anchors,
    },
    { mode: opts.mode, limit }
  );
}
