/**
 * AI Comment Responder: generates Public Comment + Private PM drafts for `pancake_post_comments`,
 * enforcing daily AI caps, overdue-installment rules, and recency cutoffs.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ChatbotSettings,
  MatchedProductContext,
  PancakeCommentIntent,
  PancakePostCommentRecord,
  PancakePostCommentStatus,
} from '@/types';
import { callColabChatJson, isColabLlmEnabled } from '@/lib/ai/colab-llm';
import { mapCommentDbRow } from '@/lib/services/pancake/pancake-ad-context-service';
import { buildCommentReplyPrompt } from './chatbot-comment-prompt';
import {
  adjustPublicReplyWithoutPm,
  sendCommentReplies,
  shouldAutoSendCommentPm,
  shouldAutoSendCommentPublic,
} from './chatbot-comment-dispatch';
import { loadCustomerContext } from './chatbot-customer-context';
import { countTodayAiCalls } from './chatbot-dashboard-service';
import { searchVerifiedFaqs } from './chatbot-knowledge-service';
import { loadInlineImageFromUrl } from './chatbot-photo-guard';
import { toMessengerText } from './chatbot-reply-engine';
import { buildAdSearchQuery, buildAdTextOnlyQuery } from './chatbot-ad-referral-service';
import { extractSearchKeywords, namesAProduct } from './chatbot-product-ranking';
import { loadProductAliases } from './chatbot-product-search';
import { searchProductsForInquiry } from './chatbot-retrieval-service';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';

export {
  adjustPublicReplyWithoutPm,
  sendCommentReplies,
  shouldAutoSendCommentPm,
  shouldAutoSendCommentPublic,
};

export const COMMENT_AI_MAX_AGE_HOURS = 24;
const SEVEN_DAYS_MS = 7 * 86400_000;
const VALID_INTENTS = new Set<PancakeCommentIntent>([
  'price_inquiry',
  'buy_intent',
  'general_question',
  'praise_or_tag',
  'complaint_or_complex',
  'non_product_banter',
]);

async function callCommentAiJson(promptText: string, postImageUrl: string | null): Promise<string | null> {
  const inlineImg = postImageUrl ? await loadInlineImageFromUrl(postImageUrl, 6000) : null;
  if (isColabLlmEnabled()) {
    return callColabChatJson({
      promptText,
      inlineImageBase64: inlineImg?.data,
      temperature: 0.2,
      maxTokens: 1024,
    });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured.');
  const model = process.env.GEMINI_LITE_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
  const parts: Array<Record<string, unknown>> = [{ text: promptText }];
  if (inlineImg) {
    parts.push({ text: '--- POST PHOTO ---' });
    parts.push({ inline_data: { mime_type: inlineImg.mimeType, data: inlineImg.data } });
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            maxOutputTokens: 1024,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini comment AI failed (${res.status}): ${errText.slice(0, 150)}`);
    }
    const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    return json?.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Returns true only when at least one matched product's name/variant matches a non-unit
 * product keyword drawn strictly from the post's own caption/campaign text (ignoring any
 * size tokens prepended from the customer's comment).
 */
export function didPostTextMatchProducts(
  postOnlyText: string,
  matchedProducts: MatchedProductContext[]
): boolean {
  if (!postOnlyText.trim() || matchedProducts.length === 0) return false;
  const productKeywords = extractSearchKeywords(postOnlyText, 12).filter(
    (k) => !k.isUnit && namesAProduct(k.label)
  );
  if (productKeywords.length === 0) return false;
  return matchedProducts.some((p) => {
    const label = `${p.name} ${p.variantName || ''}`;
    return productKeywords.some((k) => k.test.test(label));
  });
}

/**
 * Skips downloading & sending the FB post image to Gemini Vision only when the post has a
 * caption AND the post's own caption/campaign matched a catalog product cleanly.
 * Empty captions, unmatched posts, and non-post-text matches still attach the image so
 * memes/viral posts and captionless product photos keep visual context.
 */
export function shouldAttachCommentPostImage(params: {
  comment: Pick<PancakePostCommentRecord, 'postCaption' | 'postImageUrl'>;
  matchedProducts: MatchedProductContext[];
  matchedFromPostText: boolean;
}): boolean {
  if (!params.comment.postImageUrl) return false;
  if (!params.comment.postCaption?.trim()) return true;
  if (params.matchedProducts.length === 0) return true;
  if (!params.matchedFromPostText) return true;
  return false;
}

