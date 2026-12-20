import type { PendingHandoff, PendingHandoffItem } from '@/types';
import { isPhotoRequestText } from './chatbot-photo-sender';

export const PENDING_HANDOFF_TTL_MS = 12 * 3_600_000;
export const PENDING_HANDOFF_OPEN_CARD_TTL_MS = 72 * 3_600_000;
export const PENDING_REMINDER_INTERVAL_MS = 2 * 3_600_000;
export const MAX_PENDING_ITEMS = 6;

const INTERNAL_FALLBACK_RE =
  /(not in (?:the )?catalog|topic\s*"|needs sales review|empty ai response|unverified product photo|could not be loaded|prevented unverified price|copilot|escalation|draft_only)/i;

const INTERNAL_WORD_RE = /\b(copilot|crm|ai\s+agent|chatbot|inventory|system|database|prompt|escalation)\b/gi;

const PENDING_NUDGE_RE =
  /^(?:hello+|hi+|uy+|ate|kuya|ma'?am|sir|miss|boss|po|\s)*?(?:may\s+update\s+na\s+ba|update\s+po|pa-?update|follow\s*-?\s*up\s*(?:po)?|may\s+sagot\s+na\s+ba|nandyan\s+na\s+ba\s+(?:si\s+)?(?:sales|team|agent)|waiting\s*(?:po|pa)?|anyone\??|tao\s+po|hello+\??|still\s+waiting|kamusta\s+na\s+po|balita\s+po)[?!.\s]*$/i;

const STOPWORDS = new Set([
  'po', 'ba', 'ang', 'ng', 'sa', 'na', 'yung', 'ung', 'ito', 'iyan', 'yan', 'ko', 'mo', 'ka', 'kayo',
  'namin', 'ninyo', 'nyo', 'may', 'meron', 'wala', 'ano', 'magkano', 'hm', 'how', 'much', 'is', 'the',
  'what', 'can', 'you', 'for', 'of', 'in', 'to', 'and', 'or', 'if', 'on', 'a', 'an', 'pls', 'please',
  'this', 'that', 'these', 'those', 'are', 'was', 'were', 'have', 'has', 'does', 'did',
  'set', 'sets', 'item', 'items', 'product', 'products', 'one', 'piece', 'pieces',
  'nito', 'niyan', 'neto', 'yun', 'lang', 'naman', 'din', 'rin', 'kasi', 'pero', 'pa', 'pwede', 'puwede', 'pede',
]);

export function parsePendingHandoff(raw: unknown): PendingHandoff | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.items)) return null;

  const items: PendingHandoffItem[] = obj.items
    .map((entry): PendingHandoffItem | null => {
      if (!entry || typeof entry !== 'object') return null;
      const e = entry as Record<string, unknown>;
      const question = typeof e.question === 'string' ? e.question.trim() : '';
      const passedAt = typeof e.passedAt === 'string' ? e.passedAt.trim() : '';
      if (!question || !passedAt || !Number.isFinite(Date.parse(passedAt))) return null;
      return {
        question: question.slice(0, 120),
        reason: typeof e.reason === 'string' ? e.reason.trim().slice(0, 200) : '',
        passedAt,
      };
    })
    .filter((x): x is PendingHandoffItem => Boolean(x))
    .slice(0, MAX_PENDING_ITEMS);

  if (items.length === 0) return null;
  return {
    items,
    cardId: typeof obj.cardId === 'string' && obj.cardId.trim() ? obj.cardId.trim() : null,
    holdingSentAt: typeof obj.holdingSentAt === 'string' && obj.holdingSentAt.trim() ? obj.holdingSentAt.trim() : null,
    reassuredAt: typeof obj.reassuredAt === 'string' && obj.reassuredAt.trim() ? obj.reassuredAt.trim() : null,
  };
}

/**
 * Drops items older than 12h or already answered by a real agent reply after `passedAt`.
 * Returns null when no active pending items remain.
 */
export function prunePendingHandoff(
  pending: PendingHandoff | null,
  params: { latestAgentReplyAt?: string | null; nowMs?: number; hasOpenCard?: boolean } = {}
): PendingHandoff | null {
  if (!pending || pending.items.length === 0) return null;
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.hasOpenCard ? PENDING_HANDOFF_OPEN_CARD_TTL_MS : PENDING_HANDOFF_TTL_MS;
  const agentReplyMs = params.latestAgentReplyAt ? Date.parse(params.latestAgentReplyAt) : NaN;

  const remaining = pending.items.filter((item) => {
    const passedMs = Date.parse(item.passedAt);
    if (!Number.isFinite(passedMs)) return false;
    if (nowMs - passedMs >= ttlMs) return false;
    if (Number.isFinite(agentReplyMs) && agentReplyMs > passedMs) return false;
    return true;
  });

  if (remaining.length === 0) return null;
  return { ...pending, items: remaining };
}

