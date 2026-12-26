import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BuyerNeedsMemory,
  ChatbotAnswerCheckResult,
  ChatbotSettings,
  ChatbotTopic,
  CopilotHandoffInstruction,
  CopilotHandoffIntent,
  CustomerLifeClue,
  MetaTransferReason,
  OrderIntakeDraft,
  PendingHandoff,
  RecommendedPick,
} from '@/types';
import { buildOffDayEscalationHoldingMessage, getStaffScheduleFromSettings } from '@/lib/chatbot/staff-schedule';
import { phtToday } from '@/lib/shipping/ship-hold-rules';
import { stripDataUri } from '@/lib/services/product-image-embedding-service';
import { callColabChatJson, isColabLlmEnabled } from '@/lib/ai/colab-llm';
import { logGeminiCacheHit, type GeminiUsageMetadata } from '@/lib/ai/gemini-prompt-utils';
import {
  buildGenerateContentBody,
  getOrCreateExplicitCache,
  invalidateExplicitCache,
  isCachedContentError,
} from '@/lib/ai/gemini-context-cache';
import { ChatbotError } from './chatbot-knowledge-service';
import { isHappyOrderReceivedCaption } from './chatbot-closing-classifier';
import { mergeBuyerNeeds, parseDetectedLifeNotes } from './chatbot-life-notes';
import { mergeOrderIntakeDraft } from './chatbot-order-intake';
import { buildChatbotPromptParts } from './chatbot-persona-prompt';
import {
  applyUnverifiedPhotoGuard,
  loadInlineImageFromUrl,
  selectCandidateReferencePhotos,
} from './chatbot-photo-guard';
import { MAX_OUTBOUND_PRODUCT_PHOTOS } from './chatbot-photo-sender';
import { isPaymentReceiptCaption } from './chatbot-product-ranking';
import type { RetrievedChatbotContext } from './chatbot-retrieval-service';
import { toMessengerText, withoutUrgency } from './chatbot-text-guards';

export { toMessengerText, withoutUrgency };

export interface GeneratedChatbotReply {
  topic: ChatbotTopic;
  confidence: number;
  shouldEscalate: boolean;
  escalationReason: string | null;
  aiReasoning: string;
  draftReply: string;
  customerQuestions: string[];
  aboutPending: boolean;
  buyerNeeds: BuyerNeedsMemory;
  detectedLifeNotes: CustomerLifeClue[];
  recommendedPicks: RecommendedPick[];
  orderDraft: OrderIntakeDraft | null;
  copilotHandoff: CopilotHandoffInstruction;
  /** True when the AI gave no usable answer (fallback text). Its "no handoff" must not hide the chat from Copilot. */
  aiFailed: boolean;
  /** True when applyUnverifiedPhotoGuard replaced/blocked an unverified photo price quote. */
  photoGuarded: boolean;
  /** True only when applyUnverifiedPhotoGuard actually replaced `draftReply` with the safe photo prompt. */
  photoDraftReplaced: boolean;
  /** Validated catalog productId when the bot wants to attach a signed /shop link. */
  attachShopProductId?: string | null;
  /** Validated catalog productIds whose photos should be sent in Messenger. */
  sendPhotoProductIds: string[];
  answerCheck?: ChatbotAnswerCheckResult | null;
  checkerBlocked?: boolean;
}

const VALID_HANDOFF_INTENTS = new Set<CopilotHandoffIntent>([
  'new_order',
  'edit_order',
  'payment_proof',
  'order_hold',
  'order_cancel',
  'bus_shipping',
  'damage_complaint',
  'delivery_note',
  'none',
]);

const DEFAULT_HANDOFF: CopilotHandoffInstruction = {
  needed: false,
  intent: 'none',
  instruction: null,
  orderId: null,
};

const VALID_TOPICS = new Set<ChatbotTopic>([
  'buying_consultation',
  'product_inquiry',
  'faq_policy',
  'order_status',
  'order_intake',
  'general_greeting',
]);

