import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getPancakeConfig,
  PANCAKE_MAX_IMAGE_BYTES,
  sendPancakeInboxMedia,
  uploadPancakeMedia,
} from '@/lib/services/pancake/pancake-client';
import { sanitizeFollowupDraft } from './chat-followup-draft';
import { checkFollowupSafetyBlock, stripMissingPhotoNote } from './chat-followup-guards';
import { customerOrderedSince } from './chat-followup-order-check';
import { syncThreadMessagesLive } from './chatbot-live-sync';
import { META_AUTO_WINDOW_MS, sendMessengerReply } from './messenger-send-service';
import { isMetaSystemOrNoise } from './meta-thread-state';

/**
 * Race-safe follow-up sender via Pancake (1-click manual or automated).
 * - Enforces Meta's 24h messaging window, re-checks replies & orders, and prevents
 *   concurrent sends via atomic `status = 'sending'` + `sending_started_at` claim.
 * - Sends Stage 2 catalog photo in a separate `sendPancakeInboxMedia` call BEFORE text
 *   (Pancake v1 forbids `message` + `content_ids` in the same payload), with echo-safe
 *   `conversation_logs` attribution on both photo and text so Pancake echoes never look
 *   like human agent replies or pause the Sales Chatbot.
 * - Never sends product links/URLs (sanitized before dispatch).
 */

export interface SendFollowupResult {
  ok: boolean;
  skippedReason?:
    | 'customer_replied'
    | 'customer_ordered'
    | 'agent_replied'
    | 'already_closed'
    | 'session_paused'
    | 'open_card';
  photoSent?: boolean;
  channel?: 'pancake' | 'meta';
  messageId?: string | null;
  error?: string;
}

interface FollowupRow {
  id: string;
  customer_psid: string;
  customer_name: string | null;
  stage: number;
  customer_last_at: string;
  created_at: string;
  status: string;
  draft: string;
  recommended_product_id: string | null;
  recommended_image_url: string | null;
  photo_sent: boolean;
}