export function shouldClearPendingHandoff(
  pending: PendingHandoff | null,
  params: { latestAgentReplyAt?: string | null; nowMs?: number; hasOpenCard?: boolean } = {}
): boolean {
  return Boolean(pending && pending.items.length > 0 && prunePendingHandoff(pending, params) === null);
}

/** Cleans an escalation item label for customer-facing Taglish (no internal words or quotes). */
export function sanitizePendingItemLabel(raw: string): string {
  const cleaned = raw
    .replace(/["'`]/g, '')
    .replace(INTERNAL_WORD_RE, '')
    .replace(/\s+/g, ' ')
    .replace(/^[•*\-–—:\s]+|[?!.\s]+$/g, '')
    .trim();

  if (!cleaned || INTERNAL_FALLBACK_RE.test(cleaned)) {
    if (/photo|image|larawan|picture/i.test(raw)) return 'item sa photo ninyo';
    if (/catalog|product|item|stock/i.test(raw)) return 'item na tinanong ninyo';
    return 'unang tanong ninyo';
  }
  return cleaned.slice(0, 75);
}

function normalizeQuestionKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/gi, ' ').trim();
}

function meaningfulTokens(text: string): string[] {
  return normalizeQuestionKey(text)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/** Picks the unanswerable question label(s) from `customer_questions` + `escalation_reason`. */
export function extractPendingQuestionLabels(params: {
  customerQuestions?: string[];
  escalationReason?: string | null;
  customerText?: string | null;
}): string[] {
  const rawList = (params.customerQuestions ?? [])
    .map((q) => sanitizePendingItemLabel(q))
    .filter((q) => q.length > 0 && q !== 'unang tanong ninyo');

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const q of rawList) {
    const key = normalizeQuestionKey(q);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(q);
  }

  if (unique.length === 1) return unique;

  if (unique.length > 1) {
    const reasonTokens = new Set(meaningfulTokens(params.escalationReason || ''));
    if (reasonTokens.size > 0) {
      const matched = unique.filter((q) => meaningfulTokens(q).some((t) => reasonTokens.has(t)));
      if (matched.length > 0) return matched.slice(0, 3);
    }
    if (/price|catalog|₱|product|variant|stock|quote/i.test(params.escalationReason || '')) {
      const priceOrProduct = unique.filter(
        (q) =>
          !/\b(where\s+are\s+you|located|location|office\s+hours)\b/i.test(q) &&
          /\b(magkano|mag\s*kano|hm|how\s+much|price|presyo|pila|kawali|kawale|kawa|wok|set|size|sizes|stock|available|item|product)\b/i.test(q)
      );
      if (priceOrProduct.length > 0) return priceOrProduct.slice(0, 2);
    }
    const specOrUnknown = unique.filter((q) =>
      /\b(sukat|size|height|taas|kapal|thick|diameter|lapad|steel|grade|watt|photo|picture|larawan|video|custom|wholesale)\b/i.test(q)
    );
    if (specOrUnknown.length > 0) return specOrUnknown.slice(0, 2);
    return unique.slice(0, 2);
  }

  // Never the escalation reason: it is written for staff (English, internal) and would reach the
  // customer in "tungkol sa …" lines. Use the customer's own question, else a generic label.
  return [customerTextLabel(params.customerText)];
}

/** The customer's own question as a label: the first short question-like part, never a phone/address dump. */
function customerTextLabel(text: string | null | undefined): string {
  const segments = splitSegments(text || '');
  const pick = segments.find((seg) => seg.endsWith('?')) ?? (segments.length === 1 ? segments[0] : '');
  if (!pick || pick.length > 90 || /\d{7,}/.test(pick.replace(/[\s-]/g, ''))) return 'unang tanong ninyo';
  return sanitizePendingItemLabel(pick);
}

function splitSegments(text: string): string[] {
  return text
    .split(/(?<=[?!.])\s+|\n+/)
    .map((seg) => seg.trim())
    .filter(Boolean);
}

