import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getPancakeConfig,
  sendPancakeInboxMedia,
  uploadPancakeMedia,
} from '@/lib/services/pancake/pancake-client';
import {
  clearFalseHumanPauseFromFollowupEcho,
  fetchImageUnderPancakeLimit,
  findDeliveredFollowupEcho,
  isAmbiguousDeliveryError,
  saveFollowupSentLogRow,
} from './chat-followup-delivery';
import { sanitizeFollowupDraft } from './chat-followup-draft';
import {
  checkFollowupSafetyBlock,
  draftMentionsRecommendedProduct,
  hasRealPageReplyAfter,
  stripMissingPhotoNote,
} from './chat-followup-guards';
import { customerOrderedSince } from './chat-followup-order-check';
import { syncThreadMessagesLive } from './chatbot-live-sync';
import { META_AUTO_WINDOW_MS, sendMessengerReply } from './messenger-send-service';
import {
  isBotHoldingOrReassuranceMessage,
  isMetaHandoffMessage,
  isMetaSystemOrNoise,
  type ThreadLogRow,
} from './meta-thread-state';

/**
 * Race-safe follow-up sender via Pancake (1-click manual or automated).
 * - Enforces Meta's 24h messaging window, re-checks replies & orders, and prevents
 *   concurrent sends via atomic `status = 'sending'` + `sending_started_at` claim.
 * - Sends Stage 2 catalog photo only when the draft actually mentions the recommended
 *   product, in a separate `sendPancakeInboxMedia` call BEFORE text, with echo-safe
 *   `conversation_logs` attribution and HTTP-5xx echo reconciliation.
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
    | 'open_card'
    | 'pending_handoff';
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
  recommended_product_name: string | null;
  recommended_image_url: string | null;
  photo_sent: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
    .select('id, customer_psid, customer_name, stage, customer_last_at, created_at, status, draft, recommended_product_id, recommended_product_name, recommended_image_url, photo_sent')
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

  // Auto-send safety: re-verify real page reply & recent human follow-ups after live sync
  if (params.isAuto) {
    const { data: recentThreadRows } = await supabase
      .from('conversation_logs')
      .select('id, sender_type, message_text, created_at, metadata')
      .eq('customer_psid', row.customer_psid)
      .order('created_at', { ascending: false })
      .limit(30);
    const chron = ((recentThreadRows ?? []) as ThreadLogRow[]).reverse();
    const replyCheck = hasRealPageReplyAfter(chron, lastCustMs);
    if (!replyCheck.ok) {
      await supabase.from('chat_followups').update({ status: 'skipped' }).eq('id', row.id).eq('status', 'open');
      return {
        ok: false,
        skippedReason: 'agent_replied',
        error:
          replyCheck.reason === 'recent_human_followup'
            ? 'A human agent recently followed up in this thread.'
            : 'Customer has not received a real reply yet.',
      };
    }
    const rowCreatedMs = Date.parse(row.created_at);
    const humanSentAfterCreate = chron.some((l) => {
      if (l.sender_type === 'customer') return false;
      const lMs = Date.parse(l.created_at);
      if (Number.isFinite(rowCreatedMs) && (!Number.isFinite(lMs) || lMs <= rowCreatedMs)) return false;
      const meta = l.metadata || {};
      const msg = l.message_text || '';
      return (
        meta.source !== 'crm_followup' &&
        meta.sent_by_bot !== true &&
        meta.delivery !== 'failed' &&
        !isMetaSystemOrNoise(msg) &&
        !isMetaHandoffMessage(msg) &&
        !isBotHoldingOrReassuranceMessage(msg)
      );
    });
    if (humanSentAfterCreate) {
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
    const canAttachStage2Photo =
      !photoSent &&
      params.includePhoto &&
      row.stage === 2 &&
      Boolean(row.recommended_image_url) &&
      getPancakeConfig().configured &&
      draftMentionsRecommendedProduct(text, row.recommended_product_name);

    if (canAttachStage2Photo && row.recommended_image_url) {
      const img = await fetchImageUnderPancakeLimit(row.recommended_image_url);
      if (img) {
        const up = await uploadPancakeMedia(img);
        if (up.ok && up.contentId) {
          const photoSendStartedMs = Date.now();
          const mediaRes = await sendPancakeInboxMedia({ psid: row.customer_psid, contentIds: [up.contentId] });
          if (mediaRes.ok) {
            photoSent = true;
            await supabase.from('chat_followups').update({ photo_sent: true }).eq('id', row.id);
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

    if (!sendRes.ok && isAmbiguousDeliveryError(sendRes.error)) {
      await sleep(1_200);
      await syncThreadMessagesLive(supabase, row.customer_psid, {
        customerName: row.customer_name,
        disableMetaFallback: true,
      });
      const echo = await findDeliveredFollowupEcho(supabase, {
        psid: row.customer_psid,
        text: finalText,
        sinceMs: textSendStartedMs,
      });
      if (echo) {
        await supabase
          .from('chat_followups')
          .update({
            status: 'sent',
            sending_started_at: null,
            draft: finalText,
            sent_via: params.isAuto ? 'pancake_auto' : 'pancake_manual',
            sent_at: echo.createdAt,
            pancake_message_id: echo.fbMid,
            photo_sent: photoSent,
            answered_by: params.actorId ?? null,
            answered_by_name: params.actorName ?? (params.isAuto ? 'CRM Auto Follow-Up' : null),
            answered_at: echo.createdAt,
            delivery_error: null,
          })
          .eq('id', row.id)
          .eq('status', 'sending');
        await saveFollowupSentLogRow(supabase, {
          psid: row.customer_psid,
          customerName: row.customer_name,
          text: finalText,
          isAuto: params.isAuto,
          followupId: row.id,
          stage: row.stage,
          recommendedProductId: row.recommended_product_id,
          photoSent,
          fbMid: echo.fbMid,
          sendStartedMs: textSendStartedMs,
        });
        await clearFalseHumanPauseFromFollowupEcho(supabase, row.customer_psid, echo.createdAt);
        return {
          ok: true,
          photoSent,
          channel: sendRes.channel,
          messageId: echo.fbMid,
        };
      }
    }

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
