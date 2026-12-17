/**
 * Server-only Meta Graph API direct comment client via Supabase `facebook-webhook`.
 * Never import into client components.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { isDemoMode } from '@/lib/demo/demo-config';
import { summarizeMetaCommentScopes, type MetaCommentScopeSummary } from '@/lib/meta/meta-comment-rules';

async function readEdgeError(error: { message: string; context?: unknown }): Promise<string> {
  const ctx = error.context as Response | undefined;
  if (ctx && typeof ctx.clone === 'function') {
    try {
      const body = (await ctx.clone().json()) as { error?: string };
      if (body?.error) return body.error;
    } catch {
      // not JSON
    }
  }
  return error.message;
}

export async function syncMetaComments(
  supabase: SupabaseClient,
  opts: { postLimit?: number; commentLimit?: number; maxAgeHours?: number } = {}
): Promise<{
  ok: boolean;
  syncedCount: number;
  newCommentIds: string[];
  postsScanned: number;
  missingPermissions?: boolean;
  error?: string;
}> {
  if (isDemoMode()) {
    return { ok: false, syncedCount: 0, newCommentIds: [], postsScanned: 0, error: 'Blocked in Demo Mode' };
  }
  const { data, error } = await supabase.functions.invoke('facebook-webhook', {
    body: {
      action: 'sync_comments',
      postLimit: opts.postLimit ?? 10,
      commentLimit: opts.commentLimit ?? 20,
      maxAgeHours: opts.maxAgeHours ?? 168,
    },
  });
  if (error) {
    return {
      ok: false,
      syncedCount: 0,
      newCommentIds: [],
      postsScanned: 0,
      error: await readEdgeError(error),
    };
  }
  const payload = (data ?? {}) as {
    ok?: boolean;
    syncedCount?: number;
    newCommentIds?: string[];
    postsScanned?: number;
    missingPermissions?: boolean;
    error?: string;
  };
  return {
    ok: payload.ok !== false,
    syncedCount: payload.syncedCount ?? 0,
    newCommentIds: payload.newCommentIds ?? [],
    postsScanned: payload.postsScanned ?? 0,
    missingPermissions: payload.missingPermissions,
    error: payload.error,
  };
}

export async function replyMetaCommentDirect(
  supabase: SupabaseClient,
  params: { commentId: string; text: string }
): Promise<{ ok: boolean; replyId: string | null; error?: string }> {
  if (isDemoMode()) {
    return { ok: false, replyId: null, error: 'Blocked in Demo Mode' };
  }
  const { data, error } = await supabase.functions.invoke('facebook-webhook', {
    body: {
      action: 'reply_comment',
      commentId: params.commentId,
      text: params.text.trim(),
    },
  });
  if (error) {
    return { ok: false, replyId: null, error: await readEdgeError(error) };
  }
  const payload = (data ?? {}) as { ok?: boolean; replyId?: string | null; error?: string };
  return { ok: Boolean(payload.ok), replyId: payload.replyId ?? null, error: payload.error };
}

export async function sendMetaPrivateReplyDirect(
  supabase: SupabaseClient,
  params: { commentId: string; text: string }
): Promise<{ ok: boolean; messageId: string | null; recipientId: string | null; error?: string }> {
  if (isDemoMode()) {
    return { ok: false, messageId: null, recipientId: null, error: 'Blocked in Demo Mode' };
  }
  const { data, error } = await supabase.functions.invoke('facebook-webhook', {
    body: {
      action: 'private_reply_comment',
      commentId: params.commentId,
      text: params.text.trim(),
    },
  });
  if (error) {
    return { ok: false, messageId: null, recipientId: null, error: await readEdgeError(error) };
  }
  const payload = (data ?? {}) as {
    ok?: boolean;
    messageId?: string | null;
    recipientId?: string | null;
    error?: string;
  };
  return {
    ok: Boolean(payload.ok),
    messageId: payload.messageId ?? null,
    recipientId: payload.recipientId ?? null,
    error: payload.error,
  };
}

export async function setMetaCommentHiddenDirect(
  supabase: SupabaseClient,
  params: { commentId: string; isHidden: boolean }
): Promise<{ ok: boolean; isHidden: boolean; error?: string }> {
  if (isDemoMode()) {
    return { ok: false, isHidden: params.isHidden, error: 'Blocked in Demo Mode' };
  }
  const { data, error } = await supabase.functions.invoke('facebook-webhook', {
    body: {
      action: 'hide_comment',
      commentId: params.commentId,
      isHidden: params.isHidden,
    },
  });
  if (error) {
    return { ok: false, isHidden: params.isHidden, error: await readEdgeError(error) };
  }
  const payload = (data ?? {}) as { ok?: boolean; isHidden?: boolean; error?: string };
  return {
    ok: Boolean(payload.ok),
    isHidden: Boolean(payload.isHidden),
    error: payload.error,
  };
}

export async function checkMetaCommentAccess(
  supabase: SupabaseClient
): Promise<{
  ok: boolean;
  scopes: string[] | null;
  summary: MetaCommentScopeSummary;
  subscribedFields?: unknown;
  postsError?: string | null;
  error?: string;
}> {
  const { data, error } = await supabase.functions.invoke('facebook-webhook', {
    body: { action: 'comments_check' },
  });
  if (error) {
    return {
      ok: false,
      scopes: null,
      summary: summarizeMetaCommentScopes([]),
      error: await readEdgeError(error),
    };
  }
  const payload = (data ?? {}) as {
    scopes?: string[] | null;
    subscribed_fields?: unknown;
    posts_error?: string | null;
  };
  const scopes = Array.isArray(payload.scopes) ? payload.scopes : null;
  return {
    ok: true,
    scopes,
    summary: summarizeMetaCommentScopes(scopes),
    subscribedFields: payload.subscribed_fields,
    postsError: payload.posts_error ?? null,
  };
}