const RETRYABLE_HTTP = new Set([429, 500, 502, 503, 504]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function resolveInlineImage(
  attachmentUrl?: string | null,
  imageDataUri?: string | null
): Promise<{ mimeType: string; data: string } | null> {
  if (imageDataUri) {
    const parsed = stripDataUri(imageDataUri);
    return parsed.base64 ? { mimeType: parsed.mimeType, data: parsed.base64 } : null;
  }
  if (!attachmentUrl) return null;
  return loadInlineImageFromUrl(attachmentUrl, 8000);
}

export { mergeBuyerNeeds };

export async function generateChatbotReply(input: {
  supabase?: SupabaseClient;
  settings: ChatbotSettings;
  enabledTopics: ChatbotTopic[];
  context: RetrievedChatbotContext;
  prevBuyerNeeds: BuyerNeedsMemory;
  prevOrderDraft: OrderIntakeDraft | null;
  transferReason: MetaTransferReason | null;
  transcriptText: string;
  latestCustomerText: string;
  attachmentUrl?: string | null;
  imageDataUri?: string | null;
  pendingShopOrderSummary?: string | null;
  pendingHandoff?: PendingHandoff | null;
}): Promise<GeneratedChatbotReply> {
  const useColab = isColabLlmEnabled();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!useColab && !apiKey) throw new ChatbotError('GEMINI_API_KEY is not configured on the server.', 500);

  const enabled = input.enabledTopics.length ? input.enabledTopics : Array.from(VALID_TOPICS);
  const { systemInstruction, userPrompt } = buildChatbotPromptParts({
    settings: input.settings,
    enabledTopics: enabled,
    context: input.context,
    buyerNeeds: input.prevBuyerNeeds,
    orderDraft: input.prevOrderDraft,
    transferReason: input.transferReason,
    transcriptText: input.transcriptText,
    latestCustomerText: input.latestCustomerText,
    hasImage: Boolean(input.attachmentUrl || input.imageDataUri),
    pendingShopOrderSummary: input.pendingShopOrderSummary ?? null,
    pendingHandoff: input.pendingHandoff ?? null,
  });

  const inlineImg = await resolveInlineImage(input.attachmentUrl, input.imageDataUri);
  const parts: Array<Record<string, unknown>> = [{ text: userPrompt }];
  let referencePhotosSent = 0;
  if (inlineImg) {
    parts.push({ text: '--- IMAGE 1: CUSTOMER ATTACHED PHOTO ---' });
    parts.push({ inline_data: { mime_type: inlineImg.mimeType, data: inlineImg.data } });

    if (
      !useColab &&
      !isPaymentReceiptCaption(input.latestCustomerText) &&
      input.context.matchedProducts.length > 0
    ) {
      const candidates = selectCandidateReferencePhotos(input.context.matchedProducts, 3);
      const refImages = await Promise.all(candidates.map((c) => loadInlineImageFromUrl(c.imageUrl, 3500)));
      refImages.forEach((refImg, idx) => {
        if (!refImg) return;
        const c = candidates[idx];
        const simTag =
          c.matchSource === 'image' && c.similarity != null
            ? `, visual ${Math.round(c.similarity * 100)}%`
            : '';
        referencePhotosSent++;
        parts.push({
          text: `--- CATALOG REFERENCE PHOTO #${referencePhotosSent}: ${c.name} (id="${c.productId}", ₱${c.effectivePrice}${simTag}) ---`,
        });
        parts.push({ inline_data: { mime_type: refImg.mimeType, data: refImg.data } });
      });
    }
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const backoffs = [1500, 4000];
  let rawText: string | undefined;

  if (useColab) {
    rawText = await callColabChatJson({
      promptText: `${systemInstruction}\n\n${userPrompt}`,
      inlineImageBase64: inlineImg?.data,
      temperature: 0.25,
      maxTokens: 2048,
    });
  } else {
    const cacheHeader = "You are NegosyantengPinoy.Ph's Buying Assistant on Facebook Messenger. Follow the cached persona, policy, grounding, and JSON format instructions strictly.";
    let cachedContentName = await getOrCreateExplicitCache({
      supabase: input.supabase, apiKey: apiKey!, cacheKey: 'chatbot_reply', model,
      systemHeader: cacheHeader, staticPromptText: systemInstruction,
    });
    const generationConfig = {
      temperature: 0.25, responseMimeType: 'application/json',
      maxOutputTokens: 2048, thinkingConfig: { thinkingBudget: 0 },
    };
    let retriedUncached = false;
    for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 28_000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify(buildGenerateContentBody({ cachedContentName, systemInstruction, parts, generationConfig })),
        }
      );

      if (res.status === 402) {
        throw new ChatbotError('Gemini AI Studio prepayment credits are depleted (HTTP 402).', 402);
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (cachedContentName && isCachedContentError(res.status, errBody)) {
          await invalidateExplicitCache({
            supabase: input.supabase, cacheKey: 'chatbot_reply', model,
            systemHeader: cacheHeader, staticPromptText: systemInstruction,
          });
          cachedContentName = null;
          if (!retriedUncached) {
            retriedUncached = true;
            attempt--;
          }
          continue;
        }
        if (RETRYABLE_HTTP.has(res.status) && attempt < 2) {
          await sleep(backoffs[attempt]);
          continue;
        }
        throw new ChatbotError(`Gemini request failed (${res.status}): ${errBody.slice(0, 180)}`, 502);
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: GeminiUsageMetadata;
      };
      logGeminiCacheHit('ChatbotReply', json?.usageMetadata);
      rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) break;
    } catch (err) {
      if (err instanceof ChatbotError) throw err;
      if (attempt < 2) {
        await sleep(backoffs[attempt]);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
    }
  }

  if (!rawText) {
    return {
      topic: 'general_greeting',
      confidence: 0.3,
      shouldEscalate: true,
      escalationReason: 'Empty AI response',
      aiReasoning: 'Gemini returned an empty response.',
      draftReply: buildOffDayEscalationHoldingMessage(getStaffScheduleFromSettings(input.settings)) || 'Hello po! Sandali lang po, ipapasa ko lang sa aming sales team para ma-assist kayo nang maayos. Salamat po!',
      customerQuestions: [],
      aboutPending: false,
      buyerNeeds: input.prevBuyerNeeds,
      detectedLifeNotes: [],
      recommendedPicks: [],
      orderDraft: input.prevOrderDraft,
      copilotHandoff: DEFAULT_HANDOFF,
      aiFailed: true,
      photoGuarded: false,
      photoDraftReplaced: false,
      sendPhotoProductIds: [],
    };
  }

  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const rawTopic = String(parsed.topic || 'buying_consultation') as ChatbotTopic;
  const topic: ChatbotTopic = VALID_TOPICS.has(rawTopic) ? rawTopic : 'buying_consultation';
  const conf = Number(parsed.confidence);
  const confidence = Number.isFinite(conf) ? Math.min(1, Math.max(0.1, conf)) : 0.6;

  let shouldEscalate = Boolean(parsed.should_escalate);
  let escalationReason = typeof parsed.escalation_reason === 'string' && parsed.escalation_reason.trim()
    ? parsed.escalation_reason.trim()
    : null;

  const isHappyReceived = isHappyOrderReceivedCaption(input.latestCustomerText, {
    requireReceivedSignal: true,
  });

  // Hard server-side safety overrides
  if (input.transferReason === 'community_standards') {
    shouldEscalate = true;
    escalationReason = escalationReason || 'Meta flagged Community Standards — human review required.';
  } else if (input.transferReason === 'payment_completed' && !isHappyReceived) {
    shouldEscalate = true;
    escalationReason = escalationReason || 'Payment completed transfer — route to payment verification / Sales Copilot.';
  }

  const detectedLifeNotes = parseDetectedLifeNotes(parsed.life_notes_detected, {
    todayPht: phtToday(),
    source: 'chatbot',
  });
  const buyerNeeds = mergeBuyerNeeds(
    input.prevBuyerNeeds,
    parsed.buyer_needs_update as Record<string, unknown> | undefined,
    detectedLifeNotes
  );

  const productMap = new Map(input.context.matchedProducts.map((p) => [p.productId, p]));
  const rawPicks = Array.isArray(parsed.recommended_picks) ? parsed.recommended_picks : [];
  const recommendedPicks: RecommendedPick[] = input.context.customer?.hasOverdueLayaway
    ? []
    : rawPicks
        .map((p): RecommendedPick | null => {
          if (!p || typeof p !== 'object') return null;
          const r = p as Record<string, unknown>;
          const pid = typeof r.productId === 'string' && productMap.has(r.productId) ? r.productId : null;
          const matched = pid ? productMap.get(pid) : undefined;
          const tier = (['best_fit', 'wais_budget', 'upgrade'].includes(String(r.tier))
            ? String(r.tier)
            : 'best_fit') as RecommendedPick['tier'];
          const productName = matched?.name || String(r.productName || '').trim();
          if (!productName) return null;
          return {
            tier,
            productId: pid,
            productName,
            price: matched ? matched.effectivePrice : Number(r.price || 0),
            reasonTaglish: String(r.reasonTaglish || '').slice(0, 180),
          };
        })
        .filter((x): x is RecommendedPick => Boolean(x))
        .slice(0, 3);

  const orderDraft = mergeOrderIntakeDraft(
    input.prevOrderDraft,
    parsed.order_draft_update as Record<string, unknown> | undefined,
    input.context.matchedProducts,
    input.context.customer
  );

  const rawHandoff = (parsed.copilot_handoff && typeof parsed.copilot_handoff === 'object'
    ? parsed.copilot_handoff
    : {}) as Record<string, unknown>;
  const rawIntent = String(rawHandoff.intent || 'none').trim() as CopilotHandoffIntent;
  const handoffIntent: CopilotHandoffIntent = VALID_HANDOFF_INTENTS.has(rawIntent) ? rawIntent : 'none';
  let copilotHandoff: CopilotHandoffInstruction = {
    needed: Boolean(rawHandoff.needed) && handoffIntent !== 'none',
    intent: handoffIntent,
    instruction:
      typeof rawHandoff.instruction === 'string' && rawHandoff.instruction.trim()
        ? rawHandoff.instruction.trim().slice(0, 260)
        : null,
    orderId:
      typeof rawHandoff.order_id === 'string' && rawHandoff.order_id.trim() && rawHandoff.order_id.trim().toLowerCase() !== 'null'
        ? rawHandoff.order_id.trim()
        : null,
  };
  if (input.transferReason === 'payment_completed' && !isHappyReceived && !copilotHandoff.needed) {
    copilotHandoff = {
      needed: true,
      intent: 'payment_proof',
      instruction: 'Meta flagged payment_completed transfer — verify payment proof if attached.',
      orderId: copilotHandoff.orderId,
    };
  }

  const draftReply = toMessengerText(String(parsed.draft_reply || '')) ||
    'Hello po! Pasensya na po, paki-confirm lang ng detalye para ma-check po namin nang tama para sa inyo. Salamat po!';

  // "Verified" counts only when the model saw a catalog photo to compare with. On Colab no
  // reference photo is sent (and a text-only model never sees the customer's photo either), so
  // its "true" is a guess; it then falls to the guard's visual-match / price checks.
  const rawPhotoMatch = typeof parsed.photo_match_verified === 'boolean' ? parsed.photo_match_verified : null;
  const photoMatchVerified = rawPhotoMatch === true && referencePhotosSent === 0 ? null : rawPhotoMatch;
  const guarded = applyUnverifiedPhotoGuard({
    hasImage: Boolean(input.attachmentUrl || input.imageDataUri),
    customerImageLoaded: Boolean(inlineImg),
    latestCustomerText: input.latestCustomerText,
    matchedProducts: input.context.matchedProducts,
    photoMatchVerified,
    copilotHandoffIntent: copilotHandoff.intent,
    shouldEscalate,
    escalationReason,
    confidence,
    draftReply,
  });

  const rawAttachId =
    typeof parsed.attach_shop_product_id === 'string' && productMap.has(parsed.attach_shop_product_id)
      ? parsed.attach_shop_product_id
      : null;
  const sendPhotoProductIds = Array.isArray(parsed.send_photo_product_ids)
    ? Array.from(
        new Set(
          parsed.send_photo_product_ids
            .map((id) => (typeof id === 'string' ? id.trim() : ''))
            .filter((id) => Boolean(id) && productMap.has(id))
        )
      ).slice(0, MAX_OUTBOUND_PRODUCT_PHOTOS)
    : [];
  const customerQuestions = Array.isArray(parsed.customer_questions)
    ? parsed.customer_questions
        .map((q) => (typeof q === 'string' ? q.trim() : ''))
        .filter(Boolean)
        .map((q) => q.slice(0, 160))
        .slice(0, 8)
    : [];
  const aboutPending = Boolean(parsed.about_pending);

  return {
    topic,
    confidence: guarded.confidence,
    shouldEscalate: guarded.shouldEscalate,
    escalationReason: guarded.escalationReason,
    aiReasoning: String(parsed.ai_reasoning || 'Generated using Wais na Nanay persona.'),
    draftReply: guarded.draftReply,
    customerQuestions,
    aboutPending,
    buyerNeeds,
    detectedLifeNotes,
    recommendedPicks,
    orderDraft,
    copilotHandoff,
    aiFailed: false,
    photoGuarded: guarded.guarded,
    photoDraftReplaced: guarded.draftReplaced,
    attachShopProductId: rawAttachId,
    sendPhotoProductIds,
  };
}