async function retrieveCommentReplyProductsDetailed(
  supabase: SupabaseClient,
  comment: Pick<PancakePostCommentRecord, 'commentText' | 'postCaption' | 'adCampaignName' | 'postImageUrl'>
): Promise<{ products: MatchedProductContext[]; matchedFromPostText: boolean }> {
  const aliases = await loadProductAliases(supabase).catch(() => []);
  const adObj = {
    campaignName: comment.adCampaignName,
    adTitle: null,
    postCaption: comment.postCaption,
  };
  const postOnlyText = buildAdTextOnlyQuery(adObj);
  const postNamesProduct = Boolean(postOnlyText && namesAProduct(postOnlyText));
  const userNamesProduct = namesAProduct(comment.commentText);

  const merge = (...lists: MatchedProductContext[][]): MatchedProductContext[] => {
    const seen = new Set<string>();
    const out: MatchedProductContext[] = [];
    for (const list of lists) {
      for (const p of list) {
        if (seen.has(p.productId)) continue;
        seen.add(p.productId);
        out.push(p);
        if (out.length >= 15) return out;
      }
    }
    return out;
  };

  let matched: MatchedProductContext[] = [];
  let matchedFromPostText = false;
  if (userNamesProduct) {
    const own = await searchProductsForInquiry(supabase, comment.commentText, undefined, 6, { aliases });
    if (postNamesProduct) {
      const postQuery = buildAdSearchQuery(comment.commentText, adObj);
      const viaPost = postQuery
        ? await searchProductsForInquiry(supabase, postQuery, undefined, 10, { aliases })
        : [];
      matchedFromPostText = didPostTextMatchProducts(postOnlyText, viaPost);
      matched = viaPost.length ? merge(own.slice(0, 10), viaPost.slice(0, 5), own) : own;
    } else {
      matched = own;
    }
  } else if (postNamesProduct) {
    const postQuery = buildAdSearchQuery(comment.commentText, adObj);
    matched = postQuery
      ? await searchProductsForInquiry(supabase, postQuery, undefined, 10, { aliases })
      : [];
    matchedFromPostText = didPostTextMatchProducts(postOnlyText, matched);
  }

  if (matched.length === 0 && comment.postImageUrl) {
    matched = await searchProductsForInquiry(supabase, '', { url: comment.postImageUrl }, 10, { aliases });
  }

  if (matched.length === 0 && comment.commentText.trim()) {
    matched = await searchProductsForInquiry(supabase, comment.commentText, undefined, 6, { aliases });
  }

  return { products: matched, matchedFromPostText };
}

/**
 * Text-first product retrieval for FB post comments so a post thumbnail never evicts
 * exact campaign/caption matches, falling back to `postImageUrl` only when text finds nothing.
 */
export async function retrieveCommentReplyProducts(
  supabase: SupabaseClient,
  comment: Pick<PancakePostCommentRecord, 'commentText' | 'postCaption' | 'adCampaignName' | 'postImageUrl'>
): Promise<MatchedProductContext[]> {
  const { products } = await retrieveCommentReplyProductsDetailed(supabase, comment);
  return products;
}

/** Generates & persists AI Public Comment + Private PM drafts for a `pancake_post_comments` row. */
export async function generateCommentReplyDraft(
  supabase: SupabaseClient,
  commentId: string,
  opts: { settings?: ChatbotSettings; forceRegenerate?: boolean } = {}
): Promise<PancakePostCommentRecord> {
  const { data: raw, error } = await supabase
    .from('pancake_post_comments')
    .select('*')
    .eq('id', commentId)
    .single();
  if (error || !raw) throw new Error(error?.message || 'Comment not found');
  const comment = mapCommentDbRow(raw as Record<string, unknown>);

  if (comment.aiGeneratedAt && !opts.forceRegenerate) {
    return comment;
  }

  const settings = opts.settings ?? (await loadChatbotSettingsAndRules(supabase)).settings;

  const [{ products: matchedProducts, matchedFromPostText }, matchedFaqs, customer] = await Promise.all([
    retrieveCommentReplyProductsDetailed(supabase, comment),
    searchVerifiedFaqs(supabase, comment.commentText, 3),
    loadCustomerContext(supabase, comment.customerPsid, null).catch(() => null),
  ]);

  const hasOverdueLayaway = Boolean(customer?.hasOverdueLayaway);
  const canPrivateReply =
    comment.canReplyPrivately && Date.now() - Date.parse(comment.commentedAt) <= SEVEN_DAYS_MS;

  const customerSummary = customer
    ? `${customer.fullName || 'Customer'} | Tier: ${customer.sukiTier || 'Standard'} | Orders: ${customer.orders.length}`
    : null;

  const promptText = buildCommentReplyPrompt({
    settings,
    comment,
    matchedProducts,
    matchedFaqs,
    customerSummary,
    hasOverdueLayaway,
    canPrivateReply,
  });

  const attachPostImage = shouldAttachCommentPostImage({
    comment,
    matchedProducts,
    matchedFromPostText,
  });
  const rawAi = await callCommentAiJson(promptText, attachPostImage ? comment.postImageUrl : null);
  let parsed: Record<string, unknown> = {};
  if (rawAi) {
    try {
      parsed = JSON.parse(rawAi.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim()) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }

  const rawIntent = String(parsed.intent || 'general_question') as PancakeCommentIntent;
  const intent: PancakeCommentIntent = VALID_INTENTS.has(rawIntent) ? rawIntent : 'general_question';
  const confidence = Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.55)));
  const isNonProductBanter = intent === 'non_product_banter';
  const shouldEscalate = Boolean(parsed.should_escalate) || !rawAi || hasOverdueLayaway || isNonProductBanter;
  const shouldSendPm = !shouldEscalate && canPrivateReply && Boolean(parsed.should_send_pm);
  const fallbackPublic = 'Hello po! Ipapasa po namin agad ang tanong ninyo sa aming sales team para ma-assist kayo. Salamat po!';
  const rawPublicReply = typeof parsed.public_reply === 'string' ? parsed.public_reply.trim() : '';
  let publicDraft = isNonProductBanter ? '' : toMessengerText(rawPublicReply || fallbackPublic);
  if (!shouldSendPm && !shouldEscalate && !canPrivateReply) {
    publicDraft = adjustPublicReplyWithoutPm(publicDraft, { requireInboxCta: false });
  }
  const pmDraft = shouldSendPm ? toMessengerText(String(parsed.pm_reply || '')) : '';

  const nextStatus: PancakePostCommentStatus =
    comment.publicReplySentAt || comment.pmReplySentAt
      ? comment.status
      : shouldEscalate
      ? 'escalated'
      : 'drafted';

  const nowIso = new Date().toISOString();
  const { data: updated, error: updErr } = await supabase
    .from('pancake_post_comments')
    .update({
      ai_intent: intent,
      ai_confidence: confidence,
      ai_reasoning: parsed.ai_reasoning ? String(parsed.ai_reasoning).slice(0, 500) : null,
      ai_should_escalate: shouldEscalate,
      ai_should_send_pm: shouldSendPm,
      ai_public_reply_draft: publicDraft || null,
      ai_pm_reply_draft: pmDraft || null,
      ai_generated_at: nowIso,
      status: nextStatus,
      updated_at: nowIso,
    })
    .eq('id', comment.id)
    .select('*')
    .single();

  if (updErr) throw updErr;
  return mapCommentDbRow(updated as Record<string, unknown>);
}

