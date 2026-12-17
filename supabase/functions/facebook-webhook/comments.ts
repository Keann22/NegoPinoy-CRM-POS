import { SupabaseClient } from "jsr:@supabase/supabase-js@2";

const PAGE_ID = "101058226004061";
const GRAPH_BASE = "https://graph.facebook.com/v19.0";

export interface ParsedFeedComment {
  commentId: string;
  postId: string;
  parentId: string | null;
  fromId: string | null;
  fromName: string | null;
  isFromPage: boolean;
  verb: "add" | "edited" | "hide" | "unhide" | "remove";
  message: string;
  photoUrl: string | null;
  createdTimeIso: string;
}

export function parseFeedCommentChange(change: any, pageId: string = PAGE_ID): ParsedFeedComment | null {
  if (!change || change.field !== "feed") return null;
  const val = change.value;
  if (!val || val.item !== "comment") return null;

  const verbRaw = String(val.verb || "").toLowerCase();
  if (!["add", "edited", "hide", "unhide", "remove"].includes(verbRaw)) return null;
  const verb = verbRaw as ParsedFeedComment["verb"];

  const commentId = val.comment_id ? String(val.comment_id).trim() : "";
  const postId = val.post_id ? String(val.post_id).trim() : "";
  if (!commentId || !postId) return null;

  const fromId = val.from?.id ? String(val.from.id).trim() : null;
  const fromName = typeof val.from?.name === "string" && val.from.name.trim() ? val.from.name.trim() : null;
  const photoUrl = typeof val.photo === "string" && val.photo.trim() ? val.photo.trim() : null;
  const rawMsg = typeof val.message === "string" ? val.message.trim() : "";
  const message = rawMsg || (photoUrl ? "[Sent a photo]" : "");

  const tsSec = Number(val.created_time);
  const createdTimeIso =
    Number.isFinite(tsSec) && tsSec > 0 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();

  return {
    commentId,
    postId,
    parentId: val.parent_id ? String(val.parent_id).trim() : null,
    fromId,
    fromName,
    isFromPage: Boolean(fromId && fromId === pageId),
    verb,
    message,
    photoUrl,
    createdTimeIso,
  };
}

function computeStatus(hasPublic: boolean, hasPm: boolean): string {
  if (hasPublic && hasPm) return "replied_both";
  if (hasPublic) return "replied_public";
  if (hasPm) return "replied_pm";
  return "new";
}

async function fetchPostMeta(
  pageToken: string,
  postId: string
): Promise<{ caption: string | null; imageUrl: string | null; permalinkUrl: string | null }> {
  try {
    const url = `${GRAPH_BASE}/${encodeURIComponent(postId)}?fields=message,full_picture,permalink_url&access_token=${encodeURIComponent(pageToken)}`;
    const res = await fetch(url);
    const data = await res.json();
    if (!res.ok || data.error) return { caption: null, imageUrl: null, permalinkUrl: null };
    return {
      caption: typeof data.message === "string" && data.message.trim() ? data.message.trim() : null,
      imageUrl: typeof data.full_picture === "string" && data.full_picture.trim() ? data.full_picture.trim() : null,
      permalinkUrl: typeof data.permalink_url === "string" && data.permalink_url.trim() ? data.permalink_url.trim() : null,
    };
  } catch {
    return { caption: null, imageUrl: null, permalinkUrl: null };
  }
}

