import type { SupabaseClient } from '@supabase/supabase-js';
import { sizesIn, stripSizes } from './chatbot-product-ranking';

/**
 * The ad (or m.me link) a Messenger customer came from, saved by facebook-webhook or
 * Pancake API (`messenger_ad_referrals`). Many customers open with "Hm po" / "How much?"
 * right after clicking an ad, so the ad tells us which product they mean.
 */
export interface AdReferralContext {
  adTitle: string | null;
  campaignName: string | null;
  postCaption: string | null;
  photoUrl: string | null;
  adId: string | null;
  postId: string | null;
  source: string | null;
  clickedAt: string;
  isFromAd: boolean;
}

export interface RecentPostCommentContext {
  commentText: string;
  postId: string;
  postCaption: string | null;
  postImageUrl: string | null;
  commentedAt: string;
}

/** Ads/comments older than this are probably not what the customer is asking about now. */
const AD_MAX_AGE_DAYS = 7;

export const GENERIC_AD_NAMES = new Set([
  'new engagement ad',
  'new sales ad',
  'new traffic ad',
  'new leads ad',
  'new awareness ad',
  'new post',
]);

function stripGenericAdLabels(raw: string | null | undefined): string {
  const normalized = (raw || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized
    .split(/\s*[—–]\s*/)
    .map((seg) => seg.trim())
    .filter((seg) => seg && !GENERIC_AD_NAMES.has(seg.toLowerCase()))
    .join(' ');
}

export function buildAdTextOnlyQuery(
  ad: Pick<AdReferralContext, 'campaignName' | 'adTitle' | 'postCaption'>
): string {
  const cleanCaption = ad.postCaption
    ? stripSizes(ad.postCaption.slice(0, 600)).replace(/\s+/g, ' ').trim().slice(0, 400)
    : '';
  return [
    stripGenericAdLabels(ad.campaignName),
    stripGenericAdLabels(ad.adTitle),
    cleanCaption,
  ]
    .filter(Boolean)
    .join(' ');
}

export function buildAdSearchQuery(
  searchText: string,
  ad: Pick<AdReferralContext, 'campaignName' | 'adTitle' | 'postCaption'>
): string {
  return [sizesIn(searchText), buildAdTextOnlyQuery(ad)].filter(Boolean).join(' ');
}

export async function getRecentAdReferral(
  supabase: SupabaseClient,
  psid: string | null | undefined
): Promise<AdReferralContext | null> {
  if (!psid) return null;
  try {
    const cutoffMs = Date.now() - AD_MAX_AGE_DAYS * 86400_000;
    const { data, error } = await supabase
      .from('messenger_ad_referrals')
      .select('ad_title, campaign_name, post_caption, photo_url, ad_id, post_id, source, clicked_at, created_at')
      .eq('customer_psid', psid)
      .or('ad_title.not.is.null,photo_url.not.is.null,campaign_name.not.is.null,post_caption.not.is.null')
      .order('created_at', { ascending: false })
      .limit(10);
    if (error || !data?.length) return null;

    const recent = data
      .map((row) => {
        const effectiveClickedAt = String(row.clicked_at || row.created_at);
        return { row, effectiveClickedAt, ms: Date.parse(effectiveClickedAt) };
      })
      .filter((x) => Number.isFinite(x.ms) && x.ms >= cutoffMs)
      .sort((a, b) => b.ms - a.ms)[0];

    if (!recent) return null;
    const r = recent.row;
    const adId = r.ad_id ? String(r.ad_id) : null;
    const source = r.source ? String(r.source) : null;
    const isFromAd = Boolean(
      adId ||
        r.campaign_name ||
        source === 'ADS' ||
        source === 'pancake_api' ||
        source === 'pancake_webhook'
    );
    return {
      adTitle: r.ad_title ? String(r.ad_title) : null,
      campaignName: r.campaign_name ? String(r.campaign_name) : null,
      postCaption: r.post_caption ? String(r.post_caption) : null,
      photoUrl: r.photo_url ? String(r.photo_url) : null,
      adId,
      postId: r.post_id ? String(r.post_id) : null,
      source,
      clickedAt: recent.effectiveClickedAt,
      isFromAd,
    };
  } catch (err) {
    console.warn('[ChatbotAdReferral] lookup skipped:', err);
    return null;
  }
}

export async function getRecentPostCommentContext(
  supabase: SupabaseClient,
  psid: string | null | undefined
): Promise<RecentPostCommentContext | null> {
  if (!psid) return null;
  try {
    const since = new Date(Date.now() - AD_MAX_AGE_DAYS * 86400_000).toISOString();
    const { data, error } = await supabase
      .from('pancake_post_comments')
      .select('comment_text, post_id, post_caption, post_image_url, commented_at')
      .eq('customer_psid', psid)
      .gte('commented_at', since)
      .order('commented_at', { ascending: false })
      .limit(1);
    if (error || !data?.length) return null;
    const r = data[0];
    return {
      commentText: String(r.comment_text || ''),
      postId: String(r.post_id),
      postCaption: r.post_caption ? String(r.post_caption) : null,
      postImageUrl: r.post_image_url ? String(r.post_image_url) : null,
      commentedAt: String(r.commented_at),
    };
  } catch (err) {
    console.warn('[ChatbotAdReferral] post comment lookup skipped:', err);
    return null;
  }
}
