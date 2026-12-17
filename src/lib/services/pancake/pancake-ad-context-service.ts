/**
 * Resolves & caches Pancake ad/post metadata and syncs per-customer ad clicks (`ad_clicks`)
 * into `messenger_ad_referrals` so the AI Sales Chatbot & Live Chat know which ad/post
 * a customer clicked.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CustomerAdReferralSummary,
  CustomerPancakeContext,
  PancakeAdClick,
  PancakeAdDetail,
  PancakePostActivity,
  PancakePostCommentRecord,
  PancakePostDetail,
} from '@/types';
import { getPancakeConfig, pancakeConversationId } from './pancake-client';
import {
  getPancakeAdsByIds,
  getPancakeConversationMessages,
  getPancakePostsByIds,
} from './pancake-read-client';

const CACHE_TTL_MS = 24 * 3600_000;
const SYNC_COOLDOWN_MS = 5 * 60_000;
const MAX_COOLDOWN_ENTRIES = 500;
const AD_CLICK_MAX_STORE_AGE_DAYS = 30;
const psidCooldown = new Map<string, number>();

function recordPsidCooldown(psid: string, nowMs: number) {
  if (psidCooldown.size >= MAX_COOLDOWN_ENTRIES) {
    for (const [k, ts] of psidCooldown) {
      if (nowMs - ts >= SYNC_COOLDOWN_MS) psidCooldown.delete(k);
    }
    while (psidCooldown.size >= MAX_COOLDOWN_ENTRIES) {
      const oldest = psidCooldown.keys().next().value;
      if (oldest === undefined) break;
      psidCooldown.delete(oldest);
    }
  }
  psidCooldown.set(psid, nowMs);
}

const GENERIC_AD_NAMES = new Set([
  'new engagement ad',
  'new sales ad',
  'new traffic ad',
  'new leads ad',
  'new awareness ad',
  'new post',
]);

export function buildAdDisplayTitle(
  ad: PancakeAdDetail | null | undefined,
  post: PancakePostDetail | null | undefined
): string | null {
  const parts: string[] = [];
  if (ad?.campaignName?.trim()) {
    parts.push(ad.campaignName.trim());
  }
  const adName = ad?.name?.trim();
  if (adName && (!ad?.campaignName || !GENERIC_AD_NAMES.has(adName.toLowerCase()))) {
    if (!parts.some((p) => p.toLowerCase() === adName.toLowerCase())) {
      parts.push(adName);
    }
  }
  if (post?.title?.trim() && !parts.some((p) => p.toLowerCase() === post.title!.trim().toLowerCase())) {
    parts.push(post.title.trim());
  } else if (parts.length === 0 && post?.caption?.trim()) {
    const firstLine = post.caption.trim().split(/\r?\n/)[0]?.trim() || post.caption.trim();
    parts.push(firstLine.slice(0, 90));
  }
  return parts.length > 0 ? parts.join(' — ').slice(0, 220) : null;
}

/** Resolves ads & posts using `pancake_ad_post_cache` (24h TTL) and fetches missing IDs from Pancake. */
export async function resolvePancakeAdsAndPosts(
  supabase: SupabaseClient,
  params: { adIds?: string[]; postIds?: string[]; fetchImpl?: typeof fetch }
): Promise<{
  adsById: Map<string, PancakeAdDetail>;
  postsById: Map<string, PancakePostDetail>;
}> {
  const adIds = Array.from(new Set((params.adIds ?? []).map((x) => x.trim()).filter(Boolean)));
  const postIds = Array.from(new Set((params.postIds ?? []).map((x) => x.trim()).filter(Boolean)));
  const adsById = new Map<string, PancakeAdDetail>();
  const postsById = new Map<string, PancakePostDetail>();

  const keys = [...adIds.map((id) => `ad:${id}`), ...postIds.map((id) => `post:${id}`)];
  if (keys.length === 0) return { adsById, postsById };

  const cutoffMs = Date.now() - CACHE_TTL_MS;
  const { data: cached } = await supabase
    .from('pancake_ad_post_cache')
    .select('cache_key, kind, external_id, title, campaign_name, caption, image_url, permalink_url, updated_at')
    .in('cache_key', keys);

  for (const row of cached || []) {
    const updatedMs = new Date(String(row.updated_at || 0)).getTime();
    if (!Number.isFinite(updatedMs) || updatedMs < cutoffMs) continue;
    if (row.kind === 'ad') {
      adsById.set(String(row.external_id), {
        id: String(row.external_id),
        name: row.title ? String(row.title) : null,
        campaignId: null,
        campaignName: row.campaign_name ? String(row.campaign_name) : null,
        imageUrl: row.image_url ? String(row.image_url) : null,
      });
    } else if (row.kind === 'post') {
      postsById.set(String(row.external_id), {
        id: String(row.external_id),
        type: null,
        title: row.title ? String(row.title) : null,
        caption: row.caption ? String(row.caption) : null,
        imageUrl: row.image_url ? String(row.image_url) : null,
        permalinkUrl: row.permalink_url ? String(row.permalink_url) : null,
        insertedAt: null,
        commentCount: null,
      });
    }
  }

  const missingAds = adIds.filter((id) => !adsById.has(id));
  const missingPosts = postIds.filter((id) => !postsById.has(id));
  const upserts: Array<Record<string, unknown>> = [];
  const nowIso = new Date().toISOString();

  if (missingAds.length > 0) {
    const res = await getPancakeAdsByIds({ adIds: missingAds, fetchImpl: params.fetchImpl });
    for (const ad of res.ads) {
      adsById.set(ad.id, ad);
      upserts.push({
        cache_key: `ad:${ad.id}`,
        kind: 'ad',
        external_id: ad.id,
        title: ad.name,
        campaign_name: ad.campaignName,
        caption: null,
        image_url: ad.imageUrl,
        permalink_url: null,
        updated_at: nowIso,
      });
    }
  }

  if (missingPosts.length > 0) {
    const res = await getPancakePostsByIds({ postIds: missingPosts, fetchImpl: params.fetchImpl });
    for (const post of res.posts) {
      postsById.set(post.id, post);
      upserts.push({
        cache_key: `post:${post.id}`,
        kind: 'post',
        external_id: post.id,
        title: post.title,
        campaign_name: null,
        caption: post.caption,
        image_url: post.imageUrl,
        permalink_url: post.permalinkUrl,
        updated_at: nowIso,
      });
    }
  }

  if (upserts.length > 0) {
    await supabase.from('pancake_ad_post_cache').upsert(upserts, { onConflict: 'cache_key' });
  }

  return { adsById, postsById };
}

