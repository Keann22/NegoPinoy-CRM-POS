/**
 * Server-only Pancake (`pages.fm`) Public API v1 client.
 * Reads credentials strictly from server env vars (`PANCAKE_PAGE_ACCESS_TOKEN`, `PANCAKE_PAGE_ID`).
 * Never import this file into client components.
 */

import { isDemoMode } from '@/lib/demo/demo-config';

export const PANCAKE_API_V1_BASE = 'https://pages.fm/api/public_api/v1';
export const PANCAKE_MAX_IMAGE_BYTES = 500 * 1024;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const REQUEST_TIMEOUT_MS = 15_000;

export interface PancakeConfig {
  configured: boolean;
  token: string | null;
  pageId: string | null;
}

export interface PancakeSendResult {
  ok: boolean;
  messageId: string | null;
  error?: string;
  messageCode?: string;
}

export interface PancakeUploadResult {
  ok: boolean;
  contentId: string | null;
  error?: string;
}

/** Extracts `page_id` from the JWT payload segment of a Pancake `page_access_token` without verifying signature. */
export function extractPageIdFromPancakeToken(token: string | null | undefined): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const jsonStr = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(jsonStr) as Record<string, unknown>;
    const rawId = payload.page_id ?? payload.pid ?? payload.id;
    if (typeof rawId === 'string' && rawId.trim()) return rawId.trim();
    if (typeof rawId === 'number' && Number.isFinite(rawId)) return String(rawId);
    return null;
  } catch {
    return null;
  }
}

export function getPancakeConfig(): PancakeConfig {
  if (isDemoMode()) {
    return { configured: false, token: null, pageId: null };
  }
  const token = process.env.PANCAKE_PAGE_ACCESS_TOKEN?.trim() || null;
  const pageId = process.env.PANCAKE_PAGE_ID?.trim() || extractPageIdFromPancakeToken(token);
  return {
    configured: Boolean(token && pageId),
    token,
    pageId,
  };
}

