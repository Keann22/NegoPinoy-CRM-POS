import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessengerDeliveryStatus } from '@/types';
import { getPancakeConfig, sendPancakeInboxText } from '@/lib/services/pancake/pancake-client';

/** Meta's 24-hour standard messaging window with a 30-minute safety buffer for automated replies. */
export const META_AUTO_WINDOW_MS = 23.5 * 60 * 60 * 1000;

async function readEdgeFunctionError(error: { message: string; context?: unknown }): Promise<string> {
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

export function getMessengerDeliveryStatus(): MessengerDeliveryStatus {
  const cfg = getPancakeConfig();
  return {
    channel: cfg.configured ? 'pancake' : 'meta',
    pancakeConfigured: cfg.configured,
    pancakePageId: cfg.pageId,
    webhookSecretConfigured: Boolean(process.env.PANCAKE_WEBHOOK_SECRET?.trim()),
  };
}

/**
 * Unified server-side Messenger sender.
 * Uses Pancake Public API v1 when configured; falls back to Meta `facebook-webhook` otherwise.
 * Enforces Meta's 24-hour messaging window for all automated (`isAutomated: true`) replies and
 * never attaches `HUMAN_AGENT` tags to bot messages.
 */
export async function sendMessengerReply(
  supabase: SupabaseClient,
  params: {
    psid: string;
    text: string;
    isAutomated: boolean;
    lastCustomerMsgAt?: string | null;
    nowMs?: number;
    pancakeSender?: typeof sendPancakeInboxText;
  }
): Promise<{
  ok: boolean;
  channel: 'pancake' | 'meta';
  messageId: string | null;
  error?: string;
  messageCode?: string;
}> {
  const cfg = getPancakeConfig();
  const usePancake = cfg.configured || Boolean(params.pancakeSender);
  const channel: 'pancake' | 'meta' = usePancake ? 'pancake' : 'meta';

  if (params.isAutomated) {
    const lastMs = params.lastCustomerMsgAt ? new Date(params.lastCustomerMsgAt).getTime() : NaN;
    const nowMs = params.nowMs ?? Date.now();
    if (!Number.isFinite(lastMs) || nowMs - lastMs > META_AUTO_WINDOW_MS) {
      return {
        ok: false,
        channel,
        messageId: null,
        error: 'Blocked by Meta 24-hour messaging window for automated replies.',
      };
    }
  }

  if (usePancake) {
    const sender = params.pancakeSender ?? sendPancakeInboxText;
    const res = await sender({ psid: params.psid, text: params.text });
    return {
      ok: res.ok,
      channel: 'pancake',
      messageId: res.messageId,
      error: res.error,
      messageCode: res.messageCode,
    };
  }

  const { data, error } = await supabase.functions.invoke('facebook-webhook', {
    body: {
      action: 'send_reply',
      psid: params.psid,
      text: params.text,
      isAutomated: params.isAutomated,
    },
  });
  if (error) {
    return {
      ok: false,
      channel: 'meta',
      messageId: null,
      error: await readEdgeFunctionError(error),
    };
  }
  const fbMid = (data as { fbData?: { message_id?: string } } | null)?.fbData?.message_id ?? null;
  return { ok: true, channel: 'meta', messageId: fbMid };
}

/**
 * Meta Graph API image-attachment fallback when Pancake is not configured.
 * Enforces the same 23.5h window as `sendMessengerReply` for automated replies.
 */
export async function sendMessengerImage(
  supabase: SupabaseClient,
  params: {
    psid: string;
    imageUrl: string;
    isAutomated: boolean;
    lastCustomerMsgAt?: string | null;
    nowMs?: number;
  }
): Promise<{
  ok: boolean;
  channel: 'meta';
  messageId: string | null;
  error?: string;
}> {
  if (params.isAutomated) {
    const lastMs = params.lastCustomerMsgAt ? new Date(params.lastCustomerMsgAt).getTime() : NaN;
    const nowMs = params.nowMs ?? Date.now();
    if (!Number.isFinite(lastMs) || nowMs - lastMs > META_AUTO_WINDOW_MS) {
      return {
        ok: false,
        channel: 'meta',
        messageId: null,
        error: 'Blocked by Meta 24-hour messaging window for automated photo replies.',
      };
    }
  }

  const { data, error } = await supabase.functions.invoke('facebook-webhook', {
    body: {
      action: 'send_image',
      psid: params.psid,
      imageUrl: params.imageUrl,
      isAutomated: params.isAutomated,
    },
  });
  if (error) {
    return {
      ok: false,
      channel: 'meta',
      messageId: null,
      error: await readEdgeFunctionError(error),
    };
  }
  const fbMid = (data as { fbData?: { message_id?: string } } | null)?.fbData?.message_id ?? null;
  return { ok: true, channel: 'meta', messageId: fbMid };
}
