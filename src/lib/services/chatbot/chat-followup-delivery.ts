import type { SupabaseClient } from '@supabase/supabase-js';
import { PANCAKE_MAX_IMAGE_BYTES } from '@/lib/services/pancake/pancake-client';

export function normalizeFollowupCompareText(text: string | null | undefined): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function isAmbiguousDeliveryError(err: string | undefined): boolean {
  if (!err) return false;
  return /HTTP 5\d\d|timed? ?out|abort|fetch failed|network|econnreset/i.test(err);
}

export async function fetchImageUnderPancakeLimit(
  rawUrl: string
): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
  if (!rawUrl.startsWith('https://')) return null;

  const tryFetch = async (url: string) => {
    if (!url.startsWith('https://')) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
      if (!mimeType.startsWith('image/')) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > PANCAKE_MAX_IMAGE_BYTES) return null;
      const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
      return { buffer: buf, filename: `followup-pick.${ext}`, mimeType };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const direct = await tryFetch(rawUrl);
  if (direct) return direct;

  if (rawUrl.includes('/storage/v1/object/public/')) {
    const resized = rawUrl.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/');
    const sep = resized.includes('?') ? '&' : '?';
    return tryFetch(`${resized}${sep}width=800&quality=75`);
  }
  return null;
}

export async function saveFollowupSentLogRow(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string | null;
    text: string;
    isAuto: boolean;
    followupId: string;
    stage: number;
    recommendedProductId: string | null;
    photoSent: boolean;
    isPhotoLog?: boolean;
    imageUrl?: string | null;
    fbMid: string | null;
    sendStartedMs: number;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const followupMeta: Record<string, unknown> = {
    source: 'crm_followup',
    sent_by_bot: params.isAuto,
    delivery: 'sent',
    followup_id: params.followupId,
    stage: params.stage,
    recommended_product_id: params.recommendedProductId,
    photo_sent: params.photoSent,
    ...(params.isPhotoLog ? { followup_photo: true } : {}),
    ...(params.imageUrl ? { image_url: params.imageUrl } : {}),
    ...(params.fbMid ? { fb_mid: params.fbMid } : {}),
  };

  const recentCut = new Date(params.sendStartedMs - 10_000).toISOString();
  const { data: recentEchoes } = await supabase
    .from('conversation_logs')
    .select('id, message_text, metadata')
    .eq('customer_psid', params.psid)
    .eq('sender_type', 'agent')
    .gte('created_at', recentCut)
    .order('created_at', { ascending: false })
    .limit(15);

  const normTarget = normalizeFollowupCompareText(params.text);
  const echoRow =
    (params.fbMid
      ? (recentEchoes ?? []).find((row) => {
          const meta = (row.metadata as Record<string, unknown> | null) ?? null;
          return meta?.source !== 'crm_followup' && meta?.delivery !== 'failed' && meta?.fb_mid === params.fbMid;
        })
      : undefined) ??
    (recentEchoes ?? []).find((row) => {
      const meta = (row.metadata as Record<string, unknown> | null) ?? null;
      return (
        meta?.source !== 'crm_followup' &&
        meta?.delivery !== 'failed' &&
        normalizeFollowupCompareText(row.message_text as string | null) === normTarget
      );
    });

  if (echoRow) {
    const echoMeta = (echoRow.metadata as Record<string, unknown> | null) ?? null;
    const mergedMid = echoMeta?.fb_mid ?? params.fbMid;
    const { error: echoErr } = await supabase
      .from('conversation_logs')
      .update({
        metadata: {
          ...echoMeta,
          ...followupMeta,
          ...(mergedMid ? { fb_mid: mergedMid } : {}),
        },
        chatbot_processed_at: nowIso,
      })
      .eq('id', echoRow.id);
    if (echoErr) {
      console.warn('[FollowupSender] echo merge update failed:', echoErr.message);
    }
    return;
  }

  const { error: insErr } = await supabase.from('conversation_logs').insert({
    customer_psid: params.psid,
    customer_name: params.customerName,
    sender_type: 'agent',
    message_text: params.text,
    chatbot_processed_at: nowIso,
    metadata: followupMeta,
  });

  if (insErr?.code === '23505' && params.fbMid) {
    const { data: existingRow } = await supabase
      .from('conversation_logs')
      .select('id, metadata')
      .eq('customer_psid', params.psid)
      .eq('metadata->>fb_mid', params.fbMid)
      .maybeSingle();
    const existingMeta = (existingRow?.metadata as Record<string, unknown> | null) ?? null;
    const mergeQuery = supabase
      .from('conversation_logs')
      .update({
        metadata: { ...existingMeta, ...followupMeta },
        chatbot_processed_at: nowIso,
      });
    const { error: mergeErr } = existingRow?.id
      ? await mergeQuery.eq('id', existingRow.id)
      : await mergeQuery.eq('customer_psid', params.psid).eq('metadata->>fb_mid', params.fbMid);
    if (mergeErr) {
      console.warn('[FollowupSender] 23505 attribution merge failed:', mergeErr.message);
    }
  } else if (insErr) {
    console.warn('[FollowupSender] conversation_logs insert failed:', insErr.message);
  }
}

export async function findDeliveredFollowupEcho(
  supabase: SupabaseClient,
  params: { psid: string; text: string; sinceMs: number }
): Promise<{ id: string; createdAt: string; fbMid: string | null } | null> {
  const normTarget = normalizeFollowupCompareText(params.text);
  if (!normTarget) return null;
  const recentCut = new Date(params.sinceMs - 10_000).toISOString();
  const { data } = await supabase
    .from('conversation_logs')
    .select('id, message_text, created_at, metadata')
    .eq('customer_psid', params.psid)
    .eq('sender_type', 'agent')
    .gte('created_at', recentCut)
    .order('created_at', { ascending: false })
    .limit(15);

  const hit = (data ?? []).find((row) => {
    const meta = (row.metadata as Record<string, unknown> | null) ?? null;
    if (meta?.delivery === 'failed') return false;
    return normalizeFollowupCompareText(row.message_text as string | null) === normTarget;
  });
  if (!hit) return null;
  const meta = (hit.metadata as Record<string, unknown> | null) ?? null;
  const fbMid = typeof meta?.fb_mid === 'string' && meta.fb_mid.trim() ? meta.fb_mid.trim() : null;
  return {
    id: String(hit.id),
    createdAt: String(hit.created_at),
    fbMid,
  };
}

/** Clears a false 30-min `"Human agent replied"` pause caused by an untagged follow-up echo. */
export async function clearFalseHumanPauseFromFollowupEcho(
  supabase: SupabaseClient,
  psid: string,
  echoCreatedAtIso: string
): Promise<void> {
  const echoMs = Date.parse(echoCreatedAtIso);
  if (!Number.isFinite(echoMs)) return;
  const { data: sess } = await supabase
    .from('chatbot_sessions')
    .select('bot_paused, paused_reason, paused_until')
    .eq('psid', psid)
    .maybeSingle();
  if (!sess || sess.bot_paused || sess.paused_reason !== 'Human agent replied' || !sess.paused_until) {
    return;
  }
  const untilMs = Date.parse(String(sess.paused_until));
  if (!Number.isFinite(untilMs)) return;
  if (untilMs >= echoMs && untilMs <= echoMs + 35 * 60_000) {
    await supabase
      .from('chatbot_sessions')
      .update({ paused_until: null, paused_reason: null })
      .eq('psid', psid)
      .eq('paused_reason', 'Human agent replied');
  }
}
