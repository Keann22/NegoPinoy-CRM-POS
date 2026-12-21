import type { MetaThreadOwnerState, MetaTransferReason } from '@/types';
import {
  chatContextForSearch,
  chatContextForSearchWithMeta,
  earlierTranscriptText,
  isBotHoldingOrReassuranceMessage,
  isStickerImageUrl,
  pickRecentCustomerImageUrl,
} from './meta-thread-transcript';

export {
  chatContextForSearch,
  chatContextForSearchWithMeta,
  earlierTranscriptText,
  isBotHoldingOrReassuranceMessage,
  isStickerImageUrl,
  pickRecentCustomerImageUrl,
};

export interface ThreadLogRow {
  id: string;
  sender_type: string;
  message_text: string | null;
  created_at: string;
  metadata?: Record<string, unknown> | null;
  chatbot_processed_at?: string | null;
}

export interface MetaThreadClassification {
  state: MetaThreadOwnerState;
  transferReason: MetaTransferReason | null;
  transferAt: string | null;
  assignedAgentName: string | null;
  latestHumanReply: string | null;
  latestHumanReplyAt: string | null;
  latestHumanTakeoverAt: string | null;
  latestCustomerMessageAt: string | null;
  cleanTranscript: Array<{
    sender: 'customer' | 'agent' | 'bot';
    text: string;
    createdAt: string;
    hasImage: boolean;
    isMetaAi?: boolean;
  }>;
}

const META_AI_CLAIM_RE = /^your ai agent will respond\.?$/i;
const META_TRANSFER_RE = /^(?:\[system\]\s*)?your ai agent transferred this chat to you\b/i;
const META_HUMAN_TAKEOVER_RE = /^(?:\[system\]\s*)?you took over this chat from your ai agent\.?$/i;
const META_ASSIGNED_RE = /^this chat was assigned to (.+?) through an automation\.?$/i;
const META_NOISE_PATTERNS = [
  /^lead stage set to\b/i,
  /^you are responding to a user comment\b/i,
  /^negosyanteng pinoy ph would like to send you messages/i,
  /^messenger automatically created a transfer request\.?$/i,
  /^\[system\]\s*/i,
  /^\[sent an attachment:\s*(?:template|ad_click)\]$/i,
  // The Page's automated greeting and follow-up (Business Suite), saved as 'agent' but not sales:
  // ~28k since 2026-08 (found 2026-11-30 by scripts/chatbot-replay-test.ts).
  /replied to your automated welcome message/i,
  /^hi [^!\n]{0,80}! please let us know how we can help you\.?$/i,
  /^hi [^!\n]{0,80}! we wanted to follow up\b/i,
  // Automated follow-up and a holiday broadcast (found 2026-12-01 in the answer library).
  /^hi [^,\n]{0,80},\s*meron po ba kayong additional questions?\??$/i,
  /click "get updates"/i,
  // Automated Page welcome greetings (Business Suite), saved as 'agent' but not sales:
  /^hi(?:\s+[^,!\n]{1,80})?[,!]\s+magandang buhay!\s+salamat po sa pag[- ]?message\b/i,
  /^hi(?:\s+[^,!\n]{1,80})?[,!]\s+mabuhay!\s+thank you for your interest\b/i,
];

const TRIVIAL_ACK_RE = /^(get started|ok|okay|oki|cge|sige|sge|ty|tysm|tnx|thanks|thank you|salamat|noted|copy|po|opo|kk|👍|🙏|❤️|😊|👌|\.+|!+|\[sent a sticker\]|\[thumbs up\])$/i;
const ACK_CORE_WORDS = new Set([
  'ok', 'okay', 'oki', 'okie', 'cge', 'sige', 'sge',
  'ty', 'tysm', 'tnx', 'thanks', 'thank', 'salamat', 'noted', 'copy', 'kk',
]);
const CLOSING_ACK_WORDS = new Set([
  ...ACK_CORE_WORDS,
  'you', 'maraming', 'po', 'opo', 'maam', "ma'am", 'mam', 'sir',
]);
const ACK_EMOJI_AND_PUNCT_RE = /[👍🙏❤️❤😊☺👌🥰😍😄😁💕💖🫶✨🤗🙂👋\uFE0F.,!~]+/g;

export function isTransferTriggerMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  return META_TRANSFER_RE.test(text.trim());
}