async function fetchImageUnderPancakeLimit(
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

async function saveFollowupSentLogRow(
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
    .limit(10);

  const echoRow =
    (params.fbMid
      ? (recentEchoes ?? []).find((row) => {
          const meta = (row.metadata as Record<string, unknown> | null) ?? null;
          return meta?.source !== 'crm_followup' && meta?.delivery !== 'failed' && meta?.fb_mid === params.fbMid;
        })
      : undefined) ??
    (recentEchoes ?? []).find((row) => {
      const meta = (row.metadata as Record<string, unknown> | null) ?? null;
      return meta?.source !== 'crm_followup' && meta?.delivery !== 'failed' && String(row.message_text || '') === params.text;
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
      .eq('metadata->>fb_mid', params.fbMid)
      .maybeSingle();
    const existingMeta = (existingRow?.metadata as Record<string, unknown> | null) ?? null;
    const { error: mergeErr } = await supabase
      .from('conversation_logs')
      .update({
        metadata: { ...existingMeta, ...followupMeta },
        chatbot_processed_at: nowIso,
      })
      .eq('metadata->>fb_mid', params.fbMid);
    if (mergeErr) {
      console.warn('[FollowupSender] 23505 attribution merge failed:', mergeErr.message);
    }
  } else if (insErr) {
    console.warn('[FollowupSender] conversation_logs insert failed:', insErr.message);
  }
}

export async function sendFollowupViaPancake(
  supabase: SupabaseClient,
  params: {
    followupId: string;
    draftOverride?: string;
    actorId?: string | null;
    actorName?: string | null;
    isAuto: boolean;
    includePhoto: boolean;
  }
): Promise<SendFollowupResult> {
  const { data: rowData, error: loadErr } = await supabase
    .from('chat_followups')
    .select('id, customer_psid, customer_name, stage, customer_last_at, created_at, status, draft, recommended_product_id, recommended_image_url, photo_sent')
    .eq('id', params.followupId)
    .maybeSingle();
  if (loadErr) throw loadErr;
  const row = rowData as FollowupRow | null;
  if (!row || row.status !== 'open') {
    return { ok: false, skippedReason: 'already_closed', error: 'This follow-up was already sent or closed.' };
  }

  const lastCustMs = new Date(row.customer_last_at).getTime();
  if (!Number.isFinite(lastCustMs) || Date.now() - lastCustMs > META_AUTO_WINDOW_MS) {
    await supabase.from('chat_followups').update({ status: 'expired' }).eq('id', row.id).eq('status', 'open');
    return { ok: false, skippedReason: 'already_closed', error: 'Blocked by Meta 24-hour messaging window.' };
  }

  if (params.isAuto) {
    await syncThreadMessagesLive(supabase, row.customer_psid, {
      customerName: row.customer_name,
      disableMetaFallback: true,
    });
    const safety = await checkFollowupSafetyBlock(supabase, row.customer_psid);
    if (safety.blocked) {
      await supabase.from('chat_followups').update({ status: 'skipped' }).eq('id', row.id).eq('status', 'open');
      return { ok: false, skippedReason: safety.reason, error: safety.detail };
    }
  }

  // Re-check newer customer replies
  const { data: newerCust } = await supabase
    .from('conversation_logs')
    .select('message_text, created_at')
    .eq('customer_psid', row.customer_psid)
    .eq('sender_type', 'customer')
    .gt('created_at', row.customer_last_at)
    .order('created_at', { ascending: true })
    .limit(5);
  const realReply = (newerCust ?? []).find((m) => !isMetaSystemOrNoise(m.message_text));
  if (realReply) {
    await supabase
      .from('chat_followups')
      .update({ status: 'replied', replied_at: realReply.created_at })
      .eq('id', row.id)
      .eq('status', 'open');
    return { ok: false, skippedReason: 'customer_replied', error: 'Customer already replied.' };
  }

  // Re-check orders, web cart orders included (2h pre-inquiry buffer so yesterday's suki orders never block today's inquiry)
  if (await customerOrderedSince(supabase, row.customer_psid, new Date(lastCustMs - 2 * 3600_000).toISOString())) {
    await supabase.from('chat_followups').update({ status: 'ordered' }).eq('id', row.id).eq('status', 'open');
    return { ok: false, skippedReason: 'customer_ordered', error: 'Customer already placed an order.' };
  }

  // Auto-send safety: if a human agent already replied after this card was created, skip
  if (params.isAuto) {
    const { data: agentLogs } = await supabase
      .from('conversation_logs')
      .select('message_text, metadata')
      .eq('customer_psid', row.customer_psid)
      .neq('sender_type', 'customer')
      .gt('created_at', row.created_at)
      .limit(10);
    const humanSent = (agentLogs ?? []).some((l) => {
      const meta = (l.metadata as Record<string, unknown> | null) ?? null;
      return meta?.source !== 'crm_followup' && meta?.sent_by_bot !== true && !isMetaSystemOrNoise(l.message_text);
    });
    if (humanSent) {
      await supabase.from('chat_followups').update({ status: 'skipped' }).eq('id', row.id).eq('status', 'open');
      return { ok: false, skippedReason: 'agent_replied', error: 'An agent already replied in this thread.' };
    }
  }

  const text = sanitizeFollowupDraft(params.draftOverride ?? row.draft);
  if (!text) return { ok: false, error: 'Follow-up message cannot be empty.' };

  // Atomic claim to prevent double-send
  const { data: claimed, error: claimErr } = await supabase
    .from('chat_followups')
    .update({ status: 'sending', sending_started_at: new Date().toISOString(), delivery_error: null })
    .eq('id', row.id)
    .eq('status', 'open')
    .select('id');
  if (claimErr) throw claimErr;
  if (!claimed?.length) {
    return { ok: false, skippedReason: 'already_closed', error: 'Follow-up is already sending or closed.' };
  }

  let photoSent = Boolean(row.photo_sent);
  try {
    if (!photoSent && params.includePhoto && row.stage === 2 && row.recommended_image_url && getPancakeConfig().configured) {
      const img = await fetchImageUnderPancakeLimit(row.recommended_image_url);
      if (img) {
        const up = await uploadPancakeMedia(img);
        if (up.ok && up.contentId) {
          const photoSendStartedMs = Date.now();
          const mediaRes = await sendPancakeInboxMedia({ psid: row.customer_psid, contentIds: [up.contentId] });
          if (mediaRes.ok) {
            photoSent = true;
            await supabase
              .from('chat_followups')
              .update({ photo_sent: true })
              .eq('id', row.id);
            await saveFollowupSentLogRow(supabase, {
              psid: row.customer_psid,
              customerName: row.customer_name,
              text: '[Sent a photo]',
              isAuto: params.isAuto,
              followupId: row.id,
              stage: row.stage,
              recommendedProductId: row.recommended_product_id,
              photoSent: true,
              isPhotoLog: true,
              imageUrl: row.recommended_image_url,
              fbMid: mediaRes.messageId,
              sendStartedMs: photoSendStartedMs,
            });
          }
        }
      }
    }

    const finalText = stripMissingPhotoNote(text, photoSent);
    const textSendStartedMs = Date.now();
    const sendRes = await sendMessengerReply(supabase, {
      psid: row.customer_psid,
      text: finalText,
      isAutomated: true,
      lastCustomerMsgAt: row.customer_last_at,
    });

    if (!sendRes.ok) {
      await supabase
        .from('chat_followups')
        .update({
          status: 'open',
          sending_started_at: null,
          photo_sent: photoSent,
          delivery_error: sendRes.error || 'Send failed',
        })
        .eq('id', row.id)
        .eq('status', 'sending');
      return { ok: false, photoSent, channel: sendRes.channel, error: sendRes.error || 'Failed to send follow-up.' };
    }

    const nowIso = new Date().toISOString();
    await supabase
      .from('chat_followups')
      .update({
        status: 'sent',
        sending_started_at: null,
        draft: finalText,
        sent_via: params.isAuto ? 'pancake_auto' : 'pancake_manual',
        sent_at: nowIso,
        pancake_message_id: sendRes.messageId,
        photo_sent: photoSent,
        answered_by: params.actorId ?? null,
        answered_by_name: params.actorName ?? (params.isAuto ? 'CRM Auto Follow-Up' : null),
        answered_at: nowIso,
        delivery_error: null,
      })
      .eq('id', row.id);

    await saveFollowupSentLogRow(supabase, {
      psid: row.customer_psid,
      customerName: row.customer_name,
      text: finalText,
      isAuto: params.isAuto,
      followupId: row.id,
      stage: row.stage,
      recommendedProductId: row.recommended_product_id,
      photoSent,
      fbMid: sendRes.messageId,
      sendStartedMs: textSendStartedMs,
    });

    return {
      ok: true,
      photoSent,
      channel: sendRes.channel,
      messageId: sendRes.messageId,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await supabase
      .from('chat_followups')
      .update({
        status: 'open',
        sending_started_at: null,
        photo_sent: photoSent,
        delivery_error: msg,
      })
      .eq('id', row.id)
      .eq('status', 'sending');
    throw err;
  }
}
