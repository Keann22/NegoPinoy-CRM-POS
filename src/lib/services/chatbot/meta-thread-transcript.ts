import { isPaymentReceiptCaption, namesAProduct } from './chatbot-product-ranking';
import {
  isMetaHandoffMessage,
  isMetaSystemOrNoise,
  type MetaThreadClassification,
  type ThreadLogRow,
} from './meta-thread-state';

const META_HANDOFF_INLINE_RE =
  /(connected you with|i'?ve connected|i have connected|na-?connect na (po )?kita|naikonekta|ikinonekta|transferred you|someone from our team|our team will|team will (help|assist|get back|reply)|isang (team member|agent)|sasagutin (po )?kayo ng|ipapasa ko)/i;

const BOT_HOLDING_OR_REASSURANCE_RE =
  /(?:sandali lang po,\s*(?:ipinasa|ipapasa) ko na po|hinihintay pa po namin ang sagot ng aming sales team|naipasa ko na po sa aming sales team|sandali lang po,\s*ipapasa ko lang sa aming sales team)/i;

export function isBotHoldingOrReassuranceMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  return BOT_HOLDING_OR_REASSURANCE_RE.test(text.trim());
}

/**
 * Messenger stickers (the thumbs-up included) come in as image attachments, so they are saved
 * as photos: 360 of 1,098 customer "photos" in the 30 days to 2026-12-09. Facebook serves them
 * from its sticker path (/t39.1997-6/). A sticker isn't a product photo to match.
 */
export function isStickerImageUrl(url: string | null | undefined): boolean {
  return Boolean(url && /\/t39\.1997-6\//.test(url));
}

/**
 * The conversation BEFORE the unanswered messages (already handled), newest 30 lines at most
 * (used to be 14, so sizes/names given earlier dropped out). The unanswered messages go to
 * the prompt separately.
 */
export function earlierTranscriptText(
  transcript: MetaThreadClassification['cleanTranscript'],
  firstUnansweredAt: string | null,
  opts: { maxLines?: number; maxChars?: number } = {}
): string {
  const cutoff = firstUnansweredAt ? new Date(firstUnansweredAt).getTime() : Infinity;
  const newestMs = transcript.reduce((max, t) => {
    const ms = new Date(t.createdAt).getTime();
    return Number.isFinite(ms) && ms > max ? ms : max;
  }, 0);
  const refMs = Number.isFinite(cutoff) && cutoff < Infinity ? cutoff : newestMs || Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  const lines = transcript
    .filter((t) => new Date(t.createdAt).getTime() < cutoff)
    .slice(-(opts.maxLines ?? 30))
    .map((t) => {
      const role = t.sender === 'customer' ? 'CUSTOMER' : 'OUR PAGE (sales or Meta AI)';
      const lineMs = new Date(t.createdAt).getTime();
      if (Number.isFinite(lineMs) && refMs - lineMs > sevenDaysMs) {
        const dateTag = new Date(t.createdAt).toLocaleDateString('en-PH', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'Asia/Manila',
        });
        return `[${role} · ${dateTag}]: ${t.text}`;
      }
      return `[${role}]: ${t.text}`;
    });
  const maxChars = opts.maxChars ?? 5000;
  while (lines.length > 1 && lines.join('\n').length > maxChars) lines.shift();
  return lines.join('\n');
}

function photoMicroBurstCaption<T extends ThreadLogRow>(
  logsChron: T[],
  photoIdx: number,
  maxForwardIdx: number
): string {
  const photoRow = logsChron[photoIdx];
  const photoMs = new Date(photoRow.created_at).getTime();
  const isNonStickerPhoto = (r: T) => {
    const rawImg = r.metadata?.image_url ? String(r.metadata.image_url).trim() : '';
    if (isStickerImageUrl(rawImg)) return false;
    return Boolean(rawImg) || (r.message_text || '').trim() === '[Sent a photo]';
  };
  const parts: string[] = [];

  for (let j = photoIdx - 1; j >= 0; j--) {
    const r = logsChron[j];
    const t = (r.message_text || '').trim();
    if (isMetaSystemOrNoise(t)) continue;
    const rMs = new Date(r.created_at).getTime();
    if (Number.isFinite(photoMs) && Number.isFinite(rMs) && photoMs - rMs > 120_000) break;
    if (r.sender_type !== 'customer') {
      if (r.metadata?.sent_by_bot === true || META_HANDOFF_INLINE_RE.test(t)) continue;
      break;
    }
    if (isNonStickerPhoto(r)) break;
    if (t && t !== '[Sent a photo]' && t !== '[Sent a sticker]') parts.unshift(t);
  }

  const ownText = (photoRow.message_text || '').trim();
  if (ownText && ownText !== '[Sent a photo]' && ownText !== '[Sent a sticker]') parts.push(ownText);

  for (let j = photoIdx + 1; j <= maxForwardIdx; j++) {
    const r = logsChron[j];
    const t = (r.message_text || '').trim();
    if (isMetaSystemOrNoise(t)) continue;
    const rMs = new Date(r.created_at).getTime();
    if (Number.isFinite(photoMs) && Number.isFinite(rMs) && rMs - photoMs > 120_000) break;
    if (r.sender_type !== 'customer') {
      if (r.metadata?.sent_by_bot === true || META_HANDOFF_INLINE_RE.test(t)) continue;
      break;
    }
    if (isNonStickerPhoto(r)) break;
    if (t && t !== '[Sent a photo]' && t !== '[Sent a sticker]') parts.push(t);
  }

  return parts.join('\n');
}

