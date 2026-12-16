/**
 * Server-only Pancake (`pages.fm`) comment reply & private-reply sender.
 * Never import into client components.
 */
import type { PancakeSendResult } from './pancake-client';
import { getPancakeConfig, PANCAKE_API_V1_BASE } from './pancake-client';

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

async function postPancakeCommentAction(
  url: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<PancakeSendResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const raw = (await res.json().catch(() => ({}))) as unknown;
    const body = asObj(raw) ?? {};
    const mid = asIdStr(body.id) ?? asIdStr(body.message_id) ?? asIdStr(asObj(body.data)?.id);
    if (!res.ok || body.success !== true) {
      return {
        ok: false,
        messageId: null,
        messageCode: asStr(body.message_code) ?? undefined,
        error: scrubTokens(asStr(body.message) || asStr(body.message_code) || `HTTP ${res.status}`),
      };
    }
    return { ok: true, messageId: mid };
  } catch (err) {
    return { ok: false, messageId: null, error: scrubTokens(err instanceof Error ? err.message : 'Comment action failed') };
  } finally {
    clearTimeout(timer);
  }
}

/** Sends a public comment reply via Pancake (`action: "reply_comment"`). */
export async function replyPancakeComment(params: {
  conversationId: string;
  messageId: string;
  text: string;
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<PancakeSendResult> {
  const cleanText = params.text.trim();
  if (!params.conversationId.trim() || !params.messageId.trim() || !cleanText) {
    return { ok: false, messageId: null, error: 'conversationId, messageId, and text are required.' };
  }
  const cfg = getPancakeConfig();
  const pageId = params.pageId?.trim() || cfg.pageId;
  const token = params.token?.trim() || cfg.token;
  if (!pageId || !token) {
    return { ok: false, messageId: null, error: 'Pancake API token or page ID is not configured.' };
  }
  const url = `${PANCAKE_API_V1_BASE}/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(params.conversationId)}/messages?page_access_token=${encodeURIComponent(token)}`;
  return postPancakeCommentAction(
    url,
    { action: 'reply_comment', message_id: params.messageId, message: cleanText },
    params.fetchImpl
  );
}

/** Sends a Private Reply to Messenger from a comment (`action: "private_replies"`, valid up to 7 days). */
export async function sendPancakePrivateReply(params: {
  conversationId: string;
  postId: string;
  messageId: string;
  fromId: string;
  text: string;
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<PancakeSendResult> {
  const cleanText = params.text.trim();
  if (!params.conversationId.trim() || !params.postId.trim() || !params.messageId.trim() || !params.fromId.trim() || !cleanText) {
    return { ok: false, messageId: null, error: 'conversationId, postId, messageId, fromId, and text are required.' };
  }
  const cfg = getPancakeConfig();
  const pageId = params.pageId?.trim() || cfg.pageId;
  const token = params.token?.trim() || cfg.token;
  if (!pageId || !token) {
    return { ok: false, messageId: null, error: 'Pancake API token or page ID is not configured.' };
  }
  const url = `${PANCAKE_API_V1_BASE}/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(params.conversationId)}/messages?page_access_token=${encodeURIComponent(token)}`;
  return postPancakeCommentAction(
    url,
    {
      action: 'private_replies',
      post_id: params.postId,
      message_id: params.messageId,
      from_id: params.fromId,
      message: cleanText,
    },
    params.fetchImpl
  );
}
