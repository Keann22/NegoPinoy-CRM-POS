import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CopilotActionPayload,
  MessengerAiActionType,
} from '@/types';
import { CopilotError, type BurstContext } from './messenger-context-builder';
import { parseAnalyzedPayload } from './messenger-payload-parser';
import { callColabChatJson, isColabLlmEnabled } from '@/lib/ai/colab-llm';
import { logGeminiCacheHit, type GeminiUsageMetadata } from '@/lib/ai/gemini-prompt-utils';
import {
  buildGenerateContentBody,
  getOrCreateExplicitCache,
  invalidateExplicitCache,
  isCachedContentError,
} from '@/lib/ai/gemini-context-cache';
import { isFuturePaymentPromiseText } from '@/lib/messenger-ai/card-guard-rules';
import { buildAnalyzerPrompt, buildAnalyzerPromptParts } from './messenger-ai-analyzer-prompt';
import {
  resolveCopilotThinkingBudget,
  screenBurstWithLiteModel,
  shouldBypassCopilotScreener,
} from './copilot-prefilter';

export { buildAnalyzerPrompt, buildAnalyzerPromptParts };

export interface AnalyzedBurstAction {
  actionType: MessengerAiActionType | 'none';
  confidence: number;
  ambiguousOrder: boolean;
  orderId: string | null;
  aiReasoning: string;
  summaryTaglish: string;
  draftReply: string | null;
  proposedPayload: CopilotActionPayload | null;
}