export async function handleFeedChanges(
  supabase: SupabaseClient,
  pageToken: string,
  changes: any[]
): Promise<{ processed: number }> {
  let processed = 0;
  const nowIso = new Date().toISOString();

  for (const change of changes ?? []) {
    const parsed = parseFeedCommentChange(change, PAGE_ID);
    if (!parsed) continue;

    if (parsed.verb === "hide" || parsed.verb === "unhide") {
      await supabase
        .from("pancake_post_comments")
        .update({ is_hidden: parsed.verb === "hide", updated_at: nowIso })
        .eq("pancake_message_id", parsed.commentId);
      processed++;
      continue;
    }

    if (parsed.verb === "remove") {
      await supabase
        .from("pancake_post_comments")
        .update({ status: "dismissed", updated_at: nowIso })
        .eq("pancake_message_id", parsed.commentId);
      processed++;
      continue;
    }

    if (parsed.verb === "edited") {
      if (parsed.message) {
        await supabase
          .from("pancake_post_comments")
          .update({ comment_text: parsed.message, attachment_url: parsed.photoUrl, updated_at: nowIso })
          .eq("pancake_message_id", parsed.commentId);
        processed++;
      }
      continue;
    }

    // verb === "add"
    if (parsed.isFromPage) {
      if (parsed.parentId && parsed.parentId !== parsed.postId && parsed.message) {
        const { data: parentRow } = await supabase
          .from("pancake_post_comments")
          .select("id, public_reply_sent_at, pm_reply_sent_at")
          .eq("pancake_message_id", parsed.parentId)
          .maybeSingle();

        if (parentRow && !parentRow.public_reply_sent_at) {
          await supabase
            .from("pancake_post_comments")
            .update({
              public_reply_text: parsed.message,
              public_reply_sent_at: parsed.createdTimeIso,
              public_reply_mid: parsed.commentId,
              public_reply_sent_by: "Facebook Page",
              status: computeStatus(true, Boolean(parentRow.pm_reply_sent_at)),
              updated_at: nowIso,
            })
            .eq("id", parentRow.id);
          processed++;
        }
      }
      continue;
    }

    if (!parsed.message) continue;
    const customerPsid = parsed.fromId || `fb_commenter_${parsed.commentId}`;
    const postMeta = pageToken
      ? await fetchPostMeta(pageToken, parsed.postId)
      : { caption: null, imageUrl: null, permalinkUrl: null };

    const { error } = await supabase.from("pancake_post_comments").insert({
      source: "meta",
      pancake_conversation_id: `meta:${parsed.postId}`,
      pancake_message_id: parsed.commentId,
      post_id: parsed.postId,
      customer_psid: customerPsid,
      customer_name: parsed.fromName,
      comment_text: parsed.message,
      attachment_url: parsed.photoUrl,
      commented_at: parsed.createdTimeIso,
      is_hidden: false,
      can_reply_privately: true,
      post_caption: postMeta.caption,
      post_image_url: postMeta.imageUrl,
      post_permalink_url: postMeta.permalinkUrl,
      status: "new",
      updated_at: nowIso,
    });

    if (error && error.code !== "23505") {
      console.error("Error inserting feed comment:", error);
    } else if (!error) {
      processed++;
    }
  }

  return { processed };
}