/**
 * Fetches Pancake `ad_clicks` + `activities` for `psid`, resolves ad/post details,
 * and saves/upgrades the latest ad referral in `messenger_ad_referrals`.
 */
export async function syncPancakeAdReferralForPsid(
  supabase: SupabaseClient,
  psid: string,
  opts: { forceRefresh?: boolean; fetchImpl?: typeof fetch } = {}
): Promise<{
  adClicks: PancakeAdClick[];
  activities: PancakePostActivity[];
  commentCount: number;
  lastCommentedAt: string | null;
}> {
  const empty = { adClicks: [], activities: [], commentCount: 0, lastCommentedAt: null };
  const cleanPsid = psid.trim();
  const cfg = getPancakeConfig();
  if (!cleanPsid || !cfg.configured || !cfg.pageId) return empty;

  const nowMs = Date.now();
  const lastRun = psidCooldown.get(cleanPsid) ?? 0;
  if (!opts.forceRefresh && nowMs - lastRun < SYNC_COOLDOWN_MS) {
    return empty;
  }
  recordPsidCooldown(cleanPsid, nowMs);

  const convId = pancakeConversationId(cfg.pageId, cleanPsid);
  const msgRes = await getPancakeConversationMessages({
    conversationId: convId,
    fetchImpl: opts.fetchImpl,
  });
  if (!msgRes.ok) return empty;

  const latestClick = msgRes.adClicks[0];
  if (latestClick) {
    const { adsById, postsById } = await resolvePancakeAdsAndPosts(supabase, {
      adIds: [latestClick.adId],
      postIds: latestClick.postId ? [latestClick.postId] : [],
      fetchImpl: opts.fetchImpl,
    });
    const ad = adsById.get(latestClick.adId) ?? null;
    const post = latestClick.postId ? postsById.get(latestClick.postId) ?? null : null;
    const adTitle = buildAdDisplayTitle(ad, post);
    const photoUrl = ad?.imageUrl || post?.imageUrl || null;
    const campaignName = ad?.campaignName || null;
    const postCaption = post?.caption ? post.caption.slice(0, 1200) : null;

    const { data: recentRefs } = await supabase
      .from('messenger_ad_referrals')
      .select('id, ad_id, post_id, ad_title, photo_url, campaign_name, post_caption, clicked_at, created_at')
      .eq('customer_psid', cleanPsid)
      .order('created_at', { ascending: false })
      .limit(20);

    const clickMs = Date.parse(latestClick.insertedAt);
    const prev = (recentRefs || []).find((r) => {
      if (r.ad_id !== latestClick.adId) return false;
      if (r.clicked_at) {
        const prevClickMs = Date.parse(String(r.clicked_at));
        return Number.isFinite(clickMs) && Number.isFinite(prevClickMs) && Math.abs(prevClickMs - clickMs) <= 3600_000;
      }
      const prevCreatedMs = Date.parse(String(r.created_at || 0));
      return Number.isFinite(clickMs) && Number.isFinite(prevCreatedMs) && Math.abs(prevCreatedMs - clickMs) <= 24 * 3600_000;
    });

    if (prev) {
      const needsUpgrade =
        (!prev.ad_title && adTitle) ||
        (!prev.photo_url && photoUrl) ||
        (!prev.campaign_name && campaignName) ||
        (!prev.post_caption && postCaption) ||
        (!prev.post_id && latestClick.postId) ||
        !prev.clicked_at;
      if (needsUpgrade) {
        await supabase
          .from('messenger_ad_referrals')
          .update({
            ad_title: prev.ad_title || adTitle,
            photo_url: prev.photo_url || photoUrl,
            campaign_name: prev.campaign_name || campaignName,
            post_caption: prev.post_caption || postCaption,
            post_id: prev.post_id || latestClick.postId,
            clicked_at: prev.clicked_at || latestClick.insertedAt,
          })
          .eq('id', prev.id);
      }
    } else if (!Number.isFinite(clickMs) || Date.now() - clickMs <= AD_CLICK_MAX_STORE_AGE_DAYS * 86400_000) {
      await supabase.from('messenger_ad_referrals').insert({
        customer_psid: cleanPsid,
        event_kind: 'ad_click',
        source: 'pancake_api',
        ad_id: latestClick.adId,
        post_id: latestClick.postId,
        campaign_name: campaignName,
        ad_title: adTitle,
        post_caption: postCaption,
        photo_url: photoUrl,
        clicked_at: latestClick.insertedAt,
        raw: {
          ad_id: latestClick.adId,
          post_id: latestClick.postId,
          custom_tag: latestClick.customTag,
          inserted_at: latestClick.insertedAt,
        },
      });
    }
  }

  return {
    adClicks: msgRes.adClicks,
    activities: msgRes.activities,
    commentCount: msgRes.commentCount,
    lastCommentedAt: msgRes.lastCommentedAt,
  };
}

