import type { SupabaseClient } from '@supabase/supabase-js';
import { isMetaSystemNotice } from '@/lib/meta-system-notice';
import {
  isMetaHandoffMessage,
  isMetaSystemOrNoise,
  isStickerImageUrl,
  isTransferTriggerMessage,
  type ThreadLogRow,
} from '@/lib/services/chatbot/meta-thread-state';

/** Covers overnight + full Sunday through Monday morning without flooding old chats. */
export const COPILOT_PAYMENT_CATCHUP_HOURS = 36;
const MAX_CATCHUP_ROWS = 400;

export interface CatchupMessage {
  id: string;
  text: string;
  createdAt: string;
  imageUrl: string | null;
}

export interface CatchupBurst {
  psid: string;
  logIds: string[];
  messages: CatchupMessage[];
  chatExcerpt: string;
  attachmentUrl: string | null;
  sortMs: number;
}

const PLACEHOLDER_TEXT_RE = /^\[Sent (?:a photo|a sticker|an attachment:[^\]]*)\]$/i;

const PAYMENT_COMPLETED_HINT_RE =
  /\b(g-?cash|maya|paymaya|bpi|bdo|unionbank|seabank|gotyme|taptap|palawan|cebuana|instapay|pesonet|resibo|receipt|proof\s+of\s+payment|transferred|transfer\s*na|nakapag[\s-]*send|nag[\s-]*send|na[\s-]*send|sinend|nagbayad|nabayaran|bayad\s+na|paid\s+na|hulog|nahulog|deposit(?:ed)?|remit(?:tance)?|ref(?:erence)?\s*(?:no\.?|#|number)?\s*[:#]?\s*\d{6,})\b/i;

const PAYMENT_QUESTION_RE = /\b(saan|san|pano|paano|magkano|mgkno|hm|how\s+much)\b/i;
const EXPLICIT_SENT_PAID_RE =
  /\b(nakapag[\s-]*send|nag[\s-]*send\s+na|na[\s-]*send\s+(?:na|ko|q)|sinend\s+(?:ko|na)|nagbayad\s+na|nabayaran\s+na|bayad\s+na|paid\s+na|transferred\s+na|nahulog\s+na)\b/i;
const EXPLICIT_REF_RE = /\bref(?:erence)?\s*(?:no\.?|#|number)?\s*[:#]?\s*([A-Z0-9-]{6,})\b/i;
const TX_DIGITS_RE = /\b\d{10,16}\b/;
const PAYMENT_CHANNEL_WORD_RE =
  /\b(g-?cash|maya|bpi|bdo|seabank|gotyme|unionbank|bank|transfer|bayad|paid|hulog|ref|sent|send)\b/i;

const OBVIOUS_NON_PAYMENT_PHOTO_RE =
  /\b(get\s+started|hm\b|how\s+much|magkano|mgknu|price|presyo|view\s+details|available|avail|received\s+(?:my|ko|na)|nareceive|narcve|nakuha\s+na|nkuha\s+n|nayupi|basag|sira|damage|kuha\s+po\s+ako|order\s+(?:po\s+)?ako|pabili|pa-?order|gusto\s+k(?:o)?|yang\s+\w+\s+po\s+ang\s+gusto)\b/i;

function normalizeCatchupMessage(
  messageText: string | null | undefined,
  metadata: Record<string, unknown> | null
): { text: string; imageUrl: string | null } {
  const text = String(messageText || '').trim();
  const imageUrl = typeof metadata?.image_url === 'string' ? metadata.image_url : null;
  if (!isStickerImageUrl(imageUrl)) return { text, imageUrl };
  return { text: text === '[Sent a photo]' || !text ? '[Sent a sticker]' : text, imageUrl: null };
}

/**
 * Returns true if an unanalyzed off-hours burst looks like a payment proof or payment
 * confirmation that should be caught up, while skipping product/damage/question noise.
 */
export function isPaymentCatchupCandidate(
  messages: Array<{ text: string; imageUrl: string | null }>
): boolean {
  const hasPhoto = messages.some((m) => Boolean(m.imageUrl && !isStickerImageUrl(m.imageUrl)));
  const combined = messages
    .map((m) => m.text.trim())
    .filter((t) => Boolean(t) && !PLACEHOLDER_TEXT_RE.test(t))
    .join(' ')
    .trim();

  if (hasPhoto) {
    if (PAYMENT_COMPLETED_HINT_RE.test(combined)) return true;
    if (!combined) return true;
    if (OBVIOUS_NON_PAYMENT_PHOTO_RE.test(combined)) return false;
    return true;
  }

  if (!combined || PAYMENT_QUESTION_RE.test(combined)) return false;
  if (EXPLICIT_SENT_PAID_RE.test(combined)) return true;

  const refMatch = combined.match(EXPLICIT_REF_RE);
  if (refMatch && (refMatch[1].match(/\d/g)?.length ?? 0) >= 6) return true;

  return TX_DIGITS_RE.test(combined) && PAYMENT_CHANNEL_WORD_RE.test(combined);
}

/**
 * Returns true if a real human sales reply (not Meta AI, bot, follow-up, or system notice)
 * was sent after `burstLastMs`.
 */
export function hasRealHumanReplyAfter(postAgentRows: ThreadLogRow[], burstLastMs: number): boolean {
  const sorted = [...postAgentRows].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );
  const transferTimes = sorted
    .filter((r) => isTransferTriggerMessage(r.message_text))
    .map((r) => new Date(r.created_at).getTime())
    .filter(Number.isFinite);

  for (const r of sorted) {
    const rowMs = new Date(r.created_at).getTime();
    if (!Number.isFinite(rowMs) || rowMs <= burstLastMs) continue;
    if (r.sender_type === 'customer') continue;

    const meta = (r.metadata && typeof r.metadata === 'object' ? r.metadata : null) as Record<string, unknown> | null;
    if (meta?.delivery === 'failed' || meta?.sent_by_bot === true || meta?.source === 'crm_followup') continue;
    if (isMetaSystemOrNoise(r.message_text) || isMetaHandoffMessage(r.message_text)) continue;

    const isMetaFarewellBeforeTransfer = transferTimes.some((t) => t >= rowMs && t <= rowMs + 15_000);
    if (isMetaFarewellBeforeTransfer) continue;

    return true;
  }
  return false;
}

/**
 * Finds unanalyzed customer payment-proof bursts in the 2h-36h off-hours window that have
 * not yet been answered by human sales staff or turned into a `payment_proof` Copilot card.
 */
export async function findPaymentCatchupBursts(
  supabase: SupabaseClient,
  opts: {
    excludePsids: Set<string>;
    maxBursts: number;
    quietMs: number;
    normalWindowHours: number;
    catchupHours?: number;
    maxScanAttempts?: number;
  }
): Promise<{ catchupBursts: CatchupBurst[]; handledLogIds: string[] }> {
  const catchupHours = Math.max(
    opts.normalWindowHours + 1,
    Math.min(48, opts.catchupHours ?? COPILOT_PAYMENT_CATCHUP_HOURS)
  );
  const now = Date.now();
  const windowEndIso = new Date(now - opts.normalWindowHours * 3600 * 1000).toISOString();
  const windowStartIso = new Date(now - catchupHours * 3600 * 1000).toISOString();

  const { data, error } = await supabase
    .from('conversation_logs')
    .select('id, customer_psid, message_text, created_at, metadata')
    .eq('sender_type', 'customer')
    .is('ai_analyzed_at', null)
    .lt('ai_scan_attempts', opts.maxScanAttempts ?? 3)
    .gte('created_at', windowStartIso)
    .lt('created_at', windowEndIso)
    .order('created_at', { ascending: false })
    .limit(MAX_CATCHUP_ROWS);
  if (error) throw error;

  const byPsid = new Map<string, CatchupMessage[]>();
  for (const row of [...(data ?? [])].reverse()) {
    const psid = String(row.customer_psid || '').trim();
    if (!psid || opts.excludePsids.has(psid)) continue;
    if (isMetaSystemNotice(row.message_text)) continue;

    const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : null) as Record<string, unknown> | null;
    const { text, imageUrl } = normalizeCatchupMessage(row.message_text, meta);
    const list = byPsid.get(psid) || [];
    list.push({ id: String(row.id), text, createdAt: String(row.created_at), imageUrl });
    byPsid.set(psid, list);
  }

  const candidatePsids: string[] = [];
  let minBurstFirstMs = Infinity;
  let minBurstLastMs = Infinity;

  for (const [psid, msgs] of byPsid.entries()) {
    const firstMs = new Date(msgs[0].createdAt).getTime();
    const lastMs = new Date(msgs[msgs.length - 1].createdAt).getTime();
    if (now - lastMs < opts.quietMs) continue;
    if (!isPaymentCatchupCandidate(msgs)) continue;
    candidatePsids.push(psid);
    if (firstMs < minBurstFirstMs) minBurstFirstMs = firstMs;
    if (lastMs < minBurstLastMs) minBurstLastMs = lastMs;
  }

  if (candidatePsids.length === 0) {
    return { catchupBursts: [], handledLogIds: [] };
  }

  const [{ data: agentRows, error: agentErr }, { data: actionRows, error: actionErr }] = await Promise.all([
    supabase
      .from('conversation_logs')
      .select('id, customer_psid, sender_type, message_text, created_at, metadata')
      .in('customer_psid', candidatePsids)
      .neq('sender_type', 'customer')
      .gte('created_at', new Date(minBurstLastMs).toISOString())
      .order('created_at', { ascending: true })
      .limit(candidatePsids.length * 15),
    supabase
      .from('messenger_ai_actions')
      .select('psid, created_at')
      .in('psid', candidatePsids)
      .eq('action_type', 'payment_proof')
      .gte('created_at', new Date(minBurstFirstMs).toISOString())
      .limit(200),
  ]);
  if (agentErr) throw agentErr;
  if (actionErr) throw actionErr;

  const agentByPsid = new Map<string, ThreadLogRow[]>();
  for (const row of agentRows ?? []) {
    const psid = String(row.customer_psid || '').trim();
    if (!psid) continue;
    const list = agentByPsid.get(psid) || [];
    list.push({
      id: String(row.id),
      sender_type: String(row.sender_type),
      message_text: row.message_text ? String(row.message_text) : null,
      created_at: String(row.created_at),
      metadata: (row.metadata && typeof row.metadata === 'object' ? row.metadata : null) as Record<string, unknown> | null,
    });
    agentByPsid.set(psid, list);
  }

  const latestActionMsByPsid = new Map<string, number>();
  for (const row of actionRows ?? []) {
    const psid = String(row.psid || '').trim();
    const ms = new Date(String(row.created_at)).getTime();
    if (!psid || !Number.isFinite(ms)) continue;
    const prev = latestActionMsByPsid.get(psid) ?? -Infinity;
    if (ms > prev) latestActionMsByPsid.set(psid, ms);
  }

  const catchupBursts: CatchupBurst[] = [];
  const handledLogIds: string[] = [];

  for (const psid of candidatePsids) {
    const msgs = byPsid.get(psid)!;
    const firstMs = new Date(msgs[0].createdAt).getTime();
    const lastMs = new Date(msgs[msgs.length - 1].createdAt).getTime();
    const existingActionMs = latestActionMsByPsid.get(psid) ?? -Infinity;

    if (existingActionMs >= firstMs || hasRealHumanReplyAfter(agentByPsid.get(psid) ?? [], lastMs)) {
      handledLogIds.push(...msgs.map((m) => m.id));
      continue;
    }

    const attachmentUrl = [...msgs].reverse().find((m) => m.imageUrl)?.imageUrl ?? null;
    const chatExcerpt = msgs
      .map((m) => `${m.text}${m.imageUrl && !m.text.includes('photo') ? ' [photo]' : ''}`)
      .filter(Boolean)
      .join('\n')
      .slice(0, 1200);

    catchupBursts.push({
      psid,
      logIds: msgs.map((m) => m.id),
      messages: msgs,
      chatExcerpt,
      attachmentUrl,
      sortMs: lastMs,
    });
  }

  catchupBursts.sort((a, b) => {
    const aPhoto = a.attachmentUrl ? 1 : 0;
    const bPhoto = b.attachmentUrl ? 1 : 0;
    if (aPhoto !== bPhoto) return bPhoto - aPhoto;
    return b.sortMs - a.sortMs;
  });

  return {
    catchupBursts: catchupBursts.slice(0, opts.maxBursts),
    handledLogIds,
  };
}