/**
 * Finds the most recent non-receipt customer photo URL in `customerLines`, or carries over
 * an unanswered photo sent shortly before in `logsChron` (e.g. customer sent `[Sent a photo]`
 * followed by `"Hi po.magkano po ganito"` across a Meta handover or separate burst).
 */
export function pickRecentCustomerImageUrl<T extends ThreadLogRow>(
  logsChron: T[],
  customerLines: T[],
  maxLookbackMinutes = 15
): string | null {
  for (let i = customerLines.length - 1; i >= 0; i--) {
    const img = customerLines[i]?.metadata?.image_url ? String(customerLines[i].metadata!.image_url).trim() : '';
    if (img && !isStickerImageUrl(img)) return img;
  }

  if (customerLines.length === 0) return null;
  const newestCreatedAt = customerLines[customerLines.length - 1]?.created_at;
  const latestCustomerMs = newestCreatedAt ? new Date(newestCreatedAt).getTime() : NaN;
  if (!Number.isFinite(latestCustomerMs)) return null;

  const firstBurstId = customerLines[0]?.id;
  const firstBurstIdx = firstBurstId ? logsChron.findIndex((l) => l.id === firstBurstId) : -1;
  const startIdx = firstBurstIdx >= 0 ? firstBurstIdx - 1 : logsChron.length - 1;
  const maxLookbackMs = maxLookbackMinutes * 60_000;

  for (let i = startIdx; i >= 0; i--) {
    const row = logsChron[i];
    const rowMs = new Date(row.created_at).getTime();
    if (Number.isFinite(rowMs) && latestCustomerMs - rowMs > maxLookbackMs) break;
    const text = (row.message_text || '').trim();
    if (isMetaSystemOrNoise(text)) continue;

    if (row.sender_type !== 'customer') {
      if (row.metadata?.sent_by_bot === true || META_HANDOFF_INLINE_RE.test(text)) continue;
      break;
    }

    const img = row.metadata?.image_url ? String(row.metadata.image_url).trim() : '';
    if (img && !isStickerImageUrl(img)) {
      const caption = photoMicroBurstCaption(logsChron, i, startIdx);
      if (!isPaymentReceiptCaption(caption)) return img;
    }
  }
  return null;
}

/**
 * The last few chat lines before the customer's latest burst, for the product search fallback
 * (the product is often named only earlier: by Meta's AI, an ad card or sales), plus the
 * timestamp of the newest product-naming line so a newer ad click can take precedence.
 */
export function chatContextForSearchWithMeta(
  transcript: MetaThreadClassification['cleanTranscript'],
  latestCustomerText: string,
  opts: { referenceAt?: string | null; maxAgeDays?: number } = {}
): { text: string; latestAt: string | null } {
  const burst = new Set(latestCustomerText.split('\n').map((s) => s.trim()));
  const maxAgeMs = (opts.maxAgeDays ?? 14) * 24 * 60 * 60 * 1000;
  const parsedRef = opts.referenceAt ? new Date(opts.referenceAt).getTime() : NaN;
  const maxTranscriptMs = transcript.reduce((max, t) => {
    const ms = new Date(t.createdAt).getTime();
    return Number.isFinite(ms) && ms > max ? ms : max;
  }, 0);
  const refMs = Number.isFinite(parsedRef) ? parsedRef : maxTranscriptMs || Date.now();

  const kept = transcript
    .filter((t) => {
      const trimmed = t.text.trim();
      if (!trimmed || trimmed === '[Sent a photo]' || burst.has(trimmed)) return false;
      if (t.sender !== 'customer' && (isMetaHandoffMessage(trimmed) || BOT_HOLDING_OR_REASSURANCE_RE.test(trimmed))) {
        return false;
      }
      const ms = new Date(t.createdAt).getTime();
      if (Number.isFinite(ms) && refMs - ms > maxAgeMs) return false;
      return true;
    })
    .slice(-8);

  const text = kept
    .map((t) => t.text)
    .join('\n')
    .slice(-900);

  let latestAt: string | null = null;
  for (let i = kept.length - 1; i >= 0; i--) {
    if (namesAProduct(kept[i].text)) {
      latestAt = kept[i].createdAt;
      break;
    }
  }
  if (!latestAt && kept.length > 0) {
    latestAt = kept[kept.length - 1].createdAt;
  }

  return { text, latestAt };
}

/**
 * The last few chat lines before the customer's latest burst, for the product search fallback
 * (the product is often named only earlier: by Meta's AI, an ad card or sales).
 * Capped to `maxAgeDays` (default 14d) so stale messages from months ago never hijack vague inquiries.
 */
export function chatContextForSearch(
  transcript: MetaThreadClassification['cleanTranscript'],
  latestCustomerText: string,
  opts: { referenceAt?: string | null; maxAgeDays?: number } = {}
): string {
  return chatContextForSearchWithMeta(transcript, latestCustomerText, opts).text;
}
