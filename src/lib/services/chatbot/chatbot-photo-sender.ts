import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ChatbotSettings,
  ChatbotTopic,
  MatchedProductContext,
  OutboundProductPhoto,
  PendingHandoff,
} from '@/types';
import {
  getPancakeConfig,
  PANCAKE_MAX_IMAGE_BYTES,
  sendPancakeInboxMedia,
  uploadPancakeMedia,
} from '@/lib/services/pancake/pancake-client';
import { isIndexableImageUrl } from '@/lib/services/product-image-embedding-service';
import { META_AUTO_WINDOW_MS, sendMessengerImage } from './messenger-send-service';

export const MAX_OUTBOUND_PRODUCT_PHOTOS = 4;

const EXPLICIT_PHOTO_WORD_RE = /\b(?:photo|photos|pic|pics|picture|pictures|piktyur|pix|larawan|itsura|hitsura)\b/i;
const VIDEO_WORD_RE = /\b(?:video|videos|vid|vids)\b/i;
const PHOTO_REQUEST_RE =
  /\b(?:photo|photos|pic|pics|picture|pictures|piktyur|pix|larawan|itsura|hitsura|patingin|pa-?tingin|pasilip|pa-?silip)\b|\b(?:sample|actual)\s+(?:of\s+)?(?:pic|pics|photo|photos|picture|pictures)\b|\bsample\s+po\s+ng\s+(?:pic|pics|photo|photos|picture|pictures)\b|\b(?:makita|pakita|ipakita|tingnan|tignan|silipin)\b|\b(?:can\s+i\s+see|may\s+i\s+see|let\s+me\s+see|show\s+me|want\s+to\s+see|wanna\s+see)\b/i;

/**
 * True when the customer is asking to see a product photo/picture/look.
 * Excludes video-only requests and bare "send"/"pasend" without a photo/look cue.
 */
export function isPhotoRequestText(text: string): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  if (VIDEO_WORD_RE.test(clean) && !EXPLICIT_PHOTO_WORD_RE.test(clean)) {
    return false;
  }
  return PHOTO_REQUEST_RE.test(clean);
}

/**
 * Validates model-selected `send_photo_product_ids` against retrieved catalog products,
 * photo-request intent, overdue-layaway/escalation/checker gates, and the 4-photo cap.
 */
export function resolveOutboundProductPhotos(params: {
  requestedProductIds: string[];
  matchedProducts: MatchedProductContext[];
  latestCustomerText: string;
  customerQuestions?: string[];
  hasOverdueLayaway?: boolean;
  shouldEscalate?: boolean;
  allowWithSoftEscalation?: boolean;
  checkerBlocked?: boolean;
  maxPhotos?: number;
}): OutboundProductPhoto[] {
  if (!params.requestedProductIds?.length) return [];
  if (params.hasOverdueLayaway || params.checkerBlocked) return [];
  if (params.shouldEscalate && !params.allowWithSoftEscalation) return [];

  const hasPhotoIntent =
    isPhotoRequestText(params.latestCustomerText) ||
    (params.customerQuestions ?? []).some((q) => isPhotoRequestText(q));
  if (!hasPhotoIntent) return [];

  const productMap = new Map(params.matchedProducts.map((p) => [p.productId, p]));
  const cap = Math.max(1, Math.min(MAX_OUTBOUND_PRODUCT_PHOTOS, params.maxPhotos ?? MAX_OUTBOUND_PRODUCT_PHOTOS));
  const seenUrls = new Set<string>();
  const out: OutboundProductPhoto[] = [];

  for (const rawId of params.requestedProductIds) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id) continue;
    const product = productMap.get(id);
    if (!product || !isIndexableImageUrl(product.imageUrl)) continue;
    const imageUrl = String(product.imageUrl).trim();
    if (seenUrls.has(imageUrl)) continue;
    seenUrls.add(imageUrl);
    out.push({ productId: product.productId, productName: product.name, imageUrl });
    if (out.length >= cap) break;
  }

  return out;
}

/**
 * Downloads an HTTPS image under Pancake's 500 KB upload limit, falling back to
 * Supabase Image Transformation (`/storage/v1/render/image/public/`) when needed.
 */
