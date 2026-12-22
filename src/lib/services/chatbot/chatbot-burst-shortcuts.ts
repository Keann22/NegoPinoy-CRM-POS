import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BuyerNeedsMemory,
  EscalationKind,
  MetaTransferReason,
  OrderIntakeDraft,
} from '@/types';
import { assuranceLineForCopilotAction } from './chatbot-assurance-lines';
import { loadCustomerContext } from './chatbot-customer-context';
import { isPaymentReceiptCaption } from './chatbot-product-ranking';
import type { GeneratedChatbotReply } from './chatbot-reply-engine';
import type { RetrievedChatbotContext } from './chatbot-retrieval-service';
import { isStickerImageUrl } from './meta-thread-state';

const CONFIRMATION_PROMPT_RE =
  /\b(confirm|ituloy|tuloy\s+na|pa-?send\s+po|name\s+and\s+address|delivery\s+address|contact\s+number|mobile\s+number|aling?\s+(?:size|color|variant)|anong?\s+(?:size|color|variant|payment))\b/i;

const NON_CLOSING_CONTENT_RE =
  /\b(magkano|hm|how|price|avail|available|order|cancel|bayad|paid|gcash|ship|deliver|track|status|follow\s*up|update\s+po|may\s+update|kelan|kailan|saan|ano|alin|ilan|pwede|puwede|pede|palit|dagdag|kulang|sira|basag|refund|issue|problem|hold|wait|hintay|bukas|mamaya|next|sahod|reserve|mine|kuha|bili|bibili|patingin|pic|photo|video|installment|lay-?away|hulog|cod)\b/i;

const GRATITUDE_WORDS = new Set([
  'ty', 'tysm', 'tnx', 'thx', 'thanks', 'thank',
  'salamat', 'slamat', 'salamt', 'salmat', 'tyvm', 'appreciate',
]);

const COURTESY_CLOSING_WORDS = new Set([
  ...GRATITUDE_WORDS,
  'you', 'so', 'much', 'very', 'po', 'opo', 'maraming', 'madami', 'madaming',
  'ok', 'okay', 'oki', 'okie', 'cge', 'sige', 'sge', 'noted', 'copy',
  'lang', 'na', 'din', 'rin', 'naman', 'maam', 'mam', 'sir', 'sis', 'ate', 'kuya', 'boss', 'ms',
  'sa', 'for', 'the', 'info', 'update', 'reply', 'response', 'sagot', 'tulong', 'help', 'time',
  'god', 'bless', 'ingat', 'take', 'care', 'have', 'a', 'good', 'day', 'night', 'morning', 'afternoon', 'evening',
  'pooo', 'poo', 'he', 'hehe', 'hihi', 'haha',
]);

