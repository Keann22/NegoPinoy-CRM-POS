import crypto from 'node:crypto';
import { isStickerImageUrl } from '@/lib/services/chatbot/meta-thread-state';

export interface ParsedPancakeMessage {
  pageId: string;
  conversationId: string;
  messageId: string;
  psid: string;
  customerName: string | null;
  senderType: 'customer' | 'agent';
  text: string;
  imageUrl: string | null;
  createdAt: string;
  adReferral: {
    adTitle: string | null;
    photoUrl: string | null;
    adId: string | null;
    raw: Record<string, unknown>;
  } | null;
}

export type PancakeParseResult =
  | { ignored: true; reason: string }
  | { ignored: false; message: ParsedPancakeMessage };

/** Constant-time comparison for `PANCAKE_WEBHOOK_SECRET`. */
export function verifyPancakeWebhookSecret(
  provided: string | null | undefined,
  expected: string | null | undefined
): boolean {
  const a = (provided || '').trim();
  const b = (expected || '').trim();
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Pancake sends naive UTC timestamps like `"2024-12-25T11:06:07.000000"`.
 * Appends `Z` when no timezone offset is present so JS `Date` parses it as UTC, not server local time.
 */
export function normalizePancakeTimestamp(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return new Date().toISOString();
  }
  const s = raw.trim();
  const withTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) ? s : `${s}Z`;
  const parsed = new Date(withTz);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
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