export function upsertPendingHandoff(
  existing: PendingHandoff | null,
  params: {
    questions: string[];
    reason: string;
    cardId?: string | null;
    nowIso: string;
    holdingSent?: boolean;
  }
): { pending: PendingHandoff; addedNewItem: boolean } {
  const baseItems = existing?.items ? [...existing.items] : [];
  const seen = new Set(baseItems.map((i) => normalizeQuestionKey(i.question)));
  let addedNewItem = false;

  for (const rawQ of params.questions) {
    const label = sanitizePendingItemLabel(rawQ);
    const key = normalizeQuestionKey(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    baseItems.push({
      question: label.slice(0, 120),
      reason: params.reason.trim().slice(0, 200),
      passedAt: params.nowIso,
    });
    addedNewItem = true;
    if (baseItems.length >= MAX_PENDING_ITEMS) break;
  }

  if (baseItems.length === 0) {
    baseItems.push({
      question: 'unang tanong ninyo',
      reason: params.reason.trim().slice(0, 200),
      passedAt: params.nowIso,
    });
    addedNewItem = true;
  }

  return {
    addedNewItem,
    pending: {
      items: baseItems.slice(0, MAX_PENDING_ITEMS),
      cardId: existing?.cardId || params.cardId || null,
      holdingSentAt: existing?.holdingSentAt || (params.holdingSent ? params.nowIso : null),
      reassuredAt: addedNewItem ? null : (existing?.reassuredAt ?? null),
    },
  };
}

export function isNudgeAboutPending(params: {
  aboutPending: boolean;
  latestCustomerText: string;
  pending: PendingHandoff | null;
  hasImage?: boolean;
  hasOutboundPhotos?: boolean;
}): boolean {
  if (!params.pending || params.pending.items.length === 0) return false;
  if (params.hasImage || params.hasOutboundPhotos) return false;
  const trimmed = params.latestCustomerText.trim();
  if (!trimmed) return false;
  if (
    isPhotoRequestText(trimmed) &&
    !params.pending.items.some((i) => /\b(photo|photos|pic|pics|picture|pictures|larawan|itsura|hitsura|sample)\b/i.test(i.question))
  ) {
    return false;
  }
  // The model's about_pending alone isn't trusted: "update po? magkano yung 30kg?" is a nudge plus a
  // new question, and treating it as a nudge would drop the price question (reassure, then silence).
  if (asksSomethingNew(trimmed, params.pending)) return false;
  if (params.aboutPending) return true;
  if (trimmed.length > 80) return false;
  return PENDING_NUDGE_RE.test(trimmed);
}

const NUDGE_FILLER = new Set([
  'update', 'updates', 'hello', 'helo', 'hii', 'sales', 'team', 'agent', 'sagot', 'waiting', 'wait', 'still',
  'balita', 'kamusta', 'kumusta', 'follow', 'nandyan', 'andyan', 'tao', 'anyone', 'hinihintay', 'naghihintay',
  'pa', 'pala', 'naman', 'ate', 'kuya', 'maam', 'sir', 'miss', 'boss', 'salamat', 'thanks', 'thank', 'okay',
  'sige', 'reply', 'nyo', 'niyo', 'kayo', 'check', 'nacheck', 'tanong', 'question', 'any', 'yet', 'already',
  'now', 'ready', 'done', 'response', 'responded', 'replied', 'there', 'news', 'din', 'rin', 'lang', 'nga',
]);

/**
 * True when a part of the customer's message isn't a nudge and isn't about a pending item.
 * Reads the customer's own words, not `customer_questions` (the model often paraphrases in English).
 */
function asksSomethingNew(text: string, pending: PendingHandoff): boolean {
  const pendingTokens = new Set(pending.items.flatMap((i) => meaningfulTokens(i.question)));
  return splitSegments(text).some((part) => {
    const seg = part.trim();
    if (!seg || PENDING_NUDGE_RE.test(seg)) return false;
    const tokens = meaningfulTokens(seg).filter((t) => !NUDGE_FILLER.has(t));
    if (tokens.length === 0) return false;
    return !tokens.some((t) => pendingTokens.has(t));
  });
}

/** First nudge for a pending item set gets one reassurance; subsequent nudges stay silent. */
export function canReassureNudge(pending: PendingHandoff | null): boolean {
  return Boolean(pending && pending.items.length > 0 && !pending.reassuredAt);
}

export function shouldMentionPendingOnOtherAnswer(
  pending: PendingHandoff | null,
  nowMs = Date.now()
): boolean {
  if (!pending || pending.items.length === 0) return false;
  if (!pending.reassuredAt) return true;
  const lastMs = Date.parse(pending.reassuredAt);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= PENDING_REMINDER_INTERVAL_MS;
}

export function markPendingReassured(pending: PendingHandoff, nowIso: string): PendingHandoff {
  return { ...pending, reassuredAt: nowIso };
}

export function formatPendingItemSummary(pending: PendingHandoff): string {
  const labels = pending.items
    .map((i) => sanitizePendingItemLabel(i.question))
    .filter(Boolean)
    .slice(0, 2);
  if (labels.length === 0) return 'unang tanong ninyo';
  if (labels.length === 1) return labels[0];
  return `${labels[0]} at ${labels[1]}`;
}

export function formatPendingBlockForPrompt(
  pending: PendingHandoff | null,
  nowMs = Date.now()
): string | null {
  if (!pending || pending.items.length === 0) return null;
  const lines = pending.items.map((item, idx) => {
    const passedMs = Date.parse(item.passedAt);
    const phtTime = Number.isFinite(passedMs)
      ? new Date(passedMs).toLocaleTimeString('en-PH', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
          timeZone: 'Asia/Manila',
        }) + ' PHT'
      : item.passedAt;
    const mins = Number.isFinite(passedMs) ? Math.max(0, Math.round((nowMs - passedMs) / 60_000)) : 0;
    const ageLabel = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m ago` : `${mins}m ago`;
    return `${idx + 1}. "${item.question}" (passed ${phtTime}, ${ageLabel}${item.reason ? ` — ${item.reason}` : ''})`;
  });
  return lines.join('\n');
}
