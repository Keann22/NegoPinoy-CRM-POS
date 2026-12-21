/**
 * Atomic comment reply & PM dispatcher (`reply_comment` + `private_replies` / `reply_inbox`)
 * with PM-first ordering, 24h inbox window lookup, and echo-safe `conversation_logs` logging.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatbotSettings, PancakePostCommentRecord } from '@/types';
import { mapCommentDbRow } from '@/lib/services/pancake/pancake-ad-context-service';
import { getPancakeConfig, sendPancakeInboxText } from '@/lib/services/pancake/pancake-client';
import { replyPancakeComment, sendPancakePrivateReply } from '@/lib/services/pancake/pancake-read-client';
import { isPlaceholderCommenterPsid, shouldUseMetaForComment } from '@/lib/meta/meta-comment-rules';
import { replyMetaCommentDirect, sendMetaPrivateReplyDirect } from '@/lib/services/meta/meta-comment-client';
import { saveBotSentLogRow } from './chatbot-auto-dispatch';
import { sendMessengerReply } from './messenger-send-service';

const SEVEN_DAYS_MS = 7 * 86400_000;
const PM_CLAIM_RE = /nag-?pm\b|pm\s+sent|sent\s+(?:you\s+)?a\s+pm|check\s+(?:your\s+)?(?:inbox|pm|messenger)/i;
const DEFAULT_NO_PM_PUBLIC =
  'Hello po! Message po kayo sa inbox namin para ma-assist namin kayo agad. Salamat po!';

export function shouldAutoSendCommentPublic(
  settings: ChatbotSettings,
  comment: Pick<PancakePostCommentRecord, 'aiShouldEscalate' | 'aiConfidence' | 'aiPublicReplyDraft' | 'publicReplySentAt'> & {
    aiIntent?: PancakePostCommentRecord['aiIntent'];
  }
): boolean {
  if (!settings.autoSendEnabled || !settings.commentAiEnabled || !settings.commentAutoReplyPublic) return false;
  if (comment.publicReplySentAt) return false;
  if (comment.aiShouldEscalate || comment.aiIntent === 'non_product_banter') return false;
  if ((comment.aiConfidence ?? 0) < settings.commentMinConfidence) return false;
  return Boolean(comment.aiPublicReplyDraft?.trim());
}

export function shouldAutoSendCommentPm(
  settings: ChatbotSettings,
  comment: Pick<PancakePostCommentRecord, 'aiShouldEscalate' | 'aiConfidence' | 'aiShouldSendPm' | 'aiPmReplyDraft' | 'pmReplySentAt'> & {
    aiIntent?: PancakePostCommentRecord['aiIntent'];
  }
): boolean {
  if (!settings.autoSendEnabled || !settings.commentAiEnabled || !settings.commentAutoSendPm) return false;
  if (comment.pmReplySentAt) return false;
  if (comment.aiShouldEscalate || comment.aiIntent === 'non_product_banter' || !comment.aiShouldSendPm) return false;
  if ((comment.aiConfidence ?? 0) < settings.commentMinConfidence) return false;
  return Boolean(comment.aiPmReplyDraft?.trim());
}

/** Strips false "Nag-PM na po kami" claims when no PM is actually sent. */
export function adjustPublicReplyWithoutPm(
  text: string,
  opts: { requireInboxCta?: boolean } = {}
): string {
  const parts = text
    .trim()
    .split(/(?<=[.!?])\s+|\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const kept = parts.filter((p) => !PM_CLAIM_RE.test(p));
  const hadPmClaim = kept.length < parts.length;
  if (!hadPmClaim && !opts.requireInboxCta) return text.trim();
  if (kept.length === 0) return DEFAULT_NO_PM_PUBLIC;
  const joined = kept.join(' ').trim();
  if (/message\s+(?:po\s+)?kayo|inbox\s+namin/i.test(joined)) return joined;
  return `${joined} Message lang po kayo sa inbox namin para ma-assist kayo!`;
}

async function ensureCommentCustomer(supabase: SupabaseClient, psid: string, name: string | null) {
  await supabase
    .from('customers')
    .upsert(name ? { psid, full_name: name } : { psid }, { onConflict: 'psid', ignoreDuplicates: true });
}

async function resolveLatestCustomerInboxAt(supabase: SupabaseClient, psid: string): Promise<string | null> {
  const { data } = await supabase
    .from('conversation_logs')
    .select('created_at')
    .eq('customer_psid', psid)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.created_at ? String(data.created_at) : null;
}

async function saveStaffSentLogRow(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string | null;
    text: string;
    channel: 'pancake' | 'meta';
    fbMid: string | null;
    sendStartedMs: number;
    actorName: string;
    commentId: string;
    postId: string;
    pmChannel: 'private_reply' | 'inbox';
  }
): Promise<void> {
  const staffMeta: Record<string, unknown> = {
    sent_by_staff: params.actorName,
    staff_name: params.actorName,
    delivery: 'sent',
    delivery_channel: params.channel,
    from_comment_id: params.commentId,
    post_id: params.postId,
    pm_channel: params.pmChannel,
    ...(params.fbMid ? { fb_mid: params.fbMid } : {}),
  };

  const recentCut = new Date(params.sendStartedMs - 10_000).toISOString();
  const { data: recentEchoes } = await supabase
    .from('conversation_logs')
    .select('id, metadata')
    .eq('customer_psid', params.psid)
    .eq('sender_type', 'agent')
    .eq('message_text', params.text)
    .gte('created_at', recentCut)
    .order('created_at', { ascending: false })
    .limit(5);

  const echoRow = (recentEchoes || []).find((row) => {
    const meta = (row.metadata as Record<string, unknown> | null) ?? null;
    return !meta?.sent_by_bot && !meta?.sent_by_staff && meta?.delivery !== 'failed';
  });
  const echoMeta = (echoRow?.metadata as Record<string, unknown> | null) ?? null;

  if (echoRow) {
    const mergedMid = echoMeta?.fb_mid ?? params.fbMid;
    const { error: echoErr } = await supabase
      .from('conversation_logs')
      .update({
        metadata: { ...echoMeta, ...staffMeta, ...(mergedMid ? { fb_mid: mergedMid } : {}) },
      })
      .eq('id', echoRow.id);
    if (echoErr) console.warn('[CommentDispatch] staff echo merge failed:', echoErr.message);
    return;
  }

  const { error: logErr } = await supabase.from('conversation_logs').insert({
    customer_psid: params.psid,
    customer_name: params.customerName,
    message_text: params.text,
    sender_type: 'agent',
    chatbot_processed_at: new Date().toISOString(),
    metadata: staffMeta,
  });

  if (logErr?.code === '23505' && params.fbMid) {
    const { data: existingRow } = await supabase
      .from('conversation_logs')
      .select('id, metadata')
      .eq('customer_psid', params.psid)
      .eq('metadata->>fb_mid', params.fbMid)
      .maybeSingle();
    const existingMeta = (existingRow?.metadata as Record<string, unknown> | null) ?? null;
    const mergeQuery = supabase
      .from('conversation_logs')
      .update({ metadata: { ...existingMeta, ...staffMeta } });
    const { error: mergeErr } = existingRow?.id
      ? await mergeQuery.eq('id', existingRow.id)
      : await mergeQuery.eq('customer_psid', params.psid).eq('metadata->>fb_mid', params.fbMid);
    if (mergeErr) console.warn('[CommentDispatch] staff 23505 merge failed:', mergeErr.message);
  } else if (logErr) {
    console.warn('[CommentDispatch] staff conversation_logs insert failed:', logErr.message);
  }
}

