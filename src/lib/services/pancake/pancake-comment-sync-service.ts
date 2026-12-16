/**
 * Syncs Facebook post comments from Pancake (`type=COMMENT` webhooks & API polling)
 * into `pancake_post_comments` without breaking INBOX-only webhook parsing.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PancakePostCommentRecord, PancakePostCommentStatus } from '@/types';
import { getPancakeConfig } from './pancake-client';
import { getPancakeConversationMessages, getPancakeConversations } from './pancake-read-client';
import { mapCommentDbRow, resolvePancakeAdsAndPosts } from './pancake-ad-context-service';
import { normalizePancakeTimestamp } from './pancake-webhook-parser';

export interface ParsedPancakeCommentWebhook {
  pageId: string;
  conversationId: string;
  messageId: string;
  postId: string;
  customerPsid: string;
  customerName: string | null;
  commentText: string;
  attachmentUrl: string | null;
  commentedAt: string;
  isHidden: boolean;
  canReplyPrivately: boolean;
  postCaption: string | null;
  postImageUrl: string | null;
  postPermalinkUrl: string | null;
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

/** Parses Pancake `messaging` webhook events where `type === 'COMMENT'`. Ignores page's own comments & removed items. */
export function parsePancakeCommentWebhook(
  payload: unknown
): { ignored: true; reason: string } | { ignored: false; comment: ParsedPancakeCommentWebhook } {
  const root = asObj(payload);
  if (!root) return { ignored: true, reason: 'Invalid JSON payload' };
  const eventType = asStr(root.event_type);
  if (eventType && eventType !== 'messaging') {
    return { ignored: true, reason: `Ignored event_type=${eventType}` };
  }

  const data = asObj(root.data) ?? root;
  const msg = asObj(data.message);
  const conv = asObj(data.conversation);
  if (!msg) return { ignored: true, reason: 'No message object' };

  const msgType = (asStr(msg.type) || asStr(conv?.type) || '').toUpperCase();
  if (msgType !== 'COMMENT') {
    return { ignored: true, reason: `Not a COMMENT event (${msgType || 'unknown'})` };
  }
  if (msg.is_removed === true) {
    return { ignored: true, reason: 'Ignored removed comment' };
  }

  const pageId = asIdStr(msg.page_id) || asIdStr(root.page_id) || asIdStr(conv?.page_id);
  const conversationId = asIdStr(msg.conversation_id) || asIdStr(conv?.id);
  const messageId = asIdStr(msg.id);
  if (!pageId || !conversationId || !messageId) {
    return { ignored: true, reason: 'Missing page_id, conversation_id, or message.id' };
  }

  const from = asObj(msg.from);
  const fromId = asIdStr(from?.id);
  if (!fromId || fromId === pageId) {
    return { ignored: true, reason: 'Ignored page comment or missing sender' };
  }

  const orig = asStr(msg.original_message);
  const htmlFallback = asStr(msg.message);
  const plain = orig || (htmlFallback ? htmlFallback.replace(/<\/?[a-z][^>]*>/gi, ' ').replace(/\s+/g, ' ').trim() : '');
  const rawAtts = Array.isArray(msg.attachments) ? msg.attachments : [];
  let attachmentUrl: string | null = null;
  for (const item of rawAtts) {
    const att = asObj(item);
    const url = asStr(att?.url) || asStr(att?.file_url) || asStr(asObj(att?.payload)?.url);
    if (url && /^https?:\/\//i.test(url)) {
      attachmentUrl = url;
      break;
    }
  }
  const commentText = plain || (attachmentUrl ? '[Sent a photo]' : '');
  if (!commentText) {
    return { ignored: true, reason: 'Empty comment' };
  }

  const post = asObj(data.post);
  const postIdFromMsg = messageId.includes('_') ? `${pageId}_${messageId.split('_')[0]}` : null;
  const postId = asIdStr(post?.id) || asIdStr(conv?.post_id) || postIdFromMsg || conversationId;
  const postAtts = asObj(post?.attachments);
  const firstPostAtt = Array.isArray(postAtts?.data) ? asObj(postAtts.data[0]) : null;
  const postTarget = asObj(firstPostAtt?.target) ?? asObj(postAtts?.target);

  return {
    ignored: false,
    comment: {
      pageId,
      conversationId,
      messageId,
      postId,
      customerPsid: fromId,
      customerName: asStr(from?.name),
      commentText,
      attachmentUrl,
      commentedAt: normalizePancakeTimestamp(asStr(msg.inserted_at)),
      isHidden: msg.is_hidden === true,
      canReplyPrivately: msg.can_reply_privately !== false,
      postCaption: asStr(post?.message),
      postImageUrl: asStr(firstPostAtt?.url) || null,
      postPermalinkUrl: asStr(postTarget?.url) || asStr(post?.link) || null,
    },
  };
}