/** Pancake conversation IDs for Facebook Messenger follow `{page_id}_{psid}`. */
export function pancakeConversationId(pageId: string, psid: string): string {
  const cleanPage = pageId.trim();
  const cleanPsid = psid.trim();
  if (!cleanPage || !cleanPsid) return cleanPsid;
  return cleanPsid.startsWith(`${cleanPage}_`) ? cleanPsid : `${cleanPage}_${cleanPsid}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function scrubTokenFromError(msg: string): string {
  return msg.replace(/page_access_token=[^&\s]+/gi, 'page_access_token=[REDACTED]');
}

type RetryMode = 'rate_limit_only' | 'idempotent';

function resolveRetryDelayMs(res: Response | null, attempt: number): number {
  const backoffs = [600, 1500];
  if (res && res.status === 429) {
    const rawRetryAfter = res.headers.get('retry-after');
    const sec = rawRetryAfter ? Number(rawRetryAfter) : NaN;
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(sec * 1000, 5000);
    }
  }
  return backoffs[attempt] ?? 1500;
}

async function fetchWithRetry(
  url: string,
  init: RequestInit | (() => RequestInit),
  fetchImpl: typeof fetch = fetch,
  retryMode: RetryMode = 'rate_limit_only'
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const reqInit = typeof init === 'function' ? init() : init;
      const res = await fetchImpl(url, { ...reqInit, signal: ctrl.signal });
      const shouldRetry =
        retryMode === 'idempotent' ? RETRYABLE_STATUS.has(res.status) : res.status === 429;
      if (!shouldRetry || attempt === 2) {
        return res;
      }
      clearTimeout(timer);
      await res.body?.cancel().catch(() => undefined);
      await sleep(resolveRetryDelayMs(res, attempt));
      continue;
    } catch (err) {
      lastErr = err;
      if (retryMode !== 'idempotent' || attempt === 2) throw err;
    } finally {
      clearTimeout(timer);
    }
    await sleep(resolveRetryDelayMs(null, attempt));
  }
  throw lastErr instanceof Error ? lastErr : new Error('Pancake API request failed.');
}

/**
 * Sends a text-only inbox reply via Pancake Public API v1.
 * Note: `message` and `content_ids` are mutually exclusive in Pancake's API (sending both returns 500).
 * Always checks `body.success === true` because Pancake can return HTTP 200 with `success: false`.
 */
export async function sendPancakeInboxText(params: {
  psid: string;
  text: string;
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<PancakeSendResult> {
  const cleanText = params.text.trim();
  if (!params.psid.trim() || !cleanText) {
    return { ok: false, messageId: null, error: 'psid and text are required.' };
  }
  const cfg = getPancakeConfig();
  const pageId = params.pageId?.trim() || cfg.pageId;
  const token = params.token?.trim() || cfg.token;
  if (!pageId || !token) {
    return { ok: false, messageId: null, error: 'Pancake API token or page ID is not configured.' };
  }

  const convId = pancakeConversationId(pageId, params.psid);
  const url = `${PANCAKE_API_V1_BASE}/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(convId)}/messages?page_access_token=${encodeURIComponent(token)}`;

  try {
    const res = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reply_inbox', message: cleanText }),
      },
      params.fetchImpl,
      'rate_limit_only'
    );
    const body = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      id?: string;
      message_id?: string;
      data?: { id?: string };
      message?: string;
      message_code?: string;
    };
    const rawMessageId = body.id ?? body.message_id ?? body.data?.id;
    if (!res.ok || body.success !== true) {
      const rawErr = body.message || body.message_code || `Pancake send failed (HTTP ${res.status})`;
      return {
        ok: false,
        messageId: null,
        messageCode: body.message_code ? String(body.message_code) : undefined,
        error: scrubTokenFromError(rawErr),
      };
    }
    return { ok: true, messageId: rawMessageId ? String(rawMessageId) : null };
  } catch (err) {
    return {
      ok: false,
      messageId: null,
      error: scrubTokenFromError(err instanceof Error ? err.message : 'Pancake request error'),
    };
  }
}

/** Uploads an image/file to Pancake (`upload_contents`) and returns its `content_id`. */
export async function uploadPancakeMedia(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<PancakeUploadResult> {
  if (params.buffer.byteLength === 0 || !params.filename.trim()) {
    return { ok: false, contentId: null, error: 'Non-empty file buffer and filename are required.' };
  }
  if (params.mimeType.startsWith('image/') && params.buffer.byteLength > PANCAKE_MAX_IMAGE_BYTES) {
    return { ok: false, contentId: null, error: 'Image exceeds Pancake 500 KB upload limit.' };
  }
  const cfg = getPancakeConfig();
  const pageId = params.pageId?.trim() || cfg.pageId;
  const token = params.token?.trim() || cfg.token;
  if (!pageId || !token) {
    return { ok: false, contentId: null, error: 'Pancake API token or page ID is not configured.' };
  }

  const url = `${PANCAKE_API_V1_BASE}/pages/${encodeURIComponent(pageId)}/upload_contents?page_access_token=${encodeURIComponent(token)}`;
  const buildInit = (): RequestInit => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }), params.filename);
    return { method: 'POST', body: form };
  };

  try {
    const res = await fetchWithRetry(url, buildInit, params.fetchImpl, 'idempotent');
    const body = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      id?: string;
      message?: string;
    };
    if (!res.ok || body.success !== true || !body.id) {
      return {
        ok: false,
        contentId: null,
        error: scrubTokenFromError(body.message || `Pancake media upload failed (HTTP ${res.status})`),
      };
    }
    return { ok: true, contentId: String(body.id) };
  } catch (err) {
    return {
      ok: false,
      contentId: null,
      error: scrubTokenFromError(err instanceof Error ? err.message : 'Upload error'),
    };
  }
}

/** Sends uploaded media `content_ids` (up to 30 on Facebook) in a separate `reply_inbox` call. */
export async function sendPancakeInboxMedia(params: {
  psid: string;
  contentIds: string[];
  pageId?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<PancakeSendResult> {
  if (!params.psid.trim()) {
    return { ok: false, messageId: null, error: 'psid is required.' };
  }
  const cfg = getPancakeConfig();
  const pageId = params.pageId?.trim() || cfg.pageId;
  const token = params.token?.trim() || cfg.token;
  if (!pageId || !token) {
    return { ok: false, messageId: null, error: 'Pancake API token or page ID is not configured.' };
  }
  const ids = params.contentIds.filter(Boolean).slice(0, 30);
  if (ids.length === 0) {
    return { ok: false, messageId: null, error: 'No contentIds provided.' };
  }

  const convId = pancakeConversationId(pageId, params.psid);
  const url = `${PANCAKE_API_V1_BASE}/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(convId)}/messages?page_access_token=${encodeURIComponent(token)}`;

  try {
    const res = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reply_inbox', content_ids: ids }),
      },
      params.fetchImpl,
      'rate_limit_only'
    );
    const body = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      id?: string;
      message_id?: string;
      data?: { id?: string };
      message?: string;
      message_code?: string;
    };
    const rawMessageId = body.id ?? body.message_id ?? body.data?.id;
    if (!res.ok || body.success !== true) {
      const rawErr = body.message || body.message_code || `Pancake media send failed (HTTP ${res.status})`;
      return {
        ok: false,
        messageId: null,
        messageCode: body.message_code ? String(body.message_code) : undefined,
        error: scrubTokenFromError(rawErr),
      };
    }
    return { ok: true, messageId: rawMessageId ? String(rawMessageId) : null };
  } catch (err) {
    return {
      ok: false,
      messageId: null,
      error: scrubTokenFromError(err instanceof Error ? err.message : 'Media send error'),
    };
  }
}