export async function syncMetaPostComments(
  supabase: SupabaseClient,
  pageToken: string,
  opts: { postLimit?: number; commentLimit?: number; maxAgeHours?: number } = {}
): Promise<{
  ok: boolean;
  syncedCount: number;
  newCommentIds: string[];
  postsScanned: number;
  error?: string;
  fbError?: unknown;
  missingPermissions?: boolean;
}> {
  const postLimit = Math.min(25, Math.max(1, opts.postLimit ?? 10));
  const commentLimit = Math.min(50, Math.max(1, opts.commentLimit ?? 20));
  const maxAgeHours = opts.maxAgeHours ?? 168;
  const cutoffMs = Date.now() - maxAgeHours * 3600_000;

  const fields = [
    "id",
    "message",
    "full_picture",
    "permalink_url",
    "created_time",
    `comments.limit(${commentLimit}).order(reverse_chronological){id,message,from,created_time,is_hidden,attachment{media{image{src}},url},comments.limit(5){id,from,message,created_time}}`,
  ].join(",");

  const url = `${GRAPH_BASE}/me/posts?limit=${postLimit}&fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(pageToken)}`;
  const res = await fetch(url);
  const data = await res.json();

  if (!res.ok || data.error) {
    const code = Number(data?.error?.code);
    return {
      ok: false,
      syncedCount: 0,
      newCommentIds: [],
      postsScanned: 0,
      error: data?.error?.message || `Graph API HTTP ${res.status}`,
      fbError: data?.error,
      missingPermissions: code === 200 || code === 10,
    };
  }

  const posts = Array.isArray(data.data) ? data.data : [];
  const candidates: Array<{
    post: any;
    comment: any;
    pageReply: any | null;
    psid: string;
    name: string | null;
    text: string;
    attachmentUrl: string | null;
    commentedAtIso: string;
  }> = [];

  for (const post of posts) {
    const rawComments = Array.isArray(post?.comments?.data) ? post.comments.data : [];
    for (const c of rawComments) {
      const fromId = c?.from?.id ? String(c.from.id).trim() : null;
      if (fromId === PAGE_ID) continue;

      const commentedAtIso = c?.created_time ? new Date(c.created_time).toISOString() : new Date().toISOString();
      const commentedMs = Date.parse(commentedAtIso);
      if (Number.isFinite(commentedMs) && commentedMs < cutoffMs) continue;

      const attUrl: string | null =
        c?.attachment?.media?.image?.src || c?.attachment?.url || null;
      const rawText = typeof c?.message === "string" ? c.message.trim() : "";
      const text = rawText || (attUrl ? "[Sent a photo]" : "");
      if (!c?.id || !text) continue;

      const replies = Array.isArray(c?.comments?.data) ? c.comments.data : [];
      const pageReply = replies.find((r: any) => String(r?.from?.id || "") === PAGE_ID) ?? null;

      candidates.push({
        post,
        comment: c,
        pageReply,
        psid: fromId || `fb_commenter_${String(c.id)}`,
        name: typeof c?.from?.name === "string" && c.from.name.trim() ? c.from.name.trim() : null,
        text,
        attachmentUrl: attUrl,
        commentedAtIso,
      });
    }
  }

  if (candidates.length === 0) {
    return { ok: true, syncedCount: 0, newCommentIds: [], postsScanned: posts.length };
  }

  const commentIds = candidates.map((x) => String(x.comment.id));
  const { data: existingRows } = await supabase
    .from("pancake_post_comments")
    .select("id, pancake_message_id, status, public_reply_sent_at, pm_reply_sent_at")
    .in("pancake_message_id", commentIds);

  const existingByMid = new Map<string, any>();
  for (const r of existingRows ?? []) {
    existingByMid.set(String(r.pancake_message_id), r);
  }

  let syncedCount = 0;
  const newCommentIds: string[] = [];
  const nowIso = new Date().toISOString();

  for (const item of candidates) {
    const cid = String(item.comment.id);
    const postId = String(item.post.id);
    const postCaption = typeof item.post.message === "string" && item.post.message.trim() ? item.post.message.trim() : null;
    const postImageUrl = typeof item.post.full_picture === "string" && item.post.full_picture.trim() ? item.post.full_picture.trim() : null;
    const postPermalinkUrl = typeof item.post.permalink_url === "string" && item.post.permalink_url.trim() ? item.post.permalink_url.trim() : null;
    const isHidden = item.comment.is_hidden === true;
    const existing = existingByMid.get(cid);

    if (!existing) {
      const hasPublic = Boolean(item.pageReply);
      const status = computeStatus(hasPublic, false);
      const { data: ins, error: insErr } = await supabase
        .from("pancake_post_comments")
        .insert({
          source: "meta",
          pancake_conversation_id: `meta:${postId}`,
          pancake_message_id: cid,
          post_id: postId,
          customer_psid: item.psid,
          customer_name: item.name,
          comment_text: item.text,
          attachment_url: item.attachmentUrl,
          commented_at: item.commentedAtIso,
          is_hidden: isHidden,
          can_reply_privately: true,
          post_caption: postCaption,
          post_image_url: postImageUrl,
          post_permalink_url: postPermalinkUrl,
          public_reply_text: item.pageReply?.message ?? null,
          public_reply_sent_at: item.pageReply?.created_time
            ? new Date(item.pageReply.created_time).toISOString()
            : item.pageReply
              ? nowIso
              : null,
          public_reply_mid: item.pageReply?.id ?? null,
          public_reply_sent_by: item.pageReply ? "Facebook Page" : null,
          status,
          updated_at: nowIso,
        })
        .select("id")
        .maybeSingle();

      if (!insErr) {
        syncedCount++;
        if (ins && status === "new") newCommentIds.push(String(ins.id));
      }
    } else {
      const patch: Record<string, unknown> = { is_hidden: isHidden, updated_at: nowIso };
      if (postCaption) patch.post_caption = postCaption;
      if (postImageUrl) patch.post_image_url = postImageUrl;
      if (postPermalinkUrl) patch.post_permalink_url = postPermalinkUrl;
      if (!existing.public_reply_sent_at && item.pageReply) {
        patch.public_reply_text = item.pageReply.message ?? null;
        patch.public_reply_sent_at = item.pageReply.created_time
          ? new Date(item.pageReply.created_time).toISOString()
          : nowIso;
        patch.public_reply_mid = item.pageReply.id ?? null;
        patch.public_reply_sent_by = "Facebook Page";
        patch.status = computeStatus(true, Boolean(existing.pm_reply_sent_at));
      }
      await supabase.from("pancake_post_comments").update(patch).eq("id", existing.id);
      syncedCount++;
    }
  }

  return { ok: true, syncedCount, newCommentIds, postsScanned: posts.length };
}

