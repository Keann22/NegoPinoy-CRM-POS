/**
 * Server-only Pancake (`pages.fm`) Public API v1/v2 read & comment-reply client.
 * Never import into client components. Strictly strips any `comment_paging` or embedded tokens.
 */
import type {
  PancakeAdClick,
  PancakeAdDetail,
  PancakeConversationMessageItem,
  PancakeConversationMessagesResult,
  PancakeConversationSummary,
  PancakePostActivity,
  PancakePostDetail,
} from '@/types';
import type { PancakeSendResult } from './pancake-client';
import { getPancakeConfig, PANCAKE_API_V1_BASE } from './pancake-client';
import { extractAttachmentInfo, normalizePancakeTimestamp } from './pancake-webhook-parser';

export const PANCAKE_API_V2_BASE = 'https://pages.fm/api/public_api/v2';
const REQUEST_TIMEOUT_MS = 15_000;

function scrubTokens(msg: string): string {
  return msg
    .replace(/page_access_token=[^&\s]+/gi, 'page_access_token=[REDACTED]')
    .replace(/access_token=[^&\s]+/gi, 'access_token=[REDACTED]');
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function asIdStr(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

function resolveCreds(pageId?: string, token?: string): { pageId: string; token: string } | null {
  const cfg = getPancakeConfig();
  const pid = pageId?.trim() || cfg.pageId;
  const tok = token?.trim() || cfg.token;
  if (!pid || !tok) return null;
  return { pageId: pid, token: tok };
}

async function fetchJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { ...init, signal: ctrl.signal });
    const raw = (await res.json().catch(() => ({}))) as unknown;
    const body = asObj(raw) ?? {};
    return { ok: res.ok, status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/** Extracts safe, token-free post fields; explicitly ignores `comment_paging`. */
function parseSafePost(rawPost: unknown): PancakePostDetail | null {
  const p = asObj(rawPost);
  const id = asIdStr(p?.id);
  if (!p || !id) return null;
  const attachments = asObj(p.attachments);
  const attList = Array.isArray(attachments?.data) ? attachments.data : [];
  const firstAtt = asObj(attList[0]);
  const target = asObj(attachments?.target) ?? asObj(firstAtt?.target);
  return {
    id,
    type: asStr(p.type),
    title: asStr(firstAtt?.title) || asStr(attachments?.title) || null,
    caption: asStr(p.message),
    imageUrl: asStr(firstAtt?.url) || asStr(asObj(firstAtt?.image_data)?.url) || null,
    permalinkUrl: asStr(target?.url) || asStr(p.link) || null,
    insertedAt: asStr(p.inserted_at) ? normalizePancakeTimestamp(asStr(p.inserted_at)) : null,
    commentCount: typeof p.comment_count === 'number' ? p.comment_count : null,
  };
}

function parseAdClickItem(raw: unknown): PancakeAdClick | null {
  const obj = asObj(raw);
  const adId = asIdStr(obj?.ad_id);
  if (!obj || !adId) return null;
  return {
    adId,
    postId: asIdStr(obj.post_id),
    insertedAt: normalizePancakeTimestamp(asStr(obj.inserted_at)),
    customTag: asStr(obj.custom_tag),
  };
}

function parseMessageText(msg: Record<string, unknown>): { text: string; attachmentUrl: string | null } {
  const rawList = Array.isArray(msg.attachments) ? msg.attachments : [];
  let firstHttpUrl: string | null = null;
  for (const item of rawList) {
    const att = asObj(item);
    const url = asStr(att?.url) || asStr(att?.file_url) || asStr(asObj(att?.payload)?.url);
    if (url && /^https?:\/\//i.test(url)) {
      firstHttpUrl = url;
      break;
    }
  }
  const orig = asStr(msg.original_message);
  const plain = orig || (asStr(msg.message) || '').replace(/<\/?[a-z][^>]*>/gi, ' ').replace(/\s+/g, ' ').trim();
  const attInfo = extractAttachmentInfo(msg.attachments, msg);
  if (attInfo.fallbackText === '[Sent a sticker]' && !plain) {
    return { text: '[Sent a sticker]', attachmentUrl: null };
  }
  const attachmentUrl = attInfo.imageUrl ?? firstHttpUrl;
  return {
    text: plain || attInfo.fallbackText || (attachmentUrl ? '[Sent an attachment]' : ''),
    attachmentUrl,
  };
}

/** Lists conversations from Pancake v2 API (`GET /pages/{page_id}/conversations`). */
export async function getPancakeConversations(params: {
  type?: string[];
  lastConversationId?: string;
  since?: number;
  until?: number;
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
} = {}): Promise<{ ok: boolean; conversations: PancakeConversationSummary[]; error?: string }> {
  const creds = resolveCreds(params.pageId, params.token);
  if (!creds) return { ok: false, conversations: [], error: 'Pancake API token or page ID is not configured.' };

  const qs = new URLSearchParams({ page_access_token: creds.token });
  if (params.lastConversationId) qs.set('last_conversation_id', params.lastConversationId);
  if (typeof params.since === 'number') qs.set('since', String(params.since));
  if (typeof params.until === 'number') qs.set('until', String(params.until));
  if (params.type?.length) {
    for (const t of params.type) qs.append('type', t);
  }

  const url = `${PANCAKE_API_V2_BASE}/pages/${encodeURIComponent(creds.pageId)}/conversations?${qs.toString()}`;
  try {
    const { ok, status, body } = await fetchJson(url, { method: 'GET' }, params.fetchImpl);
    if (!ok || body.success === false) {
      return { ok: false, conversations: [], error: scrubTokens(asStr(body.message) || `HTTP ${status}`) };
    }
    const rawList = Array.isArray(body.conversations) ? body.conversations : [];
    const conversations: PancakeConversationSummary[] = [];
    for (const raw of rawList) {
      const c = asObj(raw);
      const id = asIdStr(c?.id);
      if (!c || !id) continue;
      const fromObj = asObj(c.from);
      const fromId = asIdStr(fromObj?.id);
      const adIds = Array.isArray(c.ad_ids) ? c.ad_ids.map(asIdStr).filter((x): x is string => Boolean(x)) : [];
      const ads = Array.isArray(c.ads)
        ? c.ads.map(parseAdClickItem).filter((x): x is PancakeAdClick => Boolean(x))
        : [];
      conversations.push({
        id,
        type: asStr(c.type) || 'INBOX',
        pageId: asIdStr(c.page_id) || creds.pageId,
        postId: asIdStr(c.post_id),
        snippet: asStr(c.snippet),
        updatedAt: asStr(c.updated_at) ? normalizePancakeTimestamp(asStr(c.updated_at)) : null,
        insertedAt: asStr(c.inserted_at) ? normalizePancakeTimestamp(asStr(c.inserted_at)) : null,
        from: fromId ? { id: fromId, name: asStr(fromObj?.name) } : null,
        adIds,
        ads,
      });
    }
    return { ok: true, conversations };
  } catch (err) {
    return { ok: false, conversations: [], error: scrubTokens(err instanceof Error ? err.message : 'Request failed') };
  }
}

/** Fetches conversation messages, `ad_clicks`, `activities`, and safe `post` metadata. */
export async function getPancakeConversationMessages(params: {
  conversationId: string;
  currentCount?: number;
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<PancakeConversationMessagesResult> {
  const creds = resolveCreds(params.pageId, params.token);
  const empty: PancakeConversationMessagesResult = {
    ok: false,
    conversationId: params.conversationId,
    messages: [],
    adClicks: [],
    activities: [],
    commentCount: 0,
    lastCommentedAt: null,
    canInbox: false,
    post: null,
  };
  if (!creds) return { ...empty, error: 'Pancake API token or page ID is not configured.' };

  const qs = new URLSearchParams({ page_access_token: creds.token });
  if (typeof params.currentCount === 'number') qs.set('current_count', String(params.currentCount));
  const url = `${PANCAKE_API_V1_BASE}/pages/${encodeURIComponent(creds.pageId)}/conversations/${encodeURIComponent(params.conversationId)}/messages?${qs.toString()}`;

  try {
    const { ok, status, body } = await fetchJson(url, { method: 'GET' }, params.fetchImpl);
    if (!ok || body.success === false) {
      return { ...empty, error: scrubTokens(asStr(body.message) || `HTTP ${status}`) };
    }

    const messages: PancakeConversationMessageItem[] = [];
    for (const raw of Array.isArray(body.messages) ? body.messages : []) {
      const m = asObj(raw);
      const id = asIdStr(m?.id);
      const from = asObj(m?.from);
      const fromId = asIdStr(from?.id);
      if (!m || !id || !fromId) continue;
      const parsed = parseMessageText(m);
      messages.push({
        id,
        conversationId: asIdStr(m.conversation_id) || params.conversationId,
        fromId,
        fromName: asStr(from?.name),
        text: parsed.text,
        attachmentUrl: parsed.attachmentUrl,
        insertedAt: normalizePancakeTimestamp(asStr(m.inserted_at)),
        isRemoved: m.is_removed === true,
        isHidden: m.is_hidden === true,
        canReplyPrivately: m.can_reply_privately === true,
        privateReplyConversation:
          asIdStr(m.private_reply_conversation) ||
          asIdStr(asObj(m.private_reply_conversation)?.id),
        parentId: asIdStr(m.parent_id),
      });
    }

    const adClicks: PancakeAdClick[] = [];
    const adClicksObj = asObj(body.ad_clicks);
    if (adClicksObj) {
      for (const list of Object.values(adClicksObj)) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          const parsed = parseAdClickItem(item);
          if (parsed) adClicks.push(parsed);
        }
      }
    }
    adClicks.sort((a, b) => new Date(b.insertedAt).getTime() - new Date(a.insertedAt).getTime());

    const activities: PancakePostActivity[] = [];
    for (const raw of Array.isArray(body.activities) ? body.activities : []) {
      const a = asObj(raw);
      const postId = asIdStr(a?.post_id);
      if (!a || !postId) continue;
      const att = asObj(a.attachments);
      const firstAtt = Array.isArray(att?.data) ? asObj(att.data[0]) : null;
      const target = asObj(firstAtt?.target);
      activities.push({
        postId,
        source: asStr(a.source) || 'POST',
        message: asStr(a.message),
        insertedAt: normalizePancakeTimestamp(asStr(a.inserted_at)),
        imageUrl: asStr(firstAtt?.url),
        permalinkUrl: asStr(target?.url),
      });
    }

    return {
      ok: true,
      conversationId: asIdStr(body.conversation_id) || params.conversationId,
      messages,
      adClicks,
      activities,
      commentCount: typeof body.comment_count === 'number' ? body.comment_count : 0,
      lastCommentedAt:
        typeof body.last_commented_at === 'string' && body.last_commented_at
          ? normalizePancakeTimestamp(body.last_commented_at)
          : null,
      canInbox: body.can_inbox === true,
      post: parseSafePost(body.post),
    };
  } catch (err) {
    return { ...empty, error: scrubTokens(err instanceof Error ? err.message : 'Request failed') };
  }
}

/** Resolves up to 20 ad IDs per Pancake request (`GET /pages/{page_id}/ads`). */
export async function getPancakeAdsByIds(params: {
  adIds: string[];
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; ads: PancakeAdDetail[]; error?: string }> {
  const creds = resolveCreds(params.pageId, params.token);
  if (!creds) return { ok: false, ads: [], error: 'Pancake API token or page ID is not configured.' };
  const unique = Array.from(new Set(params.adIds.map((id) => id.trim()).filter(Boolean)));
  if (unique.length === 0) return { ok: true, ads: [] };

  const ads: PancakeAdDetail[] = [];
  try {
    for (let i = 0; i < unique.length; i += 20) {
      const batch = unique.slice(i, i + 20);
      const qs = new URLSearchParams({
        page_access_token: creds.token,
        ad_ids: batch.join(','),
      });
      const url = `${PANCAKE_API_V1_BASE}/pages/${encodeURIComponent(creds.pageId)}/ads?${qs.toString()}`;
      const { ok, status, body } = await fetchJson(url, { method: 'GET' }, params.fetchImpl);
      if (!ok || body.success === false) {
        return { ok: false, ads, error: scrubTokens(asStr(body.message) || `HTTP ${status}`) };
      }
      for (const raw of Array.isArray(body.data) ? body.data : []) {
        const d = asObj(raw);
        const id = asIdStr(d?.id);
        if (!d || !id) continue;
        ads.push({
          id,
          name: asStr(d.name),
          campaignId: asIdStr(d.campaign_id),
          campaignName: asStr(d.campaign_name),
          imageUrl: asStr(d.image_url),
        });
      }
    }
    return { ok: true, ads };
  } catch (err) {
    return { ok: false, ads, error: scrubTokens(err instanceof Error ? err.message : 'Request failed') };
  }
}

/** Fetches safe post details (`GET /pages/{page_id}/posts?post_ids=...`). Never exposes `comment_paging`. */
export async function getPancakePostsByIds(params: {
  postIds: string[];
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; posts: PancakePostDetail[]; error?: string }> {
  const creds = resolveCreds(params.pageId, params.token);
  if (!creds) return { ok: false, posts: [], error: 'Pancake API token or page ID is not configured.' };
  const unique = Array.from(new Set(params.postIds.map((id) => id.trim()).filter(Boolean)));
  if (unique.length === 0) return { ok: true, posts: [] };

  const posts: PancakePostDetail[] = [];
  try {
    for (let i = 0; i < unique.length; i += 20) {
      const batch = unique.slice(i, i + 20);
      const qs = new URLSearchParams({
        page_access_token: creds.token,
        post_ids: batch.join(','),
      });
      const url = `${PANCAKE_API_V1_BASE}/pages/${encodeURIComponent(creds.pageId)}/posts?${qs.toString()}`;
      const { ok, status, body } = await fetchJson(url, { method: 'GET' }, params.fetchImpl);
      if (!ok || body.success === false) {
        return { ok: false, posts, error: scrubTokens(asStr(body.message) || `HTTP ${status}`) };
      }
      for (const raw of Array.isArray(body.posts) ? body.posts : []) {
        const parsed = parseSafePost(raw);
        if (parsed) posts.push(parsed);
      }
    }
    return { ok: true, posts };
  } catch (err) {
    return { ok: false, posts, error: scrubTokens(err instanceof Error ? err.message : 'Request failed') };
  }
}

export { replyPancakeComment, sendPancakePrivateReply } from './pancake-comment-client';
