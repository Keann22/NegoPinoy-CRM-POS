import type { SupabaseClient } from '@supabase/supabase-js';
import {
  normalizePancakeTimestamp,
  parsePancakeMessagingWebhook,
  verifyPancakeWebhookSecret,
  type PancakeParseResult,
  type ParsedPancakeMessage,
} from './pancake-webhook-parser';

export {
  normalizePancakeTimestamp,
  parsePancakeMessagingWebhook,
  verifyPancakeWebhookSecret,
  type PancakeParseResult,
  type ParsedPancakeMessage,
};

async function ensureChatCustomer(
  supabase: SupabaseClient,
  psid: string,
  fullName: string | null
): Promise<void> {
  const { data: existing } = await supabase
    .from('customers')
    .select('id, full_name')
    .eq('psid', psid)
    .maybeSingle();

  if (!existing) {
    const { error } = await supabase
      .from('customers')
      .upsert(fullName ? { psid, full_name: fullName } : { psid }, {
        onConflict: 'psid',
        ignoreDuplicates: true,
      });
    if (error) throw error;
    return;
  }

  const curr = String(existing.full_name || '').trim();
  if (fullName && (!curr || curr.startsWith('Customer-'))) {
    await supabase.from('customers').update({ full_name: fullName }).eq('id', existing.id);
  }
}

function isAttachmentPlaceholder(text: string): boolean {
  return (
    text === '[Sent a photo]' ||
    text === '[Sent a sticker]' ||
    text.startsWith('[Sent an attachment:')
  );
}

async function saveAdReferralIfNew(
  supabase: SupabaseClient,
  psid: string,
  referral: NonNullable<ParsedPancakeMessage['adReferral']>
): Promise<void> {
  const dayAgoIso = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: recentRefs } = await supabase
    .from('messenger_ad_referrals')
    .select('id, ad_id, ad_title, photo_url')
    .eq('customer_psid', psid)
    .gte('created_at', dayAgoIso)
    .order('created_at', { ascending: false })
    .limit(1);

  const prev = recentRefs?.[0];
  if (prev) {
    const sameAdId = Boolean(referral.adId && prev.ad_id === referral.adId);
    const sameFallback =
      !referral.adId && prev.ad_title === referral.adTitle && prev.photo_url === referral.photoUrl;
    if (sameAdId || sameFallback) return;
  }

  const { error: refErr } = await supabase.from('messenger_ad_referrals').insert({
    customer_psid: psid,
    event_kind: 'message',
    ad_title: referral.adTitle,
    photo_url: referral.photoUrl,
    ad_id: referral.adId,
    source: 'pancake_webhook',
    raw: referral.raw,
  });
  if (refErr) {
    console.warn('[PancakeWebhook] Ad referral insert warning:', refErr.message);
  }
}

/**
 * Ingests a Pancake `messaging` webhook event into `conversation_logs` with echo-safe `fb_mid` deduplication
 * so bot/staff replies sent from NegoPinoy CRM are never duplicated or stripped of `sent_by_bot: true`.
 */
export async function ingestPancakeWebhookEvent(
  supabase: SupabaseClient,
  payload: unknown
): Promise<{
  status: 'ignored' | 'duplicate' | 'ingested';
  reason?: string;
  psid?: string;
  senderType?: 'customer' | 'agent';
  messageId?: string;
  createdAt?: string;
  shouldTriggerScan: boolean;
}> {
  const parsed = parsePancakeMessagingWebhook(payload);
  if (parsed.ignored) {
    return { status: 'ignored', reason: parsed.reason, shouldTriggerScan: false };
  }

  const m = parsed.message;
  const { data: existing } = await supabase
    .from('conversation_logs')
    .select('id')
    .eq('customer_psid', m.psid)
    .eq('metadata->>fb_mid', m.messageId)
    .limit(1);

  if (existing && existing.length > 0) {
    return {
      status: 'duplicate',
      psid: m.psid,
      senderType: m.senderType,
      messageId: m.messageId,
      shouldTriggerScan: false,
    };
  }

  const msgMs = new Date(m.createdAt).getTime();
  const windowStart = new Date(msgMs - 45_000).toISOString();
  const windowEnd = new Date(msgMs + 45_000).toISOString();

  if (m.senderType === 'agent') {
    const { data: recentAgent } = await supabase
      .from('conversation_logs')
      .select('id, metadata')
      .eq('customer_psid', m.psid)
      .eq('sender_type', 'agent')
      .eq('message_text', m.text)
      .gte('created_at', windowStart)
      .lte('created_at', windowEnd)
      .limit(5);
    const hasCrossSourceEcho = (recentAgent || []).some((row) => {
      const meta = (row.metadata as Record<string, unknown> | null) ?? null;
      return meta?.source !== 'pancake_webhook' && meta?.delivery !== 'failed';
    });
    if (hasCrossSourceEcho) {
      return {
        status: 'duplicate',
        psid: m.psid,
        senderType: m.senderType,
        messageId: m.messageId,
        shouldTriggerScan: false,
      };
    }
  } else if (!isAttachmentPlaceholder(m.text)) {
    const { data: recentCust } = await supabase
      .from('conversation_logs')
      .select('id, metadata')
      .eq('customer_psid', m.psid)
      .eq('sender_type', 'customer')
      .eq('message_text', m.text)
      .gte('created_at', windowStart)
      .lte('created_at', windowEnd)
      .limit(5);
    const hasOtherSource = (recentCust || []).some(
      (row) => (row.metadata as Record<string, unknown> | null)?.source !== 'pancake_webhook'
    );
    if (hasOtherSource) {
      return {
        status: 'duplicate',
        psid: m.psid,
        senderType: m.senderType,
        messageId: m.messageId,
        shouldTriggerScan: false,
      };
    }
  }

  await ensureChatCustomer(supabase, m.psid, m.customerName);

  const { error: insErr } = await supabase.from('conversation_logs').insert({
    customer_psid: m.psid,
    customer_name: m.customerName,
    message_text: m.text,
    sender_type: m.senderType,
    created_at: m.createdAt,
    metadata: {
      fb_mid: m.messageId,
      source: 'pancake_webhook',
      pancake_conversation_id: m.conversationId,
      ...(m.imageUrl ? { image_url: m.imageUrl } : {}),
    },
  });

  if (insErr) {
    if (insErr.code === '23505') {
      return {
        status: 'duplicate',
        psid: m.psid,
        senderType: m.senderType,
        messageId: m.messageId,
        shouldTriggerScan: false,
      };
    }
    throw insErr;
  }

  if (
    m.senderType === 'customer' &&
    m.adReferral &&
    (m.adReferral.adTitle || m.adReferral.photoUrl || m.adReferral.adId)
  ) {
    await saveAdReferralIfNew(supabase, m.psid, m.adReferral);
  }

  return {
    status: 'ingested',
    psid: m.psid,
    senderType: m.senderType,
    messageId: m.messageId,
    createdAt: m.createdAt,
    shouldTriggerScan: m.senderType === 'customer',
  };
}