export async function fetchImageUnderPancakeLimit(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
  const cleanUrl = (rawUrl || '').trim();
  if (!cleanUrl.startsWith('https://')) return null;

  const tryFetch = async (url: string) => {
    if (!url.startsWith('https://')) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetchImpl(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || 'image/jpeg';
      if (!mimeType.startsWith('image/')) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > PANCAKE_MAX_IMAGE_BYTES) return null;
      const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
      return { buffer: buf, filename: `chatbot-product.${ext}`, mimeType };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const direct = await tryFetch(cleanUrl);
  if (direct) return direct;

  if (cleanUrl.includes('/storage/v1/object/public/')) {
    const resizedBase = cleanUrl.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/');
    const sep = resizedBase.includes('?') ? '&' : '?';
    for (const qs of ['width=800&quality=75', 'width=600&quality=65', 'width=480&quality=60']) {
      const resized = await tryFetch(`${resizedBase}${sep}${qs}`);
      if (resized) return resized;
    }
  }

  return null;
}

export type SaveBotPhotoLogFn = (
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string | null;
    text: string;
    channel: 'pancake' | 'meta';
    fbMid: string | null;
    sendStartedMs: number;
    replyId?: string | null;
    extraMeta?: Record<string, unknown>;
  }
) => Promise<void>;

/**
 * Sends resolved catalog product photos via Pancake (upload + 1-photo-per-call `sendPancakeInboxMedia`)
 * or Meta Graph API fallback, logging each sent photo echo-safely in `conversation_logs`.
 */
export async function sendChatbotProductPhotos(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string | null;
    replyId?: string | null;
    photos: OutboundProductPhoto[];
    lastCustomerMsgAt?: string | null;
    nowMs?: number;
    isAutomated?: boolean;
    fetchImpl?: typeof fetch;
    uploadFn?: typeof uploadPancakeMedia;
    sendMediaFn?: typeof sendPancakeInboxMedia;
    sendMetaImageFn?: typeof sendMessengerImage;
    logSentRowFn?: SaveBotPhotoLogFn;
  }
): Promise<{
  ok: boolean;
  channel: 'pancake' | 'meta';
  sentPhotos: OutboundProductPhoto[];
  messageIds: string[];
  errors: string[];
}> {
  const cfg = getPancakeConfig();
  const usePancake = cfg.configured || Boolean(params.uploadFn || params.sendMediaFn);
  const channel: 'pancake' | 'meta' = usePancake ? 'pancake' : 'meta';
  const isAutomated = params.isAutomated ?? true;

  if (!params.photos.length) {
    return { ok: false, channel, sentPhotos: [], messageIds: [], errors: ['No photos provided.'] };
  }

  if (isAutomated) {
    const lastMs = params.lastCustomerMsgAt ? new Date(params.lastCustomerMsgAt).getTime() : NaN;
    const nowMs = params.nowMs ?? Date.now();
    if (!Number.isFinite(lastMs) || nowMs - lastMs > META_AUTO_WINDOW_MS) {
      return {
        ok: false,
        channel,
        sentPhotos: [],
        messageIds: [],
        errors: ['Blocked by Meta 24-hour messaging window for automated photo replies.'],
      };
    }
  }

  const logFn: SaveBotPhotoLogFn =
    params.logSentRowFn ??
    (await import('./chatbot-auto-dispatch')).saveBotSentLogRow;

  const sentPhotos: OutboundProductPhoto[] = [];
  const messageIds: string[] = [];
  const errors: string[] = [];

  if (usePancake) {
    const uploadFn = params.uploadFn ?? uploadPancakeMedia;
    const sendMediaFn = params.sendMediaFn ?? sendPancakeInboxMedia;

    const prepared = await Promise.all(
      params.photos.map(async (photo) => {
        const img = await fetchImageUnderPancakeLimit(photo.imageUrl, params.fetchImpl);
        if (!img) {
          return { photo, contentId: null as string | null, error: `Could not download/resize photo for ${photo.productName}` };
        }
        const up = await uploadFn(img);
        if (!up.ok || !up.contentId) {
          return { photo, contentId: null as string | null, error: up.error || `Pancake upload failed for ${photo.productName}` };
        }
        return { photo, contentId: up.contentId, error: null as string | null };
      })
    );

    for (const item of prepared) {
      if (!item.contentId) {
        if (item.error) errors.push(item.error);
        continue;
      }
      const sendStartedMs = Date.now();
      const sendRes = await sendMediaFn({ psid: params.psid, contentIds: [item.contentId] });
      if (!sendRes.ok) {
        errors.push(sendRes.error || `Pancake media send failed for ${item.photo.productName}`);
        continue;
      }
      sentPhotos.push(item.photo);
      if (sendRes.messageId) messageIds.push(sendRes.messageId);
      await logFn(supabase, {
        psid: params.psid,
        customerName: params.customerName,
        text: '[Sent a photo]',
        channel: 'pancake',
        fbMid: sendRes.messageId,
        sendStartedMs,
        replyId: params.replyId,
        extraMeta: {
          bot_sent_photo: true,
          image_url: item.photo.imageUrl,
          product_id: item.photo.productId,
          product_name: item.photo.productName,
        },
      });
    }

    return { ok: sentPhotos.length > 0, channel: 'pancake', sentPhotos, messageIds, errors };
  }

  const sendMetaFn = params.sendMetaImageFn ?? sendMessengerImage;
  for (const photo of params.photos) {
    const sendStartedMs = Date.now();
    const res = await sendMetaFn(supabase, {
      psid: params.psid,
      imageUrl: photo.imageUrl,
      isAutomated,
      lastCustomerMsgAt: params.lastCustomerMsgAt,
      nowMs: params.nowMs,
    });
    if (!res.ok) {
      errors.push(res.error || `Meta image send failed for ${photo.productName}`);
      continue;
    }
    sentPhotos.push(photo);
    if (res.messageId) messageIds.push(res.messageId);
    await logFn(supabase, {
      psid: params.psid,
      customerName: params.customerName,
      text: '[Sent a photo]',
      channel: 'meta',
      fbMid: res.messageId,
      sendStartedMs,
      replyId: params.replyId,
      extraMeta: {
        bot_sent_photo: true,
        image_url: photo.imageUrl,
        product_id: photo.productId,
        product_name: photo.productName,
      },
    });
  }

  return { ok: sentPhotos.length > 0, channel: 'meta', sentPhotos, messageIds, errors };
}