/** Generates draft for a single comment and auto-sends Public/PM only when all safety gates pass. */
export async function processSingleCommentWithAi(
  supabase: SupabaseClient,
  commentId: string,
  opts: { autoSendAllowed?: boolean; bypassDailyCap?: boolean; settings?: ChatbotSettings } = {}
): Promise<PancakePostCommentRecord | null> {
  const settings = opts.settings ?? (await loadChatbotSettingsAndRules(supabase)).settings;
  if (!settings.commentAiEnabled) return null;

  if (!opts.bypassDailyCap) {
    const todayCalls = await countTodayAiCalls(supabase);
    if (todayCalls >= settings.maxDailyAiCalls) return null;
  }

  let comment = await generateCommentReplyDraft(supabase, commentId, { settings });
  const ageMs = Date.now() - Date.parse(comment.commentedAt);
  const withinAutoAge = Number.isFinite(ageMs) && ageMs <= COMMENT_AI_MAX_AGE_HOURS * 3600_000;

  if (opts.autoSendAllowed !== false && withinAutoAge) {
    const sendPublic = shouldAutoSendCommentPublic(settings, comment);
    const sendPm = shouldAutoSendCommentPm(settings, comment);
    if (sendPublic || sendPm) {
      const res = await sendCommentReplies(supabase, {
        commentId: comment.id,
        sendPublic,
        sendPm,
        actorName: 'Ate AI (Comment Bot)',
        isBot: true,
      });
      comment = res.comment;
    }
  }
  return comment;
}

/** Processes up to `maxComments` recent un-drafted comments (`status = 'new'`), respecting `maxDailyAiCalls`. */
export async function scanAndProcessPancakeComments(
  supabase: SupabaseClient,
  opts: { maxComments?: number; autoSendAllowed?: boolean; maxAgeHours?: number; deadlineMs?: number } = {}
): Promise<{ processed: number }> {
  const { settings } = await loadChatbotSettingsAndRules(supabase);
  if (!settings.commentAiEnabled) return { processed: 0 };

  const todayCalls = await countTodayAiCalls(supabase);
  const remainingBudget = Math.max(0, settings.maxDailyAiCalls - todayCalls);
  if (remainingBudget <= 0) return { processed: 0 };

  const maxAgeHours = opts.maxAgeHours ?? COMMENT_AI_MAX_AGE_HOURS;
  const cutoffIso = new Date(Date.now() - maxAgeHours * 3600_000).toISOString();
  const limit = Math.min(10, remainingBudget, Math.max(1, opts.maxComments ?? 5));

  const { data } = await supabase
    .from('pancake_post_comments')
    .select('id')
    .eq('status', 'new')
    .is('ai_generated_at', null)
    .gte('commented_at', cutoffIso)
    .order('commented_at', { ascending: false })
    .limit(limit);

  let processed = 0;
  for (const row of data || []) {
    if (opts.deadlineMs && Date.now() >= opts.deadlineMs) break;
    try {
      await processSingleCommentWithAi(supabase, String(row.id), {
        autoSendAllowed: opts.autoSendAllowed,
        bypassDailyCap: true,
        settings,
      });
      processed++;
    } catch (err) {
      console.warn('[CommentAI] process skipped:', err);
    }
  }
  return { processed };
}
