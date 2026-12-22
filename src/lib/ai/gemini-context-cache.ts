import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export const EXPLICIT_CACHE_MIN_CHARS = 7000;
export const EXPLICIT_CACHE_TTL_SECONDS = 3600;
export const EXPLICIT_CACHE_SAFETY_BUFFER_MS = 3 * 60_000;

const CREATE_FAILURE_COOLDOWN_MS = 5 * 60_000;
const CREATE_TIMEOUT_MS = 8_000;

interface CacheEntry {
  cacheName: string;
  expiresAtMs: number;
}

const memCache = new Map<string, CacheEntry>();
const failureCooldown = new Map<string, number>();
const inFlightCreates = new Map<string, Promise<string | null>>();

export function isExplicitContextCacheEnabled(): boolean {
  return process.env.GEMINI_EXPLICIT_CACHE_ENABLED !== 'false';
}

export function hashStaticPrompt(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function makeMemKey(cacheKey: string, model: string, contentHash: string): string {
  return `${cacheKey}:${model}:${contentHash}`;
}

/**
 * Gemini v1beta `cachedContents` requires non-empty `contents` alongside `systemInstruction`.
 */
export function buildExplicitCacheCreateBody(params: {
  model: string;
  displayName: string;
  systemHeader?: string;
  staticPromptText: string;
  ttlSeconds?: number;
}): Record<string, unknown> {
  const modelName = params.model.startsWith('models/') ? params.model : `models/${params.model}`;
  return {
    model: modelName,
    displayName: params.displayName,
    systemInstruction: { parts: [{ text: params.staticPromptText }] },
    contents: [
      { role: 'user', parts: [{ text: 'Initialize session according to system instructions.' }] },
      { role: 'model', parts: [{ text: '{"status":"ready"}' }] },
    ],
    ttl: `${params.ttlSeconds ?? EXPLICIT_CACHE_TTL_SECONDS}s`,
  };
}

/**
 * Gemini rejects specifying both `cachedContent` and `systemInstruction` on `generateContent`.
 */
export function buildGenerateContentBody(params: {
  cachedContentName: string | null;
  systemInstruction: string;
  parts: Array<Record<string, unknown>>;
  generationConfig: Record<string, unknown>;
}): Record<string, unknown> {
  if (params.cachedContentName) {
    return {
      cachedContent: params.cachedContentName,
      contents: [{ role: 'user', parts: params.parts }],
      generationConfig: params.generationConfig,
    };
  }
  return {
    systemInstruction: { parts: [{ text: params.systemInstruction }] },
    contents: [{ role: 'user', parts: params.parts }],
    generationConfig: params.generationConfig,
  };
}

export function isCachedContentError(status: number, errBody: string): boolean {
  return (status === 400 || status === 403 || status === 404) && /cached.?content|cachedContents/i.test(errBody);
}

export async function getOrCreateExplicitCache(params: {
  supabase?: SupabaseClient;
  apiKey: string;
  cacheKey: string;
  model: string;
  systemHeader?: string;
  staticPromptText: string;
  ttlSeconds?: number;
  fetchFn?: typeof fetch;
}): Promise<string | null> {
  if (!isExplicitContextCacheEnabled()) return null;
  if (params.staticPromptText.length < EXPLICIT_CACHE_MIN_CHARS) return null;

  const contentHash = hashStaticPrompt(`v2:${params.staticPromptText}`);
  const memKey = makeMemKey(params.cacheKey, params.model, contentHash);
  const nowMs = Date.now();

  const cooldownUntil = failureCooldown.get(memKey);
  if (cooldownUntil && cooldownUntil > nowMs) return null;

  const existingMem = memCache.get(memKey);
  if (existingMem && existingMem.expiresAtMs - nowMs > EXPLICIT_CACHE_SAFETY_BUFFER_MS) {
    return existingMem.cacheName;
  }

  const inFlight = inFlightCreates.get(memKey);
  if (inFlight) return inFlight;

  const promise = (async (): Promise<string | null> => {
    // 1. Check shared Supabase metadata table across serverless instances
    if (params.supabase) {
      try {
        const minExpiresIso = new Date(Date.now() + EXPLICIT_CACHE_SAFETY_BUFFER_MS).toISOString();
        const { data, error: selectErr } = await params.supabase
          .from('gemini_context_caches')
          .select('cache_name, expires_at')
          .eq('cache_key', params.cacheKey)
          .eq('model', params.model)
          .eq('content_hash', contentHash)
          .gt('expires_at', minExpiresIso)
          .maybeSingle();

        if (selectErr) {
          console.warn('[GeminiExplicitCache] DB lookup failed:', selectErr.message);
        } else if (data?.cache_name && data?.expires_at) {
          const expiresAtMs = Date.parse(String(data.expires_at));
          if (Number.isFinite(expiresAtMs) && expiresAtMs - Date.now() > EXPLICIT_CACHE_SAFETY_BUFFER_MS) {
            memCache.set(memKey, { cacheName: String(data.cache_name), expiresAtMs });
            return String(data.cache_name);
          }
        }
      } catch (err) {
        console.warn('[GeminiExplicitCache] DB lookup failed:', err instanceof Error ? err.message : String(err));
      }
    }

    // 2. Create a new explicit cache in Gemini v1beta
    const ttlSeconds = params.ttlSeconds ?? EXPLICIT_CACHE_TTL_SECONDS;
    const fetchImpl = params.fetchFn ?? fetch;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CREATE_TIMEOUT_MS);
    try {
      const res = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/cachedContents?key=${params.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify(
            buildExplicitCacheCreateBody({
              model: params.model,
              displayName: `${params.cacheKey}-${contentHash.slice(0, 8)}`,
              systemHeader: params.systemHeader,
              staticPromptText: params.staticPromptText,
              ttlSeconds,
            })
          ),
        }
      );

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[GeminiExplicitCache] create failed (${res.status}) for ${params.cacheKey}: ${errBody.slice(0, 180)}`);
        if (res.status === 400 || res.status === 403 || res.status === 429) {
          failureCooldown.set(memKey, Date.now() + CREATE_FAILURE_COOLDOWN_MS);
        }
        return null;
      }

      const json = (await res.json()) as {
        name?: string;
        expireTime?: string;
        usageMetadata?: { totalTokenCount?: number };
      };
      const cacheName = typeof json?.name === 'string' && json.name.trim() ? json.name.trim() : null;
      if (!cacheName) return null;

      const parsedExp = json.expireTime ? Date.parse(json.expireTime) : NaN;
      const expiresAtMs = Number.isFinite(parsedExp) ? parsedExp : Date.now() + ttlSeconds * 1000;
      const tokenCount =
        typeof json.usageMetadata?.totalTokenCount === 'number' ? json.usageMetadata.totalTokenCount : null;

      memCache.set(memKey, { cacheName, expiresAtMs });
      failureCooldown.delete(memKey);

      if (params.supabase) {
        try {
          const { error: upsertErr } = await params.supabase.from('gemini_context_caches').upsert(
            {
              cache_key: params.cacheKey,
              model: params.model,
              content_hash: contentHash,
              cache_name: cacheName,
              token_count: tokenCount,
              expires_at: new Date(expiresAtMs).toISOString(),
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'cache_key,model,content_hash' }
          );
          if (upsertErr) {
            console.warn('[GeminiExplicitCache] DB upsert failed:', upsertErr.message);
          } else {
            const { error: pruneErr } = await params.supabase
              .from('gemini_context_caches')
              .delete()
              .lt('expires_at', new Date().toISOString());
            if (pruneErr) {
              console.warn('[GeminiExplicitCache] DB prune failed:', pruneErr.message);
            }
          }
        } catch (upsertErr) {
          console.warn(
            '[GeminiExplicitCache] DB upsert failed:',
            upsertErr instanceof Error ? upsertErr.message : String(upsertErr)
          );
        }
      }

      console.info(
        `[GeminiExplicitCache] created ${params.cacheKey} (${params.model}): ${cacheName}, tokens=${tokenCount ?? 'unknown'}, ttl=${ttlSeconds}s`
      );
      return cacheName;
    } catch (err) {
      console.warn(`[GeminiExplicitCache] create error for ${params.cacheKey}:`, err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();

  inFlightCreates.set(memKey, promise);
  try {
    return await promise;
  } finally {
    inFlightCreates.delete(memKey);
  }
}

export async function invalidateExplicitCache(params: {
  supabase?: SupabaseClient;
  cacheKey: string;
  model: string;
  systemHeader?: string;
  staticPromptText: string;
}): Promise<void> {
  const contentHash = hashStaticPrompt(`v2:${params.staticPromptText}`);
  const memKey = makeMemKey(params.cacheKey, params.model, contentHash);
  memCache.delete(memKey);
  if (!params.supabase) return;
  try {
    const { error: deleteErr } = await params.supabase
      .from('gemini_context_caches')
      .delete()
      .eq('cache_key', params.cacheKey)
      .eq('model', params.model)
      .eq('content_hash', contentHash);
    if (deleteErr) {
      console.warn('[GeminiExplicitCache] DB delete failed:', deleteErr.message);
    }
  } catch (err) {
    console.warn('[GeminiExplicitCache] DB delete failed:', err instanceof Error ? err.message : String(err));
  }
}

export function clearExplicitCacheMemoryForTests(): void {
  memCache.clear();
  failureCooldown.clear();
  inFlightCreates.clear();
}