export function isHumanTakeoverMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  return META_HUMAN_TAKEOVER_RE.test(text.trim());
}

export function extractTransferReason(text: string): MetaTransferReason {
  const lower = text.toLowerCase();
  if (lower.includes('ready to buy')) return 'ready_to_buy';
  if (lower.includes('teach your ai')) return 'teach_ai';
  if (lower.includes('completed a payment')) return 'payment_completed';
  if (lower.includes('community standards')) return 'community_standards';
  return 'general';
}

export function isMetaSystemOrNoise(text: string | null | undefined): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (META_AI_CLAIM_RE.test(trimmed)) return true;
  if (META_TRANSFER_RE.test(trimmed)) return true;
  if (META_HUMAN_TAKEOVER_RE.test(trimmed)) return true;
  if (META_ASSIGNED_RE.test(trimmed)) return true;
  return META_NOISE_PATTERNS.some((re) => re.test(trimmed));
}

export function isTrivialCustomerMessage(text: string | null | undefined, imageUrl?: string | null): boolean {
  const cleaned = (text || '').trim();
  if (isStickerImageUrl(imageUrl) && (!cleaned || cleaned === '[Sent a photo]' || cleaned === '[Sent a sticker]')) {
    return true;
  }
  if (!cleaned) return true;
  if (cleaned === '[Sent a photo]') return false;
  if (TRIVIAL_ACK_RE.test(cleaned)) return true;
  if (cleaned.includes('?')) return false;
  const stripped = cleaned.replace(ACK_EMOJI_AND_PUNCT_RE, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!stripped) return true;
  const words = stripped.split(' ');
  if (words.length > 6) return false;
  return words.every((w) => CLOSING_ACK_WORDS.has(w)) && words.some((w) => ACK_CORE_WORDS.has(w));
}

/** Meta's AI handing the chat over ("I've connected you with our team") answers nothing. */
const META_HANDOFF_RE =
  /(connected you with|i'?ve connected|i have connected|na-?connect na (po )?kita|naikonekta|ikinonekta|transferred you|someone from our team|our team will|team will (help|assist|get back|reply)|isang (team member|agent)|sasagutin (po )?kayo ng|ipapasa ko)/i;

export function isMetaHandoffMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  return META_HANDOFF_RE.test(text.trim());
}

/**
 * The customer messages our page hasn't answered yet: everything the customer wrote since
 * sales or Meta's AI last really replied (a Meta hand-off line doesn't count as a reply).
 * Found 2026-12-01: the chatbot got the customer's last 6 messages of the day, already-answered
 * ones included, so it re-sent prices and missed that the newest message was only "thanks".
 * If the only new messages are acknowledgements ("Thanks po"), those are returned so the
 * chatbot can close politely. Logs must be oldest first.
 */
export function pickUnansweredCustomerLogs<T extends ThreadLogRow>(logs: T[], max = 6): T[] {
  const real: T[] = [];
  const acks: T[] = [];
  for (let i = logs.length - 1; i >= 0; i--) {
    const l = logs[i];
    const text = (l.message_text || '').trim();
    if (isMetaSystemOrNoise(text)) continue;
    if (l.sender_type !== 'customer' && l.metadata?.delivery === 'failed') continue;
    if (l.sender_type === 'customer') {
      const imgUrl = typeof l.metadata?.image_url === 'string' ? l.metadata.image_url : null;
      if (isTrivialCustomerMessage(text, imgUrl)) acks.unshift(l);
      else real.unshift(l);
      if (real.length >= max) break;
      continue;
    }
    if (META_HANDOFF_RE.test(text)) continue;
    break;
  }
  return real.length ? real : acks.slice(-2);
}

const META_AI_STALE_MS = 24 * 3_600_000;

/**
 * Classifies a Messenger thread's current ownership based on chronological `conversation_logs`.
 * Separates Meta AI control messages, admin noise, bot messages (`sent_by_bot`), and real human replies.
 */