/** Sends Private PM first (then Public Comment), with atomic claims and echo-safe inbox logging. */
export async function sendCommentReplies(
  supabase: SupabaseClient,
  params: {
    commentId: string;
    sendPublic: boolean;
    publicText?: string;
    sendPm: boolean;
    pmText?: string;
    actorName: string;
    isBot: boolean;
    forceResendPublic?: boolean;
    forceResendPm?: boolean;
    fetchImpl?: typeof fetch;
    metaSenders?: {
      privateReply?: (p: { commentId: string; text: string }) => Promise<{ ok: boolean; messageId: string | null; recipientId: string | null; error?: string }>;
      publicReply?: (p: { commentId: string; text: string }) => Promise<{ ok: boolean; replyId: string | null; error?: string }>;
    };
  }
): Promise<{ ok: boolean; comment: PancakePostCommentRecord; errors: string[] }> {
  const { data: raw, error } = await supabase
    .from('pancake_post_comments')
    .select('*')
    .eq('id', params.commentId)
    .single();
  if (error || !raw) throw new Error(error?.message || 'Comment not found');
  const row = mapCommentDbRow(raw as Record<string, unknown>);
  const useMeta = Boolean(params.metaSenders) || (!params.fetchImpl && shouldUseMetaForComment(row, getPancakeConfig().configured));
  let effectivePsid = row.customerPsid;

  const errors: string[] = [];
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  let hasPublic = Boolean(row.publicReplySentAt);
  let hasPm = Boolean(row.pmReplySentAt);

  // 1. Send Private PM first so any public reply never falsely claims a PM was sent.
  const pmText = (params.pmText ?? row.aiPmReplyDraft ?? '').trim();
  const wantPm = params.sendPm && Boolean(pmText) && (!row.pmReplySentAt || (!params.isBot && Boolean(params.forceResendPm)));
  if (wantPm) {
    const isResend = Boolean(row.pmReplySentAt && !params.isBot && params.forceResendPm);
    const claimMarker = `claiming:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
    let claimedPm = isResend;
    if (!isResend) {
      const claimIso = new Date().toISOString();
      const { data: claimed } = await supabase
        .from('pancake_post_comments')
        .update({ pm_reply_sent_at: claimIso, pm_reply_sent_by: claimMarker, updated_at: claimIso })
        .eq('id', row.id)
        .is('pm_reply_sent_at', null)
        .select('id');
      claimedPm = Boolean(claimed && claimed.length > 0);
    }

    if (claimedPm) {
      const sendStartedMs = Date.now();
      const ageMs = Date.now() - new Date(row.commentedAt).getTime();
      const canPrivateReply = row.canReplyPrivately && ageMs <= SEVEN_DAYS_MS;

      let pmOk = false;
      let pmMid: string | null = null;
      let pmChannel: 'private_reply' | 'inbox' = 'private_reply';
      let deliveryChannel: 'pancake' | 'meta' = 'pancake';
      let pmErr: string | undefined;

      if (canPrivateReply) {
        if (useMeta) {
          const metaPriv = params.metaSenders?.privateReply
            ? await params.metaSenders.privateReply({ commentId: row.pancakeMessageId, text: pmText })
            : await sendMetaPrivateReplyDirect(supabase, { commentId: row.pancakeMessageId, text: pmText });
          pmOk = metaPriv.ok;
          pmMid = metaPriv.messageId;
          pmErr = metaPriv.error;
          deliveryChannel = 'meta';
          if (metaPriv.recipientId && isPlaceholderCommenterPsid(effectivePsid)) {
            effectivePsid = metaPriv.recipientId;
            patch.customer_psid = metaPriv.recipientId;
          }
        } else {
          const privRes = await sendPancakePrivateReply({
            conversationId: row.pancakeConversationId,
            postId: row.postId,
            messageId: row.pancakeMessageId,
            fromId: row.customerPsid,
            text: pmText,
            fetchImpl: params.fetchImpl,
          });
          pmOk = privRes.ok;
          pmMid = privRes.messageId;
          pmErr = privRes.error;
        }
      }

      if (!pmOk && !isPlaceholderCommenterPsid(effectivePsid)) {
        const lastCustomerMsgAt = params.isBot ? await resolveLatestCustomerInboxAt(supabase, effectivePsid) : null;
        const inboxRes = await sendMessengerReply(supabase, {
          psid: effectivePsid,
          text: pmText,
          isAutomated: params.isBot,
          lastCustomerMsgAt,
          ...(params.fetchImpl
            ? { pancakeSender: (p) => sendPancakeInboxText({ ...p, fetchImpl: params.fetchImpl }) }
            : {}),
        });
        if (inboxRes.ok) {
          pmOk = true;
          pmMid = inboxRes.messageId;
          pmChannel = 'inbox';
          deliveryChannel = inboxRes.channel;
        } else {
          pmErr = inboxRes.error || pmErr || 'PM delivery failed';
        }
      }

      if (pmOk) {
        hasPm = true;
        patch.pm_reply_text = pmText;
        patch.pm_reply_sent_at = new Date().toISOString();
        patch.pm_reply_mid = pmMid;
        patch.pm_reply_sent_by = params.actorName;
        patch.pm_channel = pmChannel;

        if (!isPlaceholderCommenterPsid(effectivePsid)) {
          await ensureCommentCustomer(supabase, effectivePsid, row.customerName);
          if (params.isBot) {
            await saveBotSentLogRow(supabase, {
              psid: effectivePsid,
              customerName: row.customerName,
              text: pmText,
              channel: deliveryChannel,
              fbMid: pmMid,
              sendStartedMs,
              extraMeta: { from_comment_id: row.id, post_id: row.postId, pm_channel: pmChannel },
            });
          } else {
            await saveStaffSentLogRow(supabase, {
              psid: effectivePsid,
              customerName: row.customerName,
              text: pmText,
              channel: deliveryChannel,
              fbMid: pmMid,
              sendStartedMs,
              actorName: params.actorName,
              commentId: row.id,
              postId: row.postId,
              pmChannel,
            });
          }
        }
      } else {
        if (!isResend) {
          await supabase
            .from('pancake_post_comments')
            .update({ pm_reply_sent_at: null, pm_reply_sent_by: null })
            .eq('id', row.id)
            .eq('pm_reply_sent_by', claimMarker);
        }
        errors.push(`PM: ${pmErr || 'Failed'}`);
      }
    }
  }

  // 2. Send Public Comment Reply after PM attempt.
  const rawPubText = (params.publicText ?? row.aiPublicReplyDraft ?? '').trim();
  const wantPublic =
    params.sendPublic && Boolean(rawPubText) && (!row.publicReplySentAt || (!params.isBot && Boolean(params.forceResendPublic)));
  if (wantPublic) {
    const isResend = Boolean(row.publicReplySentAt && !params.isBot && params.forceResendPublic);
    const claimMarker = `claiming:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
    let claimedPublic = isResend;
    if (!isResend) {
      const claimIso = new Date().toISOString();
      const { data: claimed } = await supabase
        .from('pancake_post_comments')
        .update({ public_reply_sent_at: claimIso, public_reply_sent_by: claimMarker, updated_at: claimIso })
        .eq('id', row.id)
        .is('public_reply_sent_at', null)
        .select('id');
      claimedPublic = Boolean(claimed && claimed.length > 0);
    }

    if (claimedPublic) {
      const pubTextToSend =
        params.isBot && !hasPm
          ? adjustPublicReplyWithoutPm(rawPubText, { requireInboxCta: params.sendPm })
          : rawPubText;
      const pubRes = useMeta
        ? await (params.metaSenders?.publicReply
            ? params.metaSenders.publicReply({ commentId: row.pancakeMessageId, text: pubTextToSend })
            : replyMetaCommentDirect(supabase, { commentId: row.pancakeMessageId, text: pubTextToSend })
          ).then((r) => ({ ok: r.ok, messageId: r.replyId, error: r.error }))
        : await replyPancakeComment({
            conversationId: row.pancakeConversationId,
            messageId: row.pancakeMessageId,
            text: pubTextToSend,
            fetchImpl: params.fetchImpl,
          });
      if (pubRes.ok) {
        hasPublic = true;
        patch.public_reply_text = pubTextToSend;
        patch.public_reply_sent_at = new Date().toISOString();
        patch.public_reply_mid = pubRes.messageId;
        patch.public_reply_sent_by = params.actorName;
      } else {
        if (!isResend) {
          await supabase
            .from('pancake_post_comments')
            .update({ public_reply_sent_at: null, public_reply_sent_by: null })
            .eq('id', row.id)
            .eq('public_reply_sent_by', claimMarker);
        }
        errors.push(`Public reply: ${pubRes.error || 'Failed'}`);
      }
    }
  }

  if (hasPublic && hasPm) patch.status = 'replied_both';
  else if (hasPublic) patch.status = 'replied_public';
  else if (hasPm) patch.status = 'replied_pm';
  patch.delivery_error = errors.length > 0 ? errors.join(' | ').slice(0, 500) : null;

  const { data: updated, error: updErr } = await supabase
    .from('pancake_post_comments')
    .update(patch)
    .eq('id', row.id)
    .select('*')
    .single();
  if (updErr) throw updErr;
  return { ok: errors.length === 0, comment: mapCommentDbRow(updated as Record<string, unknown>), errors };
}
