import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BuyerNeedsMemory,
  ChatbotSettings,
  ChatbotTopic,
  EscalationKind,
  MetaTransferReason,
  OrderIntakeDraft,
} from '@/types';
import {
  formatStaffScheduleForChecker,
  getStaffScheduleFromSettings,
  type StaffScheduleConfig,
} from '@/lib/chatbot/staff-schedule';
import { assuranceLineForCopilotAction } from './chatbot-assurance-lines';
import {
  isHappyOrderReceivedCaption,
  isPureCourtesyClosingBurst,
  normalizeSafeOrderClosingTopic,
  type ClosingTranscriptEntry,
} from './chatbot-closing-classifier';
import { loadCustomerContext } from './chatbot-customer-context';
import { isPaymentReceiptCaption } from './chatbot-product-ranking';
import type { GeneratedChatbotReply } from './chatbot-reply-engine';
import type { RetrievedChatbotContext } from './chatbot-retrieval-service';

export { isPureCourtesyClosingBurst, normalizeSafeOrderClosingTopic };

const PLACEHOLDER_MEDIA_TEXT_RE = /\[(sent a photo|sent an attachment|sent a sticker)\]/gi;

const FAST_ROUTE_QUESTION_RE =
  /\b(magkano|mag\s+kano|hm|hmp|how\s+much|presyo|price|payment\s+terms?|terms|mode\s+of\s+payment|mop|pwede|puwede|pede|paano|pano|how\s+to\s+pay|tumatanggap|tumanggap|accept|available|avail|pa-?order)\b|\b(?:may|meron(?:\s+po)?)\s+(?:ba(?:ng)?\s+)?(?:installment|hulugan|lay-?away|gcash|cod)\b|\b(?:installment|hulugan|hulog|lay-?away|gcash|cod|payment)\s+(?:po\s+)?ba\b/i;

const NON_PAYMENT_INTENT_RE =
  /\b(cancel|pa-?cancel|refund|sira|basag|kulang|mali(?:ng)?\s+item|dagdag|pa-?add|isabay|palit|swap|mag-?order|order\s+(?:pa|ulit|din|rin)|bili|bibili|anong?\s+size|ilang?\s+(?:pcs|liters|kg|kilo)|sf\s+to|shipping\s+fee|lalamove|bus\s+shipping|victory\s+liner)\b/i;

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
    if (isHappyOrderReceivedCaption(caption, { requireReceivedSignal: true })) return false;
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
  staffSchedule?: StaffScheduleConfig;
}): GeneratedChatbotReply {
  return {
    topic: 'order_status',
    confidence: 0.95,
    shouldEscalate: true,
    escalationReason: 'Payment proof screenshot (fast-routed to Copilot)',
    aiReasoning:
      'Fast-routed payment receipt photo directly to AI Copilot (skipped Chatbot LLM + Answer Checker).',
    draftReply: assuranceLineForCopilotAction('payment_proof', params.staffSchedule)!,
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

const GREETING_GENERIC_PRODUCT_TOKENS = new Set([
  'with', 'para', 'stainless', 'steel', 'kaisa', 'villa', 'pcs', 'set', 'size', 'color',
]);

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
  topic?: ChatbotTopic;
  draftReply?: string;
  matchedProducts?: Array<{ name: string; variantName?: string | null }>;
  outboundPhotosCount?: number;
  shouldEscalate?: boolean;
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
  if (
    params.topic === 'general_greeting' &&
    params.draftReply &&
    params.draftReply.trim().length <= 220 &&
    !params.shouldEscalate &&
    (params.outboundPhotosCount ?? 0) === 0
  ) {
    const hasDigitOrPeso = /\d|₱/.test(params.draftReply);
    const hasPolicyKeyword =
      /\b(?:cod|lay-?away|layaway|installment|hulugan|warranty|gcash|maya|paymaya|bdo|bpi|palawan|western\s+union|free\s+shipping|shipping|delivery|deliver|courier|refund|discount|spx|bus\s+shipping|pick-?up|pickup|walk-?in|lalamove|grab|manila|sampaloc|available|pre-?order|preorder|stock|tracking|order)\b/i.test(
        params.draftReply
      );
    const lowDraft = params.draftReply.toLowerCase();
    const mentionsMatchedProduct = (params.matchedProducts ?? []).some((p) => {
      const tokens = `${p.name} ${p.variantName || ''}`
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !GREETING_GENERIC_PRODUCT_TOKENS.has(w));
      return tokens.some((t) => lowDraft.includes(t));
    });
    if (!hasDigitOrPeso && !hasPolicyKeyword && !mentionsMatchedProduct) {
      return { skipAll: false, skipAiOnly: true, reason: 'greeting_no_price' };
    }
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
  prevNeeds: BuyerNeedsMemory,
  settings?: Pick<ChatbotSettings, 'staffOffSundays' | 'staffNonWorkingDays' | 'offDayEscalationMessage'> | null
): { adReferralText: string | null; buyerNeedsSummary: string | null; staffScheduleFact: string | null } {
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
    staffScheduleFact: formatStaffScheduleForChecker(getStaffScheduleFromSettings(settings)),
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

export function sliceEarlierTranscriptForBurst<T extends ClosingTranscriptEntry & { createdAt: string }>(
  cleanTranscript: T[],
  customerLines: Array<{ created_at: string }>
): T[] {
  const firstLineMs = Date.parse(customerLines[0]?.created_at ?? '');
  return Number.isFinite(firstLineMs)
    ? cleanTranscript.filter((t) => Date.parse(t.createdAt) < firstLineMs)
    : [];
}

export function normalizeBurstClosingTopic(
  params: Parameters<typeof normalizeSafeOrderClosingTopic>[0] & {
    cleanTranscript: Array<ClosingTranscriptEntry & { createdAt: string }>;
    customerLines: Array<{ created_at: string }>;
    prevDraft: OrderIntakeDraft | null;
  }
): boolean {
  return normalizeSafeOrderClosingTopic({
    generated: params.generated,
    latestCustomerText: params.latestCustomerText,
    ruleMap: params.ruleMap,
    attachmentUrl: params.attachmentUrl,
    hasActiveOrderDraft: Boolean(params.prevDraft && params.prevDraft.items?.length > 0),
    earlierTranscript: sliceEarlierTranscriptForBurst(params.cleanTranscript, params.customerLines),
  });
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
    markProcessedFn: (sb: SupabaseClient, ids: string[]) => Promise<void>;
  }
): Promise<boolean> {
  if (params.targetPsid) return false;
  const earlierTranscript = sliceEarlierTranscriptForBurst(params.cleanTranscript, params.customerLines);
  const shouldSkip = isPureCourtesyClosingBurst({
    customerLines: params.customerLines,
    attachmentUrl: params.attachmentUrl,
    earlierTranscript,
    hasActiveOrderDraft: params.hasActiveOrderDraft,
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