export function classifyMetaThread(logsChronological: ThreadLogRow[]): MetaThreadClassification {
  let state: MetaThreadOwnerState = 'idle';
  let transferReason: MetaTransferReason | null = null;
  let transferAt: string | null = null;
  let assignedAgentName: string | null = null;
  let latestHumanReply: string | null = null;
  let latestHumanReplyAt: string | null = null;
  let latestHumanTakeoverAt: string | null = null;
  let latestCustomerMessageAt: string | null = null;
  let lastMetaAiActivityMs: number | null = null;
  const cleanTranscript: MetaThreadClassification['cleanTranscript'] = [];

  for (const row of logsChronological) {
    const text = (row.message_text || '').trim();
    if (!text) continue;

    const assignMatch = text.match(META_ASSIGNED_RE);
    if (assignMatch?.[1]) {
      assignedAgentName = assignMatch[1].trim();
      continue;
    }

    if (META_AI_CLAIM_RE.test(text)) {
      state = 'meta_ai';
      const ms = Date.parse(row.created_at);
      lastMetaAiActivityMs = Number.isFinite(ms) ? ms : lastMetaAiActivityMs;
      continue;
    }

    if (META_TRANSFER_RE.test(text)) {
      state = 'transferred_to_us';
      transferReason = extractTransferReason(text);
      transferAt = row.created_at;
      lastMetaAiActivityMs = null;
      continue;
    }

    if (META_HUMAN_TAKEOVER_RE.test(text)) {
      state = 'human_taken_over';
      latestHumanTakeoverAt = row.created_at;
      lastMetaAiActivityMs = null;
      continue;
    }

    if (isMetaSystemOrNoise(text)) {
      continue;
    }

    const meta = row.metadata || {};
    if (row.sender_type !== 'customer' && meta.delivery === 'failed') {
      continue;
    }
    const rawImg = typeof meta.image_url === 'string' ? meta.image_url : null;
    const isSticker = isStickerImageUrl(rawImg);
    const hasImage = !isSticker && (Boolean(rawImg) || text === '[Sent a photo]');
    const isBot = meta.sent_by_bot === true;

    if (row.sender_type === 'customer') {
      latestCustomerMessageAt = row.created_at;
      cleanTranscript.push({ sender: 'customer', text, createdAt: row.created_at, hasImage });
      continue;
    }

    if (isBot) {
      if (state === 'meta_ai') {
        state = 'idle';
        lastMetaAiActivityMs = null;
      }
      cleanTranscript.push({ sender: 'bot', text, createdAt: row.created_at, hasImage, isMetaAi: false });
      continue;
    }

    const isCrmStaff = typeof meta.sent_by_staff === 'string' && meta.sent_by_staff.trim().length > 0;
    if (state === 'meta_ai' && !isCrmStaff) {
      const rowMs = Date.parse(row.created_at);
      const metaAiFresh =
        lastMetaAiActivityMs === null || !Number.isFinite(rowMs) || rowMs - lastMetaAiActivityMs <= META_AI_STALE_MS;
      if (metaAiFresh) {
        if (Number.isFinite(rowMs)) lastMetaAiActivityMs = rowMs;
        cleanTranscript.push({ sender: 'bot', text, createdAt: row.created_at, hasImage, isMetaAi: true });
        continue;
      }
    }

    // Real human agent reply (from Meta Business Suite or Live Chat).
    lastMetaAiActivityMs = null;
    latestHumanReply = text;
    latestHumanReplyAt = row.created_at;
    state = 'human_taken_over';
    cleanTranscript.push({ sender: 'agent', text, createdAt: row.created_at, hasImage });
  }

  return {
    state,
    transferReason,
    transferAt,
    assignedAgentName,
    latestHumanReply,
    latestHumanReplyAt,
    latestHumanTakeoverAt,
    latestCustomerMessageAt,
    cleanTranscript,
  };
}

export function formatManualResumeReason(nowIso: string, callerName: string): string {
  return `Manually resumed at ${nowIso} by ${callerName}`.slice(0, 200);
}

export function parseManualResumeAtMs(reason: string | null | undefined): number | null {
  if (!reason) return null;
  // Live Chat Resume, the agent's "Bot can continue" on a handoff card, or the 30-minute take-back.
  const match = reason.trim().match(/^(?:Manually resumed|Handed back to bot|Bot took the chat back) at (\S+?):?(?:\s|$)/);
  if (!match?.[1]) return null;
  const ms = Date.parse(match[1]);
  return Number.isFinite(ms) ? ms : null;
}

export const HUMAN_REPLY_COOLDOWN_MINUTES = 30;
export const AGENT_KEEPS_PREFIX = 'Agent keeps chat';
export const BOT_ESCALATION_PAUSE_PREFIX = 'Bot escalated to sales:';

export function isAutoHumanReplyPauseReason(reason: string | null | undefined): boolean {
  return typeof reason === 'string' && reason.trim() === 'Human agent replied';
}