/** Loads ad referrals + post comments + Pancake activities for a customer PSID (for Live Chat UI). */
export async function getCustomerPancakeContext(
  supabase: SupabaseClient,
  psid: string,
  opts: { refresh?: boolean; fetchImpl?: typeof fetch } = {}
): Promise<CustomerPancakeContext> {
  const cleanPsid = psid.trim();
  const live = opts.refresh
    ? await syncPancakeAdReferralForPsid(supabase, cleanPsid, {
        forceRefresh: true,
        fetchImpl: opts.fetchImpl,
      })
    : { adClicks: [], activities: [], commentCount: 0, lastCommentedAt: null };

  const sinceMs = Date.now() - 30 * 86400_000;
  const [refsRes, commentsRes] = await Promise.all([
    supabase
      .from('messenger_ad_referrals')
      .select('id, ad_id, post_id, campaign_name, ad_title, post_caption, photo_url, source, clicked_at, created_at')
      .eq('customer_psid', cleanPsid)
      .order('created_at', { ascending: false })
      .limit(25),
    supabase
      .from('pancake_post_comments')
      .select('*')
      .eq('customer_psid', cleanPsid)
      .order('commented_at', { ascending: false })
      .limit(15),
  ]);

  const adHistory: CustomerAdReferralSummary[] = (refsRes.data || [])
    .map((r) => ({
      id: String(r.id),
      adId: r.ad_id ? String(r.ad_id) : null,
      postId: r.post_id ? String(r.post_id) : null,
      campaignName: r.campaign_name ? String(r.campaign_name) : null,
      adTitle: r.ad_title ? String(r.ad_title) : null,
      postCaption: r.post_caption ? String(r.post_caption) : null,
      photoUrl: r.photo_url ? String(r.photo_url) : null,
      source: r.source ? String(r.source) : null,
      clickedAt: String(r.clicked_at || r.created_at),
    }))
    .filter((r) => {
      const ms = Date.parse(r.clickedAt);
      return Number.isFinite(ms) && ms >= sinceMs;
    })
    .sort((a, b) => Date.parse(b.clickedAt) - Date.parse(a.clickedAt))
    .slice(0, 10);

  const comments = ((commentsRes.data || []) as Array<Record<string, unknown>>).map(mapCommentDbRow);

  return {
    psid: cleanPsid,
    fromAd: adHistory.length > 0,
    latestAd: adHistory[0] ?? null,
    adHistory,
    comments,
    activities: live.activities,
    commentCount: Math.max(live.commentCount, comments.length),
    lastCommentedAt: live.lastCommentedAt ?? comments[0]?.commentedAt ?? null,
  };
}