function stripBasicHtml(raw: string): string {
  return raw
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractAttachmentInfo(
  attachments: unknown,
  msg: Record<string, unknown>
): { imageUrl: string | null; fallbackText: string | null } {
  if (msg.sticker_id) {
    return { imageUrl: null, fallbackText: '[Sent a sticker]' };
  }

  let sawSticker = false;
  let sawPhotoWithoutUrl = false;
  let firstOtherType: string | null = null;

  if (Array.isArray(attachments)) {
    for (const raw of attachments) {
      const item = asObj(raw);
      if (!item) continue;
      const type = (asStr(item.type) || '').toLowerCase();
      const payload = asObj(item.payload);
      const media = asObj(item.media);
      const mediaImg = asObj(media?.image);
      const url =
        asStr(item.url) ||
        asStr(item.file_url) ||
        asStr(payload?.url) ||
        asStr(mediaImg?.src);

      const isSticker =
        type === 'sticker' ||
        Boolean(item.sticker_id || payload?.sticker_id || item.render_as_sticker || payload?.render_as_sticker) ||
        isStickerImageUrl(url);

      if (isSticker) {
        sawSticker = true;
        continue;
      }

      const mime = (asStr(item.mime_type) || asStr(item.file_type) || '').toLowerCase();
      if (mime && !mime.startsWith('image/')) {
        if (!firstOtherType) {
          firstOtherType = mime.split('/')[0] || 'file';
        }
        continue;
      }

      const isImageType = !type || type === 'photo' || type === 'image';
      if (isImageType) {
        if (url && /^https?:\/\//i.test(url)) {
          return { imageUrl: url, fallbackText: '[Sent a photo]' };
        }
        if (type === 'photo' || type === 'image' || mime.startsWith('image/')) {
          sawPhotoWithoutUrl = true;
        }
        continue;
      }

      if (type && !firstOtherType) {
        firstOtherType = type;
      }
    }
  }

  if (sawSticker) {
    return { imageUrl: null, fallbackText: '[Sent a sticker]' };
  }
  if (sawPhotoWithoutUrl) {
    return { imageUrl: null, fallbackText: '[Sent a photo]' };
  }
  if (firstOtherType) {
    return { imageUrl: null, fallbackText: `[Sent an attachment: ${firstOtherType}]` };
  }
  return { imageUrl: null, fallbackText: null };
}

/** Parses Pancake's `messaging` webhook payload into a normalized inbox message. */
export function parsePancakeMessagingWebhook(payload: unknown): PancakeParseResult {
  const root = asObj(payload);
  if (!root) return { ignored: true, reason: 'Invalid JSON payload' };

  const eventType = asStr(root.event_type);
  if (eventType && eventType !== 'messaging') {
    return { ignored: true, reason: `Ignored event_type=${eventType}` };
  }

  const data = asObj(root.data) ?? root;
  const msg = asObj(data.message);
  const conv = asObj(data.conversation);
  if (!msg) return { ignored: true, reason: 'No message object in payload' };

  const msgType = (asStr(msg.type) || asStr(conv?.type) || 'INBOX').toUpperCase();
  if (msgType !== 'INBOX') {
    return { ignored: true, reason: `Ignored non-INBOX message type=${msgType}` };
  }
  if (msg.is_removed === true) {
    return { ignored: true, reason: 'Ignored removed message' };
  }

  const pageId = asIdStr(msg.page_id) || asIdStr(root.page_id) || asIdStr(conv?.page_id);
  const conversationId = asIdStr(msg.conversation_id) || asIdStr(conv?.id);
  const messageId = asIdStr(msg.id);
  if (!pageId || !conversationId || !messageId) {
    return { ignored: true, reason: 'Missing page_id, conversation_id, or message.id' };
  }

  const from = asObj(msg.from);
  const convFrom = asObj(conv?.from);
  const convFirstCustomer = Array.isArray(conv?.customers) ? asObj(conv.customers[0]) : null;
  const fromId = asIdStr(from?.id);
  if (!fromId) {
    return { ignored: true, reason: 'Missing message.from.id' };
  }
  const senderType: 'customer' | 'agent' = fromId === pageId ? 'agent' : 'customer';

  const prefix = `${pageId}_`;
  const strippedConvPsid = conversationId.startsWith(prefix) ? conversationId.slice(prefix.length) : null;
  const convFromId = asIdStr(convFrom?.id);
  const convCustId = asIdStr(convFirstCustomer?.fb_id) || asIdStr(convFirstCustomer?.id);
  const psid =
    (senderType === 'customer' ? fromId : null) ||
    (convFromId && convFromId !== pageId ? convFromId : null) ||
    (convCustId && convCustId !== pageId ? convCustId : null) ||
    strippedConvPsid;

  if (!psid) {
    return { ignored: true, reason: 'Could not determine customer PSID' };
  }

  const customerName =
    (senderType === 'customer' ? asStr(from?.name) : null) ||
    (convFromId !== pageId ? asStr(convFrom?.name) : null) ||
    asStr(convFirstCustomer?.name);

  const att = extractAttachmentInfo(msg.attachments, msg);
  const origText = asStr(msg.original_message);
  const htmlFallback = asStr(msg.message);
  const rawText = origText || (htmlFallback ? stripBasicHtml(htmlFallback) : '') || '';
  const text = rawText || att.fallbackText || '';
  if (!text) {
    return { ignored: true, reason: 'Empty message with no supported attachment' };
  }
  const imageUrl = att.imageUrl;

  const post = asObj(data.post);
  const adIds = Array.isArray(conv?.ad_ids) ? conv.ad_ids : [];
  const adId = asIdStr(adIds[0]) || asIdStr(msg.ad_id) || null;
  const postTitle = asStr(post?.message);
  const postAttachments = asObj(post?.attachments);
  const postData = Array.isArray(postAttachments?.data) ? asObj(postAttachments.data[0]) : null;
  const postTarget = asObj(postData?.target);
  const adPhoto = asStr(postTarget?.thumbnail) || asStr(postTarget?.url) || null;
  const adReferral =
    adId || postTitle || adPhoto
      ? {
          adTitle: postTitle,
          photoUrl: adPhoto,
          adId,
          raw: { ad_ids: adIds, msg_ad_id: asIdStr(msg.ad_id), post },
        }
      : null;

  return {
    ignored: false,
    message: {
      pageId,
      conversationId,
      messageId,
      psid,
      customerName,
      senderType,
      text,
      imageUrl,
      createdAt: normalizePancakeTimestamp(asStr(msg.inserted_at)),
      adReferral,
    },
  };
}