export function isAgentKeepsReason(reason: string | null | undefined): boolean {
  return typeof reason === 'string' && reason.trim().startsWith(AGENT_KEEPS_PREFIX);
}

export function isBotEscalationPauseReason(reason: string | null | undefined): boolean {
  return typeof reason === 'string' && reason.trim().startsWith(BOT_ESCALATION_PAUSE_PREFIX);
}

export function isActiveAgentKeepsPause(params: {
  pausedReason?: string | null;
  pausedUntil?: unknown;
  nowMs?: number;
}): boolean {
  if (!isAgentKeepsReason(params.pausedReason)) return false;
  const untilMs = params.pausedUntil ? Date.parse(String(params.pausedUntil)) : NaN;
  return Number.isFinite(untilMs) && untilMs > (params.nowMs ?? Date.now());
}

export function isExplicitSessionPause(params: {
  botPaused?: unknown;
  pausedUntil?: unknown;
  pausedReason?: string | null;
  nowMs?: number;
}): boolean {
  if (Boolean(params.botPaused)) return true;
  if (isAutoHumanReplyPauseReason(params.pausedReason)) return false;
  const untilMs = params.pausedUntil ? Date.parse(String(params.pausedUntil)) : NaN;
  return Number.isFinite(untilMs) && untilMs > (params.nowMs ?? Date.now());
}

/**
 * Determines if a `human_taken_over` thread is still within its cooldown window,
 * anchored to the last human reply/takeover timestamp (not sliding on customer messages)
 * and respecting any manual Resume timestamp. Routine human replies cool down in 30 min
 * (Bot-First / Human Tier-2); `humanPauseHours` applies only when an agent explicitly
 * taps "I'll keep this chat" and that window is still active.
 */
export function computeActiveHumanPause(params: {
  cls: Pick<MetaThreadClassification, 'state' | 'latestHumanReplyAt' | 'latestHumanTakeoverAt'>;
  humanPauseHours: number;
  manualResumeReason?: string | null;
  sessionPausedUntil?: unknown;
  nowMs?: number;
}): { active: boolean; pauseUntilIso: string | null; lastHumanAtIso: string | null } {
  if (params.cls.state !== 'human_taken_over') {
    return { active: false, pauseUntilIso: null, lastHumanAtIso: null };
  }

  const replyMs = params.cls.latestHumanReplyAt ? Date.parse(params.cls.latestHumanReplyAt) : NaN;
  const takeoverMs = params.cls.latestHumanTakeoverAt ? Date.parse(params.cls.latestHumanTakeoverAt) : NaN;

  let lastHumanMs = NaN;
  let lastHumanAtIso: string | null = null;
  if (Number.isFinite(replyMs) && (!Number.isFinite(takeoverMs) || replyMs >= takeoverMs)) {
    lastHumanMs = replyMs;
    lastHumanAtIso = params.cls.latestHumanReplyAt;
  } else if (Number.isFinite(takeoverMs)) {
    lastHumanMs = takeoverMs;
    lastHumanAtIso = params.cls.latestHumanTakeoverAt;
  }

  if (!Number.isFinite(lastHumanMs) || !lastHumanAtIso) {
    return { active: false, pauseUntilIso: null, lastHumanAtIso: null };
  }

  const resumedAtMs = parseManualResumeAtMs(params.manualResumeReason);
  if (resumedAtMs !== null && resumedAtMs >= lastHumanMs) {
    return { active: false, pauseUntilIso: null, lastHumanAtIso };
  }

  const now = params.nowMs ?? Date.now();
  const agentKeeps = isActiveAgentKeepsPause({
    pausedReason: params.manualResumeReason,
    pausedUntil: params.sessionPausedUntil,
    nowMs: now,
  });
  const pauseMs = agentKeeps
    ? Math.max(1, params.humanPauseHours) * 3_600_000
    : Math.min(Math.max(1, params.humanPauseHours) * 3_600_000, HUMAN_REPLY_COOLDOWN_MINUTES * 60_000);
  const pauseUntilMs = lastHumanMs + pauseMs;
  if (pauseUntilMs > now) {
    return {
      active: true,
      pauseUntilIso: new Date(pauseUntilMs).toISOString(),
      lastHumanAtIso,
    };
  }

  return { active: false, pauseUntilIso: null, lastHumanAtIso };
}