export function mapCommentDbRow(r: Record<string, unknown>): PancakePostCommentRecord {
  return {
    id: String(r.id),
    source: r.source === 'meta' ? 'meta' : 'pancake',
    pancakeConversationId: String(r.pancake_conversation_id),
    pancakeMessageId: String(r.pancake_message_id),
    postId: String(r.post_id),
    customerPsid: String(r.customer_psid),
    customerName: r.customer_name ? String(r.customer_name) : null,
    commentText: String(r.comment_text || ''),
    attachmentUrl: r.attachment_url ? String(r.attachment_url) : null,
    commentedAt: String(r.commented_at),
    isHidden: Boolean(r.is_hidden),
    canReplyPrivately: r.can_reply_privately !== false,
    postCaption: r.post_caption ? String(r.post_caption) : null,
    postImageUrl: r.post_image_url ? String(r.post_image_url) : null,
    postPermalinkUrl: r.post_permalink_url ? String(r.post_permalink_url) : null,
    adId: r.ad_id ? String(r.ad_id) : null,
    adCampaignName: r.ad_campaign_name ? String(r.ad_campaign_name) : null,
    aiIntent: (r.ai_intent as PancakePostCommentRecord['aiIntent']) ?? null,
    aiConfidence: r.ai_confidence != null ? Number(r.ai_confidence) : null,
    aiReasoning: r.ai_reasoning ? String(r.ai_reasoning) : null,
    aiShouldEscalate: Boolean(r.ai_should_escalate),
    aiShouldSendPm: Boolean(r.ai_should_send_pm),
    aiPublicReplyDraft: r.ai_public_reply_draft ? String(r.ai_public_reply_draft) : null,
    aiPmReplyDraft: r.ai_pm_reply_draft ? String(r.ai_pm_reply_draft) : null,
    aiGeneratedAt: r.ai_generated_at ? String(r.ai_generated_at) : null,
    publicReplyText: r.public_reply_text ? String(r.public_reply_text) : null,
    publicReplySentAt: r.public_reply_sent_at ? String(r.public_reply_sent_at) : null,
    publicReplyMid: r.public_reply_mid ? String(r.public_reply_mid) : null,
    publicReplySentBy: r.public_reply_sent_by ? String(r.public_reply_sent_by) : null,
    pmReplyText: r.pm_reply_text ? String(r.pm_reply_text) : null,
    pmReplySentAt: r.pm_reply_sent_at ? String(r.pm_reply_sent_at) : null,
    pmReplyMid: r.pm_reply_mid ? String(r.pm_reply_mid) : null,
    pmReplySentBy: r.pm_reply_sent_by ? String(r.pm_reply_sent_by) : null,
    pmChannel: (r.pm_channel as 'private_reply' | 'inbox' | null) ?? null,
    status: String(r.status || 'new') as PancakePostCommentRecord['status'],
    deliveryError: r.delivery_error ? String(r.delivery_error) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}