/** Ingests a Pancake `COMMENT` webhook into `pancake_post_comments` and enriches post info if missing. */
export async function ingestPancakeCommentWebhookEvent(
  supabase: SupabaseClient,
  payload: unknown,
  opts: { fetchImpl?: typeof fetch } = {}
): Promise<{ status: 'ignored' | 'ingested' | 'duplicate'; commentId?: string; shouldDraft: boolean; reason?: string }> {
  const parsed = parsePancakeCommentWebhook(payload);
  if (parsed.ignored) {
    return { status: 'ignored', reason: parsed.reason, shouldDraft: false };
  }
  const c = parsed.comment;

  const { data: existing } = await supabase
    .from('pancake_post_comments')
    .select('id, status')
    .eq('pancake_message_id', c.messageId)
    .maybeSingle();
  if (existing) {
    return { status: 'duplicate', commentId: String(existing.id), shouldDraft: false };
  }

  let postCaption = c.postCaption;
  let postImageUrl = c.postImageUrl;
  let postPermalinkUrl = c.postPermalinkUrl;
  if ((!postCaption || !postImageUrl) && c.postId) {
    const resolved = await resolvePancakeAdsAndPosts(supabase, {
      postIds: [c.postId],
      fetchImpl: opts.fetchImpl,
    }).catch(() => null);
    const p = resolved?.postsById.get(c.postId);
    if (p) {
      postCaption = postCaption || p.caption;
      postImageUrl = postImageUrl || p.imageUrl;
      postPermalinkUrl = postPermalinkUrl || p.permalinkUrl;
    }
  }

  const nowIso = new Date().toISOString();
  const { data: inserted, error } = await supabase
    .from('pancake_post_comments')
    .insert({
      pancake_conversation_id: c.conversationId,
      pancake_message_id: c.messageId,
      post_id: c.postId,
      customer_psid: c.customerPsid,
      customer_name: c.customerName,
      comment_text: c.commentText,
      attachment_url: c.attachmentUrl,
      commented_at: c.commentedAt,
      is_hidden: c.isHidden,
      can_reply_privately: c.canReplyPrivately,
      post_caption: postCaption,
      post_image_url: postImageUrl,
      post_permalink_url: postPermalinkUrl,
      status: 'new',
      updated_at: nowIso,
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') return { status: 'duplicate', shouldDraft: false };
    throw error;
  }
  return { status: 'ingested', commentId: String(inserted.id), shouldDraft: true };
}

function computeStatusFromReplies(hasPublic: boolean, hasPm: boolean): PancakePostCommentStatus {
  if (hasPublic && hasPm) return 'replied_both';
  if (hasPublic) return 'replied_public';
  if (hasPm) return 'replied_pm';
  return 'new';
}

/** Polls recent `COMMENT` threads from Pancake API and syncs customer comments (skipping already-replied ones). */
export async function syncRecentPancakeComments(
  supabase: SupabaseClient,
  opts: { limit?: number; maxAgeHours?: number; deadlineMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<{ syncedCount: number; newCommentIds: string[]; error?: string }> {
  const cfg = getPancakeConfig();
  if (!cfg.configured || !cfg.pageId) {
    return { syncedCount: 0, newCommentIds: [], error: 'Pancake API is not configured.' };
  }
  const pageId = cfg.pageId;
  const convRes = await getPancakeConversations({
    type: ['COMMENT'],
    fetchImpl: opts.fetchImpl,
  });
  if (!convRes.ok) {
    return { syncedCount: 0, newCommentIds: [], error: convRes.error };
  }

  const maxConvs = Math.min(30, Math.max(1, opts.limit ?? 20));
  const maxAgeMs = (opts.maxAgeHours ?? 168) * 3600_000;
  const cutoffMs = Date.now() - maxAgeMs;
  const commentConvs = convRes.conversations.filter((c) => c.type === 'COMMENT').slice(0, maxConvs);

  interface SyncCandidate {
    conv: (typeof commentConvs)[number];
    targetMsg: NonNullable<Awaited<ReturnType<typeof getPancakeConversationMessages>>['messages'][number]>;
    pagePublicReply: Awaited<ReturnType<typeof getPancakeConversationMessages>>['messages'][number] | undefined;
    hasPmAlready: boolean;
    postId: string;
    postCaption: string | null;
    postImageUrl: string | null;
    postPermalinkUrl: string | null;
  }

  const candidates: SyncCandidate[] = [];
  for (const conv of commentConvs) {
    if (opts.deadlineMs && Date.now() >= opts.deadlineMs) break;
    const msgRes = await getPancakeConversationMessages({
      conversationId: conv.id,
      fetchImpl: opts.fetchImpl,
    });
    if (!msgRes.ok || msgRes.messages.length === 0) continue;

    const custMessages = msgRes.messages
      .filter((m) => !m.isRemoved && m.fromId !== pageId && m.text.trim())
      .sort((a, b) => new Date(b.insertedAt).getTime() - new Date(a.insertedAt).getTime());
    const targetMsg = custMessages[0];
    if (!targetMsg) continue;

    const targetMs = new Date(targetMsg.insertedAt).getTime();
    if (Number.isFinite(targetMs) && targetMs < cutoffMs) continue;

    const pagePublicReply = msgRes.messages.find(
      (m) => !m.isRemoved && m.fromId === pageId && new Date(m.insertedAt).getTime() >= targetMs
    );
    const hasPmAlready = Boolean(targetMsg.privateReplyConversation);

    candidates.push({
      conv,
      targetMsg,
      pagePublicReply,
      hasPmAlready,
      postId: msgRes.post?.id || conv.postId || conv.id,
      postCaption: msgRes.post?.caption || null,
      postImageUrl: msgRes.post?.imageUrl || null,
      postPermalinkUrl: msgRes.post?.permalinkUrl || null,
    });
  }

  if (candidates.length === 0) {
    return { syncedCount: 0, newCommentIds: [] };
  }

  const missingPostIds = Array.from(
    new Set(candidates.filter((c) => (!c.postCaption || !c.postImageUrl) && c.postId).map((c) => c.postId))
  );
  const messageIds = candidates.map((c) => c.targetMsg.id);

  const [resolvedPosts, existingRes] = await Promise.all([
    missingPostIds.length > 0
      ? resolvePancakeAdsAndPosts(supabase, { postIds: missingPostIds, fetchImpl: opts.fetchImpl }).catch(() => null)
      : Promise.resolve(null),
    supabase
      .from('pancake_post_comments')
      .select('id, pancake_message_id, status, public_reply_sent_at, pm_reply_sent_at')
      .in('pancake_message_id', messageIds),
  ]);

  const existingByMid = new Map<string, Record<string, unknown>>();
  for (const row of (existingRes.data || []) as Array<Record<string, unknown>>) {
    existingByMid.set(String(row.pancake_message_id), row);
  }

  let syncedCount = 0;
  const newCommentIds: string[] = [];
  const nowIso = new Date().toISOString();

  for (const cand of candidates) {
    const { conv, targetMsg, pagePublicReply, hasPmAlready, postId } = cand;
    const p = resolvedPosts?.postsById.get(postId);
    const postCaption = cand.postCaption || p?.caption || null;
    const postImageUrl = cand.postImageUrl || p?.imageUrl || null;
    const postPermalinkUrl = cand.postPermalinkUrl || p?.permalinkUrl || null;
    const existing = existingByMid.get(targetMsg.id);

    if (!existing) {
      const hasPublic = Boolean(pagePublicReply);
      const initialStatus = computeStatusFromReplies(hasPublic, hasPmAlready);
      const { data: ins } = await supabase
        .from('pancake_post_comments')
        .insert({
          pancake_conversation_id: conv.id,
          pancake_message_id: targetMsg.id,
          post_id: postId,
          customer_psid: targetMsg.fromId,
          customer_name: targetMsg.fromName || conv.from?.name || null,
          comment_text: targetMsg.text,
          attachment_url: targetMsg.attachmentUrl,
          commented_at: targetMsg.insertedAt,
          is_hidden: targetMsg.isHidden,
          can_reply_privately: targetMsg.canReplyPrivately,
          post_caption: postCaption,
          post_image_url: postImageUrl,
          post_permalink_url: postPermalinkUrl,
          ad_id: conv.adIds[0] ?? null,
          public_reply_text: pagePublicReply?.text ?? null,
          public_reply_sent_at: pagePublicReply ? pagePublicReply.insertedAt : null,
          public_reply_mid: pagePublicReply?.id ?? null,
          public_reply_sent_by: pagePublicReply ? 'Pancake' : null,
          pm_reply_sent_at: hasPmAlready ? nowIso : null,
          pm_reply_sent_by: hasPmAlready ? 'Pancake' : null,
          pm_channel: hasPmAlready ? 'private_reply' : null,
          status: initialStatus,
          updated_at: nowIso,
        })
        .select('id')
        .maybeSingle();
      syncedCount++;
      if (ins && initialStatus === 'new') {
        newCommentIds.push(String(ins.id));
      }
    } else {
      const patch: Record<string, unknown> = {
        updated_at: nowIso,
        can_reply_privately: targetMsg.canReplyPrivately,
      };
      if (!existing.public_reply_sent_at && pagePublicReply) {
        patch.public_reply_text = pagePublicReply.text;
        patch.public_reply_sent_at = pagePublicReply.insertedAt;
        patch.public_reply_mid = pagePublicReply.id;
        patch.public_reply_sent_by = 'Pancake';
      }
      if (!existing.pm_reply_sent_at && hasPmAlready) {
        patch.pm_reply_sent_at = nowIso;
        patch.pm_reply_sent_by = 'Pancake';
        patch.pm_channel = 'private_reply';
      }
      const hasPub = Boolean(existing.public_reply_sent_at || pagePublicReply);
      const hasPm = Boolean(existing.pm_reply_sent_at || hasPmAlready);
      if (hasPub || hasPm) {
        patch.status = computeStatusFromReplies(hasPub, hasPm);
      }
      if (postCaption) patch.post_caption = postCaption;
      if (postImageUrl) patch.post_image_url = postImageUrl;
      if (postPermalinkUrl) patch.post_permalink_url = postPermalinkUrl;
      await supabase.from('pancake_post_comments').update(patch).eq('id', existing.id);
      syncedCount++;
    }
  }

  return { syncedCount, newCommentIds };
}

export async function listPancakeComments(
  supabase: SupabaseClient,
  opts: { statusFilter?: 'pending' | 'replied' | 'all'; psid?: string; search?: string; limit?: number } = {}
): Promise<PancakePostCommentRecord[]> {
  let query = supabase
    .from('pancake_post_comments')
    .select('*')
    .order('commented_at', { ascending: false })
    .limit(Math.min(100, Math.max(1, opts.limit ?? 60)));

  if (opts.psid) query = query.eq('customer_psid', opts.psid);
  if (opts.statusFilter === 'pending') {
    query = query.in('status', ['new', 'drafted', 'escalated']);
  } else if (opts.statusFilter === 'replied') {
    query = query.in('status', ['replied_public', 'replied_pm', 'replied_both']);
  }

  const { data, error } = await query;
  if (error) throw error;
  let rows = ((data || []) as Array<Record<string, unknown>>).map(mapCommentDbRow);
  if (opts.search?.trim()) {
    const q = opts.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        (r.customerName || '').toLowerCase().includes(q) ||
        r.commentText.toLowerCase().includes(q) ||
        (r.postCaption || '').toLowerCase().includes(q)
    );
  }
  return rows;
}