/**
 * When all outbound product photos fail to deliver, hands off to sales so the customer
 * gets an honest holding message instead of a broken photo promise.
 */
export async function escalateFailedPhotoDelivery(
  supabase: SupabaseClient,
  params: {
    settings: ChatbotSettings;
    psid: string;
    customerId: string | null;
    customerName: string | null;
    replyId: string;
    topic: ChatbotTopic;
    confidence: number;
    draftReply: string;
    photoGuarded: boolean;
    photoDraftReplaced: boolean;
    chatExcerpt: string;
    attachmentUrl: string | null;
    sourceLogIds: string[];
    lastCustomerMsgAt: string | null;
    checkHumanSinceAt?: string | null;
    classifiedLogIds?: string[];
    copilotAlreadyStaged: boolean;
    activePending: PendingHandoff | null;
    nowIso: string;
  }
): Promise<void> {
  const [{ dispatchEscalationHandoff }, { upsertPendingHandoff }, { savePendingHandoffSession }] = await Promise.all([
    import('./chatbot-escalation-handoff'),
    import('./chatbot-pending-handoff'),
    import('./chatbot-escalation-card'),
  ]);
  const photoReason = 'Product photo delivery failed — sales team to send photo manually.';
  const photoHandoff = await dispatchEscalationHandoff(supabase, {
    settings: params.settings,
    psid: params.psid,
    customerId: params.customerId,
    customerName: params.customerName,
    replyId: params.replyId,
    topic: params.topic,
    confidence: params.confidence,
    escalationReason: photoReason,
    draftReply: params.draftReply,
    photoGuarded: params.photoGuarded,
    photoDraftReplaced: params.photoDraftReplaced,
    chatExcerpt: params.chatExcerpt,
    attachmentUrl: params.attachmentUrl,
    sourceLogIds: params.sourceLogIds,
    lastCustomerMsgAt: params.lastCustomerMsgAt,
    checkHumanSinceAt: params.checkHumanSinceAt,
    classifiedLogIds: params.classifiedLogIds,
    copilotAlreadyStaged: params.copilotAlreadyStaged,
    escalationKind: 'soft',
    skipHandoverWatch: Boolean(params.activePending?.items.length),
    skipTelegram: Boolean(params.activePending?.items.length),
  });
  const { pending: nextPending } = upsertPendingHandoff(params.activePending, {
    questions: ['photo ng item'],
    reason: photoReason,
    cardId: photoHandoff.copilotActionId ?? null,
    nowIso: params.nowIso,
    holdingSent: Boolean(photoHandoff.holdingReplySent),
  });
  await savePendingHandoffSession(supabase, params.psid, nextPending, params.nowIso);
}