const RETRYABLE_HTTP = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchImageInline(url: string): Promise<{ mimeType: string; data: string } | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 3_500_000) return null;
    const mimeType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    const buf = Buffer.from(await res.arrayBuffer());
    return { mimeType, data: buf.toString('base64') };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function analyzeMessengerBurst(
  ctx: BurstContext,
  enabledTypes: MessengerAiActionType[],
  opts?: { supabase?: SupabaseClient }
): Promise<AnalyzedBurstAction> {
  const useColab = isColabLlmEnabled();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!useColab && !apiKey) throw new CopilotError('GEMINI_API_KEY is not configured on the server.', 500);
  if (enabledTypes.length === 0) {
    return { actionType: 'none', confidence: 0, ambiguousOrder: false, orderId: null, aiReasoning: 'No enabled actions.', summaryTaglish: '', draftReply: null, proposedPayload: null };
  }

  if (!useColab) {
    const bypass = shouldBypassCopilotScreener(ctx);
    if (!bypass.bypass) {
      const screen = await screenBurstWithLiteModel(ctx, apiKey!);
      if (!screen.needsCopilot) {
        return {
          actionType: 'none',
          confidence: 0.9,
          ambiguousOrder: false,
          orderId: null,
          aiReasoning: `Lite screener skipped full scan: ${screen.reason}`,
          summaryTaglish: '',
          draftReply: null,
          proposedPayload: null,
        };
      }
    }
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const inlineImg = ctx.burst.attachmentUrl ? await fetchImageInline(ctx.burst.attachmentUrl) : null;
  const { systemInstruction, userPrompt } = buildAnalyzerPromptParts(ctx, enabledTypes, Boolean(inlineImg));
  const parts: Array<Record<string, unknown>> = [{ text: userPrompt }];
  if (inlineImg) parts.push({ inline_data: { mime_type: inlineImg.mimeType, data: inlineImg.data } });

  const backoffs = [1500, 4000];
  let rawText: string | undefined;

  if (useColab) {
    rawText = await callColabChatJson({
      promptText: `${systemInstruction}\n\n${userPrompt}`,
      inlineImageBase64: inlineImg?.data,
      temperature: 0.15,
      maxTokens: 2048,
    });
  } else {
    const cacheHeader = 'You are the AI Sales Copilot for NegosyantengPinoy.Ph. Follow the cached rules and JSON schema strictly.';
    let cachedContentName = await getOrCreateExplicitCache({
      supabase: opts?.supabase, apiKey: apiKey!, cacheKey: 'copilot_analyzer', model,
      systemHeader: cacheHeader, staticPromptText: systemInstruction,
    });
    const generationConfig = {
      temperature: 0.15,
      responseMimeType: 'application/json',
      maxOutputTokens: 2560,
      thinkingConfig: { thinkingBudget: resolveCopilotThinkingBudget(ctx, Boolean(inlineImg)) },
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
        throw new CopilotError('Gemini AI Studio prepayment credits are depleted (HTTP 402). Top up credits to scan chats.', 402);
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (cachedContentName && isCachedContentError(res.status, errBody)) {
          await invalidateExplicitCache({
            supabase: opts?.supabase, cacheKey: 'copilot_analyzer', model,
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
        throw new CopilotError(`Gemini request failed (${res.status}): ${errBody.slice(0, 180)}`, 502);
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: GeminiUsageMetadata;
      };
      logGeminiCacheHit('CopilotAnalyzer', json?.usageMetadata);
      rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) break;
    } catch (err) {
      if (err instanceof CopilotError) throw err;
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

  return parseRawAnalyzerResponse({
    rawText,
    ctx,
    enabledTypes,
    hasInlineImage: Boolean(inlineImg),
  });
}

export function parseRawAnalyzerResponse(params: {
  rawText: string | undefined;
  ctx: BurstContext;
  enabledTypes: MessengerAiActionType[];
  hasInlineImage: boolean;
}): AnalyzedBurstAction {
  const { rawText, ctx, enabledTypes, hasInlineImage } = params;
  if (!rawText) {
    return { actionType: 'none', confidence: 0, ambiguousOrder: false, orderId: null, aiReasoning: 'Empty AI response.', summaryTaglish: '', draftReply: null, proposedPayload: null };
  }

  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const convAnalysis =
    parsed.conversation_analysis && typeof parsed.conversation_analysis === 'object'
      ? (parsed.conversation_analysis as Record<string, unknown>)
      : null;
  const reasonedExplanation =
    (typeof convAnalysis?.why_action_or_none === 'string' && convAnalysis.why_action_or_none.trim()) ||
    (typeof parsed.ai_reasoning === 'string' && parsed.ai_reasoning.trim()) ||
    '';

  let rawType = String(parsed.action_type || 'none').trim().toLowerCase();
  if ((rawType === 'new_order' || rawType === 'create_order') && enabledTypes.includes('order_edit_items')) {
    rawType = 'order_edit_items';
    if (!parsed.payload || typeof parsed.payload !== 'object') parsed.payload = {};
    (parsed.payload as Record<string, unknown>).createNewOrder = true;
  }
  if (rawType === 'none' || !enabledTypes.includes(rawType as MessengerAiActionType)) {
    return {
      actionType: 'none',
      confidence: Number(parsed.confidence || 0),
      ambiguousOrder: false,
      orderId: null,
      aiReasoning: reasonedExplanation || 'No CRM action needed.',
      summaryTaglish: '',
      draftReply: null,
      proposedPayload: null,
    };
  }

  const actionType = rawType as MessengerAiActionType;
  const openOrderIds = new Set(ctx.openOrders.map((o) => o.id));
  const allOrders = [...ctx.openOrders, ...ctx.recentClosedOrders];
  const allOrderIds = new Set(allOrders.map((o) => o.id));
  const variantMap = new Map(ctx.candidateVariants.map((v) => [v.id, v]));
  allOrders.forEach((o) =>
    o.items.forEach((it) => {
      if (!variantMap.has(it.productId)) {
        variantMap.set(it.productId, { id: it.productId, name: it.productName, sellingPrice: it.unitPrice, shelfStock: 0 });
      }
    })
  );

  const { orderId, ambiguousOrder, proposedPayload } = parseAnalyzedPayload({
    actionType,
    parsed,
    ctx,
    hasInlineImage,
    variantMap,
    openOrderIds,
    allOrderIds,
  });

  // Post-parse safety nets against common false positives.
  const emptyPay =
    actionType === 'payment_proof' &&
    proposedPayload?.kind === 'payment_proof' &&
    proposedPayload.totalAmount <= 0 &&
    !proposedPayload.referenceNumber;
  const emptyEdit =
    actionType === 'order_edit_items' &&
    proposedPayload?.kind === 'order_edit_items' &&
    proposedPayload.items.length === 0;
  const promiseWithoutOrder = actionType === 'payment_promise' && ctx.openOrders.length === 0;
  const futurePromiseAsProof =
    actionType === 'payment_proof' &&
    proposedPayload?.kind === 'payment_proof' &&
    // Any photo in the burst (even one that failed to load) may be the receipt: never drop it here.
    !ctx.burst.attachmentUrl &&
    !proposedPayload.referenceNumber &&
    isFuturePaymentPromiseText(ctx.burst.chatExcerpt);
  if (emptyPay || emptyEdit || promiseWithoutOrder || futurePromiseAsProof) {
    return {
      actionType: 'none',
      confidence: 0,
      ambiguousOrder: false,
      orderId: null,
      aiReasoning: futurePromiseAsProof
        ? 'Filtered by safety guard: customer only mentioned a future payment with no receipt photo or reference number.'
        : 'Filtered by safety guard (empty payment/items or promise without open order).',
      summaryTaglish: '',
      draftReply: null,
      proposedPayload: null,
    };
  }

  const conf = Number(parsed.confidence);
  return {
    actionType,
    confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0.1, conf)) : 0.6,
    ambiguousOrder,
    orderId,
    aiReasoning: reasonedExplanation || 'Detected from Messenger chat.',
    summaryTaglish: String(parsed.summary_taglish || `Action: ${actionType}`).slice(0, 160),
    draftReply: typeof parsed.draft_reply === 'string' && parsed.draft_reply.trim() ? parsed.draft_reply.trim() : null,
    proposedPayload,
  };
}
