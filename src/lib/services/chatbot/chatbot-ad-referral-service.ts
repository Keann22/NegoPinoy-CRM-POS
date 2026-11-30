import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The ad (or m.me link) a Messenger customer came from, saved by the facebook-webhook
 * function in `messenger_ad_referrals` (since 2026-12-01). Many customers open with
 * "Hm po" / "How much is it?" right after clicking an ad, so the ad says which product.
 */
export interface AdReferralContext {
  adTitle: string | null;
  photoUrl: string | null;
  adId: string | null;
  source: string | null;
  clickedAt: string;
}

/** Ads older than this are probably not what the customer is asking about now. */
const AD_MAX_AGE_DAYS = 7;

export async function getRecentAdReferral(
  supabase: SupabaseClient,
  psid: string | null | undefined
): Promise<AdReferralContext | null> {
  if (!psid) return null;
  try {
    const since = new Date(Date.now() - AD_MAX_AGE_DAYS * 86400_000).toISOString();
    const { data, error } = await supabase
      .from('messenger_ad_referrals')
      .select('ad_title, photo_url, ad_id, source, created_at')
      .eq('customer_psid', psid)
      .gte('created_at', since)
      .or('ad_title.not.is.null,photo_url.not.is.null')
      .order('created_at', { ascending: false })
      .limit(1);
    if (error || !data?.length) return null;
    const r = data[0];
    return {
      adTitle: r.ad_title ? String(r.ad_title) : null,
      photoUrl: r.photo_url ? String(r.photo_url) : null,
      adId: r.ad_id ? String(r.ad_id) : null,
      source: r.source ? String(r.source) : null,
      clickedAt: String(r.created_at),
    };
  } catch (err) {
    console.warn('[ChatbotAdReferral] lookup skipped:', err);
    return null;
  }
}