export async function replyMetaComment(
  pageToken: string,
  commentId: string,
  text: string
): Promise<{ ok: boolean; replyId: string | null; error?: string; fbError?: unknown }> {
  const res = await fetch(
    `${GRAPH_BASE}/${encodeURIComponent(commentId)}/comments?access_token=${encodeURIComponent(pageToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text.trim() }),
    }
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    return {
      ok: false,
      replyId: null,
      error: data?.error?.message || `Graph API HTTP ${res.status}`,
      fbError: data?.error,
    };
  }
  return { ok: true, replyId: data.id ? String(data.id) : null };
}

export async function privateReplyMetaComment(
  pageToken: string,
  commentId: string,
  text: string
): Promise<{ ok: boolean; messageId: string | null; recipientId: string | null; error?: string; fbError?: unknown }> {
  const res = await fetch(
    `${GRAPH_BASE}/me/messages?access_token=${encodeURIComponent(pageToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { comment_id: commentId },
        message: { text: text.trim() },
      }),
    }
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    return {
      ok: false,
      messageId: null,
      recipientId: null,
      error: data?.error?.message || `Graph API HTTP ${res.status}`,
      fbError: data?.error,
    };
  }
  return {
    ok: true,
    messageId: data.message_id ? String(data.message_id) : null,
    recipientId: data.recipient_id ? String(data.recipient_id) : null,
  };
}

export async function setMetaCommentHidden(
  pageToken: string,
  commentId: string,
  isHidden: boolean
): Promise<{ ok: boolean; isHidden: boolean; error?: string; fbError?: unknown }> {
  const res = await fetch(
    `${GRAPH_BASE}/${encodeURIComponent(commentId)}?access_token=${encodeURIComponent(pageToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_hidden: Boolean(isHidden) }),
    }
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    return {
      ok: false,
      isHidden: Boolean(isHidden),
      error: data?.error?.message || `Graph API HTTP ${res.status}`,
      fbError: data?.error,
    };
  }
  return { ok: true, isHidden: Boolean(isHidden) };
}