const COURTESY_EMOJI_PUNCT_RE =
  /[👍🙏❤️❤😊☺👌🥰😍😄😁💕💖🫶✨🤗🙂👋😂🤣😘😉👏🙌🎉\uFE0F.,!~'"…]+/g;

const STICKER_OR_THUMB_TEXT_RE = /^(\[sent a sticker\]|\[thumbs up\])$/i;
const PLACEHOLDER_MEDIA_TEXT_RE = /\[(sent a photo|sent an attachment|sent a sticker)\]/gi;

const FAST_ROUTE_QUESTION_RE =
  /\b(magkano|mag\s+kano|hm|hmp|how\s+much|presyo|price|payment\s+terms?|terms|mode\s+of\s+payment|mop|pwede|puwede|pede|paano|pano|how\s+to\s+pay|tumatanggap|tumanggap|accept|available|avail|pa-?order)\b|\b(?:may|meron(?:\s+po)?)\s+(?:ba(?:ng)?\s+)?(?:installment|hulugan|lay-?away|gcash|cod)\b|\b(?:installment|hulugan|hulog|lay-?away|gcash|cod|payment)\s+(?:po\s+)?ba\b/i;

const NON_PAYMENT_INTENT_RE =
  /\b(cancel|pa-?cancel|refund|sira|basag|kulang|mali(?:ng)?\s+item|dagdag|pa-?add|isabay|palit|swap|mag-?order|order\s+(?:pa|ulit|din|rin)|bili|bibili|anong?\s+size|ilang?\s+(?:pcs|liters|kg|kilo)|sf\s+to|shipping\s+fee|lalamove|bus\s+shipping|victory\s+liner)\b/i;

function isStickerOrEmojiOnlyLine(
  text: string,
  imageUrl: string | null
): boolean {
  if (
    isStickerImageUrl(imageUrl) &&
    (!text ||
      text === '[Sent a photo]' ||
      text === '[Sent a sticker]' ||
      text === '[Thumbs up]')
  ) {
    return true;
  }
  if (!text) return false;
  if (STICKER_OR_THUMB_TEXT_RE.test(text)) return true;
  if (text.includes('?') || /[a-z0-9]/i.test(text)) return false;
  const stripped = text.replace(COURTESY_EMOJI_PUNCT_RE, '').trim();
  return stripped.length === 0;
}

function isGratitudeClosingLine(text: string): boolean {
  if (!text || text.includes('?') || /\d/.test(text)) return false;
  if (NON_CLOSING_CONTENT_RE.test(text)) return false;
  const normalized = text
    .replace(COURTESY_EMOJI_PUNCT_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!normalized) return false;
  const words = normalized.split(' ');
  if (words.length < 1 || words.length > 8) return false;
  const hasGratitude =
    words.some((w) => GRATITUDE_WORDS.has(w)) || normalized.includes('god bless');
  if (!hasGratitude) return false;
  return words.every((w) => COURTESY_CLOSING_WORDS.has(w));
}

/**
 * #4: True only for pure thank-you / sticker / emoji-only closings where no
 * confirmation prompt or active order draft is waiting. Never skips bare
 * confirmations like "Opo", "Yes po", "Ok po", "Sige po", or "Noted po".
 */
export function isPureCourtesyClosingBurst(params: {
  customerLines: Array<{
    message_text?: string | null;
    metadata?: Record<string, unknown> | null;
  }>;
  attachmentUrl: string | null;
  earlierTranscript: Array<{
    sender: 'customer' | 'agent' | 'bot' | 'sales' | 'our_bot' | 'meta_ai';
    text: string;
    createdAt: string;
  }>;
  hasActiveOrderDraft: boolean;
  hasActivePendingHandoff: boolean;
}): boolean {
  if (params.attachmentUrl) return false;
  if (params.customerLines.length === 0) return false;
  if (params.hasActiveOrderDraft) return false;

  for (let i = params.earlierTranscript.length - 1; i >= 0; i--) {
    const entry = params.earlierTranscript[i];
    if (entry.sender === 'customer') continue;
    if (CONFIRMATION_PROMPT_RE.test(entry.text || '')) return false;
    break;
  }

  return params.customerLines.every((line) => {
    const text = String(line.message_text || '').trim();
    const imgUrl =
      typeof line.metadata?.image_url === 'string'
        ? line.metadata.image_url
        : null;
    return (
      isStickerOrEmojiOnlyLine(text, imgUrl) || isGratitudeClosingLine(text)
    );
  });
}

/**
 * #1: Fast-route obvious payment receipt photos straight to AI Copilot,
 * skipping the Chatbot LLM + Answer Checker duplicate pass.
 * Never fast-routes bare "[Sent a photo]" unless Meta flagged payment_completed.
 */
export function isFastRoutePaymentReceiptBurst(params: {
  latestCustomerText: string;
  attachmentUrl: string | null;
  transferReason: MetaTransferReason | null;
}): boolean {
  if (!params.attachmentUrl) return false;
  const caption = (params.latestCustomerText || '')
    .replace(PLACEHOLDER_MEDIA_TEXT_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (caption) {
    if (caption.includes('?')) return false;
    if (FAST_ROUTE_QUESTION_RE.test(caption)) return false;
    if (NON_PAYMENT_INTENT_RE.test(caption)) return false;
  }
  if (params.transferReason === 'payment_completed') return true;
  return Boolean(caption) && isPaymentReceiptCaption(caption);
}

/**
 * #1: Builds the deterministic GeneratedChatbotReply for a fast-routed payment
 * proof screenshot so dispatchBurstReplyAndHandoff hands it straight to Copilot.
 */
export function buildFastRoutePaymentGeneratedReply(params: {
  prevNeeds: BuyerNeedsMemory;
  prevDraft: OrderIntakeDraft | null;
}): GeneratedChatbotReply {
  return {
    topic: 'order_status',
    confidence: 0.95,
    shouldEscalate: true,
    escalationReason: 'Payment proof screenshot (fast-routed to Copilot)',
    aiReasoning:
      'Fast-routed payment receipt photo directly to AI Copilot (skipped Chatbot LLM + Answer Checker).',
    draftReply: assuranceLineForCopilotAction('payment_proof')!,
    customerQuestions: [],
    aboutPending: false,
    buyerNeeds: params.prevNeeds,
    detectedLifeNotes: [],
    recommendedPicks: [],
    orderDraft: params.prevDraft,
    copilotHandoff: {
      needed: true,
      intent: 'payment_proof',
      instruction:
        'Customer sent a payment proof screenshot; verify amount, reference number, receiver account, and match to open order.',
      orderId: null,
    },
    aiFailed: false,
    photoGuarded: false,
    photoDraftReplaced: false,
    attachShopProductId: null,
    sendPhotoProductIds: [],
    answerCheck: {
      verdict: null,
      problems: [],
      source: 'skipped',
      tokensIn: null,
      tokensOut: null,
    },
    checkerBlocked: false,
  };
}

/**
 * #3a: Skip Layer 2 AI Answer Checker on fixed text, hard-escalation holding
 * replies, draft-only topics, and below-threshold drafts while keeping Layer 1
 * deterministic rules and full checking on live auto-send replies.
 */
export function shouldSkipAiAnswerChecker(params: {
  preEscalationKind: EscalationKind;
  ruleMode: 'draft_only' | 'auto_send';
  confidence: number;
  ruleMinConfidence: number;
  aiFailed: boolean;
  photoDraftReplaced: boolean;
  isPendingNudge: boolean;
}): { skipAll: boolean; skipAiOnly: boolean; reason: string | null } {
  if (params.aiFailed || params.photoDraftReplaced || params.isPendingNudge) {
    return { skipAll: true, skipAiOnly: true, reason: 'fixed_text' };
  }
  if (params.preEscalationKind === 'hard') {
    return {
      skipAll: true,
      skipAiOnly: true,
      reason: 'hard_escalation_holding',
    };
  }
  if (params.ruleMode === 'draft_only') {
    return { skipAll: false, skipAiOnly: true, reason: 'draft_only_topic' };
  }
  if (params.confidence < params.ruleMinConfidence) {
    return { skipAll: false, skipAiOnly: true, reason: 'below_min_confidence' };
  }
  return { skipAll: false, skipAiOnly: false, reason: null };
}

export async function markCustomerLogsAiAnalyzed(
  supabase: SupabaseClient,
  logIds: string[]
): Promise<void> {
  if (logIds.length === 0) return;
  const nowIso = new Date().toISOString();
  for (let i = 0; i < logIds.length; i += 200) {
    const chunk = logIds.slice(i, i + 200);
    const { error } = await supabase
      .from('conversation_logs')
      .update({ ai_analyzed_at: nowIso })
      .in('id', chunk)
      .is('ai_analyzed_at', null);
    if (error) {
      console.warn('[ChatbotShortcuts] markCustomerLogsAiAnalyzed failed:', error.message);
    }
  }
}

export async function loadFastRouteCustomerContext(
  supabase: SupabaseClient,
  psid: string,
  existingCustomerId?: string | null
): Promise<RetrievedChatbotContext> {
  const customer = await loadCustomerContext(supabase, psid, existingCustomerId);
  return {
    customer,
    matchedProducts: [],
    matchedFaqs: [],
    pastAnswers: [],
    adReferral: null,
    recentPostComment: null,
    allMatchedCategories: [],
  };
}

export function buildCheckerContextHints(
  ctx: RetrievedChatbotContext,
  buyerNeeds: BuyerNeedsMemory | null | undefined,
  prevNeeds: BuyerNeedsMemory
): { adReferralText: string | null; buyerNeedsSummary: string | null } {
  const adReferralText = [
    ctx.adReferral?.adTitle ? `Ad: ${ctx.adReferral.adTitle}` : null,
    ctx.adReferral?.postCaption ? ctx.adReferral.postCaption.slice(0, 120) : null,
    ctx.recentPostComment?.commentText
      ? `Comment: ${ctx.recentPostComment.commentText.slice(0, 120)}`
      : null,
  ]
    .filter(Boolean)
    .join(' | ');
  const buyerNeedsSummary = Object.entries(buyerNeeds || prevNeeds || {})
    .filter(([k, v]) => k !== 'lifeNotes' && k !== 'notes' && Boolean(v))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ');
  return {
    adReferralText: adReferralText || null,
    buyerNeedsSummary: buyerNeedsSummary || null,
  };
}

/**
 * Shadow Mode pairing: if a human replied after our latest un-paired draft,
 * records actual_staff_reply. Returns 1 if paired, 0 otherwise.
 */
export async function pairShadowStaffReply(
  supabase: SupabaseClient,
  psid: string,
  latestHumanReply: string | null,
  latestHumanReplyAt: string | null
): Promise<number> {
  if (!latestHumanReply || !latestHumanReplyAt) return 0;
  const { data: unpaired } = await supabase
    .from('chatbot_replies')
    .select('id, created_at')
    .eq('psid', psid)
    .is('actual_staff_reply', null)
    .lt('created_at', latestHumanReplyAt)
    .order('created_at', { ascending: false })
    .limit(1);
  if (!unpaired?.[0]) return 0;
  await supabase
    .from('chatbot_replies')
    .update({ actual_staff_reply: latestHumanReply, actual_staff_reply_at: latestHumanReplyAt })
    .eq('id', unpaired[0].id);
  return 1;
}

/**
 * #4: If the customer burst is a pure thank-you / sticker / emoji-only closing,
 * marks both chatbot and copilot logs done and returns true.
 */
export async function skipPureCourtesyClosingIfNeeded(
  supabase: SupabaseClient,
  params: {
    targetPsid?: string;
    unprocIds: string[];
    customerLines: Array<{ id: string; created_at: string; message_text?: string | null; metadata?: Record<string, unknown> | null }>;
    attachmentUrl: string | null;
    cleanTranscript: Array<{ sender: 'customer' | 'agent' | 'bot' | 'sales' | 'our_bot' | 'meta_ai'; text: string; createdAt: string }>;
    hasActiveOrderDraft: boolean;
    hasActivePendingHandoff: boolean;
    markProcessedFn: (sb: SupabaseClient, ids: string[]) => Promise<void>;
  }
): Promise<boolean> {
  if (params.targetPsid) return false;
  const firstLineMs = Date.parse(params.customerLines[0]?.created_at ?? '');
  const earlierTranscript = Number.isFinite(firstLineMs)
    ? params.cleanTranscript.filter((t) => Date.parse(t.createdAt) < firstLineMs)
    : [];
  const shouldSkip = isPureCourtesyClosingBurst({
    customerLines: params.customerLines,
    attachmentUrl: params.attachmentUrl,
    earlierTranscript,
    hasActiveOrderDraft: params.hasActiveOrderDraft,
    hasActivePendingHandoff: params.hasActivePendingHandoff,
  });
  if (!shouldSkip) return false;
  await params.markProcessedFn(supabase, params.unprocIds);
  await markCustomerLogsAiAnalyzed(
    supabase,
    params.customerLines.map((l) => l.id)
  );
  return true;
}

export async function upsertChatbotSessionAfterBurst(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerId: string | null;
    metaThreadState: string;
    lastTransferAt: string | null;
    lastTransferReason: string | null;
    assignedAgentName: string | null;
    buyerNeeds: BuyerNeedsMemory;
    orderDraft: OrderIntakeDraft | null;
    pendingCleared: boolean;
    clearExpiredPause: boolean;
    lastCustomerMsgAt: string | null;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  await supabase.from('chatbot_sessions').upsert({
    psid: params.psid,
    customer_id: params.customerId,
    meta_thread_state: params.metaThreadState,
    last_transfer_at: params.lastTransferAt,
    last_transfer_reason: params.lastTransferReason,
    assigned_agent_name: params.assignedAgentName,
    buyer_needs_json: params.buyerNeeds,
    order_draft_json: params.orderDraft,
    ...(params.pendingCleared ? { pending_handoff_json: null } : {}),
    ...(params.clearExpiredPause ? { paused_until: null, paused_reason: null } : {}),
    last_customer_msg_at: params.lastCustomerMsgAt,
    last_bot_draft_at: nowIso,
    updated_at: nowIso,
  });
}
