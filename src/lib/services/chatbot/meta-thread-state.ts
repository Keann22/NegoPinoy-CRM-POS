import type { MetaThreadOwnerState, MetaTransferReason } from '@/types';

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
  latestCustomerMessageAt: string | null;
  cleanTranscript: Array<{ sender: 'customer' | 'agent' | 'bot'; text: string; createdAt: string; hasImage: boolean }>;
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
  /^\[sent an attachment:\s*template\]$/i,
  // The Page's automated greeting and follow-up (Business Suite), saved as 'agent' but not sales:
  // ~28k since 2026-08 (found 2026-11-30 by scripts/chatbot-replay-test.ts).
  /replied to your automated welcome message/i,
  /^hi [^!\n]{0,80}! please let us know how we can help you\.?$/i,
  /^hi [^!\n]{0,80}! we wanted to follow up\b/i,
  // Automated follow-up and a holiday broadcast (found 2026-12-01 in the answer library).
  /^hi [^,\n]{0,80},\s*meron po ba kayong additional questions?\??$/i,
  /click "get updates"/i,
];

const TRIVIAL_ACK_RE = /^(get started|ok|okay|oki|cge|sige|sge|ty|tysm|tnx|thanks|thank you|salamat|noted|copy|po|opo|kk|👍|🙏|❤️|😊|👌|\.+|!+)$/i;

export function isTransferTriggerMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  return META_TRANSFER_RE.test(text.trim());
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

export function isTrivialCustomerMessage(text: string | null | undefined): boolean {
  if (!text) return true;
  const cleaned = text.trim();
  if (!cleaned) return true;
  if (cleaned === '[Sent a photo]') return false;
  return TRIVIAL_ACK_RE.test(cleaned);
}

/**
 * The last few chat lines before the customer's latest burst, for the product search fallback
 * (the product is often named only earlier: by Meta's AI, an ad card or sales).
 */
export function chatContextForSearch(
  transcript: MetaThreadClassification['cleanTranscript'],
  latestCustomerText: string
): string {
  const burst = new Set(latestCustomerText.split('\n').map((s) => s.trim()));
  return transcript
    .filter((t) => !burst.has(t.text.trim()))
    .slice(-4)
    .map((t) => t.text)
    .join('\n')
    .slice(-500);
}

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
  let latestCustomerMessageAt: string | null = null;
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
      continue;
    }

    if (META_TRANSFER_RE.test(text)) {
      state = 'transferred_to_us';
      transferReason = extractTransferReason(text);
      transferAt = row.created_at;
      continue;
    }

    if (META_HUMAN_TAKEOVER_RE.test(text)) {
      state = 'human_taken_over';
      continue;
    }

    if (isMetaSystemOrNoise(text)) {
      continue;
    }

    const meta = row.metadata || {};
    const hasImage = Boolean(meta.image_url) || text === '[Sent a photo]';
    const isBot = meta.sent_by_bot === true;

    if (row.sender_type === 'customer') {
      latestCustomerMessageAt = row.created_at;
      cleanTranscript.push({ sender: 'customer', text, createdAt: row.created_at, hasImage });
      continue;
    }

    if (isBot) {
      cleanTranscript.push({ sender: 'bot', text, createdAt: row.created_at, hasImage });
      continue;
    }

    // Real human agent reply (from Meta Business Suite or Live Chat).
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
    latestCustomerMessageAt,
    cleanTranscript,
  };
}
