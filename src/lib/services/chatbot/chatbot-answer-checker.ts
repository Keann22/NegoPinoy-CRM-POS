/**
 * chatbot-answer-checker.ts — Two-layer answer checker before Wais na Nanay sends a reply.
 *
 * Layer 1 (`chatbot-answer-rules.ts`): free deterministic rules (prices, policy numbers, promises,
 * stopped items, overdue lay-away pitch, unanswered hand-off).
 * Layer 2 (this file): one short Gemini 2.5 Flash call (thinkingBudget 0, temperature 0, 8s timeout,
 * ~1.5k tokens, no persona prompt, no images) when Layer 1 didn't already hold and the draft has facts.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AnswerCheckerMode,
  AnswerCheckerVerdict,
  AnswerProblem,
  ChatbotAnswerCheckResult,
  MatchedFaqItem,
  MatchedProductContext,
  OutboundProductPhoto,
  RecommendedPick,
} from '@/types';
import {
  runChatbotAnswerRules,
  type AnswerRuleCustomerContext,
} from './chatbot-answer-rules';
import { logGeminiCacheHit, type GeminiUsageMetadata, type SplitPrompt } from '@/lib/ai/gemini-prompt-utils';
import { buildCheckerPromptParts } from './chatbot-answer-checker-prompt';
import { startOfTodayPhtIso } from './chatbot-dashboard-service';

// Gemini 2.5 Flash pricing (keep in one place for 7-day cost estimate & replay report)
export const GEMINI_FLASH_USD_PER_M_INPUT = 0.30;
export const GEMINI_FLASH_USD_PER_M_OUTPUT = 2.50;
export const USD_TO_PHP_RATE = 58;

export function estimateCheckerCostPhp(tokensIn: number, tokensOut: number): number {
  const usd =
    (Math.max(0, tokensIn) * GEMINI_FLASH_USD_PER_M_INPUT +
      Math.max(0, tokensOut) * GEMINI_FLASH_USD_PER_M_OUTPUT) /
    1_000_000;
  return Math.round(usd * USD_TO_PHP_RATE * 10000) / 10000;
}

const VALID_AI_CODES = new Set([
  'unsupported_fact',
  'wrong_product',
  'missed_question',
  'promise',
  'contradicts_chat',
  'other',
]);

const POLICY_FACT_KEYWORD_RE =
  /\b(?:cod|lay-?away|layaway|installment|warranty|gcash|free\s+shipping|refund|discount|spx|bus\s+shipping)\b/i;

/** Returns false for short fact-free replies ("Salamat po! Ingat po.") so we skip the AI call. */
export function hasCheckableFacts(draftReply: string, matchedProducts: MatchedProductContext[]): boolean {
  const clean = draftReply.trim();
  if (!clean) return false;
  if (clean.length >= 120) return true;
  if (/\d|₱/.test(clean)) return true;
  if (POLICY_FACT_KEYWORD_RE.test(clean)) return true;

  const low = clean.toLowerCase();
  for (const p of matchedProducts) {
    const tokens = `${p.name} ${p.variantName || ''}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    if (tokens.some((t) => low.includes(t))) return true;
  }
  return false;
}

export function formatCheckerEscalationReason(check: ChatbotAnswerCheckResult | null | undefined): string {
  const details = (check?.problems || [])
    .map((p) => p.detail.trim())
    .filter(Boolean)
    .slice(0, 2);
  const summary = details.length ? details.join('; ') : 'Flagged by answer checker';
  return `Answer checker: ${summary}`.slice(0, 240);
}

export async function countTodayCheckerAiCalls(supabase: SupabaseClient): Promise<number> {
  const { count } = await supabase
    .from('chatbot_replies')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', startOfTodayPhtIso())
    .in('checker_source', ['rules+ai', 'ai_error']);
  return Number(count || 0);
}

export function parseAnswerCheckerJson(
  raw: string
): { verdict: AnswerCheckerVerdict; problems: AnswerProblem[] } | null {
  try {
    const cleaned = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
    const parsed = JSON.parse(cleaned) as { verdict?: unknown; problems?: unknown };
    const verdict = String(parsed.verdict || '') as AnswerCheckerVerdict;
    if (verdict !== 'ok' && verdict !== 'fix' && verdict !== 'hold') return null;

    const rawProblems = Array.isArray(parsed.problems) ? parsed.problems : [];
    const problems: AnswerProblem[] = rawProblems
      .map((item): AnswerProblem | null => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const rawCode = String(r.code || 'other').trim();
        const code = VALID_AI_CODES.has(rawCode) ? rawCode : 'other';
        const detail = String(r.detail || '').trim().slice(0, 140);
        if (!detail) return null;
        return {
          code,
          detail,
          severity: verdict === 'hold' ? 'hold' : 'warn',
          layer: 'ai',
        };
      })
      .filter((x): x is AnswerProblem => Boolean(x))
      .slice(0, 4);

    const finalVerdict: AnswerCheckerVerdict =
      verdict === 'fix' &&
      problems.some((p) => p.code === 'unsupported_fact' || p.code === 'wrong_product' || p.code === 'promise')
        ? 'hold'
        : verdict;
    if (finalVerdict === 'hold') {
      for (const p of problems) p.severity = 'hold';
    }

    return { verdict: finalVerdict, problems: finalVerdict === 'ok' ? [] : problems };
  } catch {
    return null;
  }
}

async function callGeminiChecker(prompt: SplitPrompt): Promise<{
  parsed: { verdict: AnswerCheckerVerdict; problems: AnswerProblem[] } | null;
  tokensIn: number | null;
  tokensOut: number | null;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { parsed: null, tokensIn: null, tokensOut: null };

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8_000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompt.systemInstruction }] },
          contents: [{ parts: [{ text: prompt.userPrompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            maxOutputTokens: 300,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      }
    );
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`[AnswerChecker] Gemini HTTP ${res.status}: ${errBody.slice(0, 160)}`);
      return { parsed: null, tokensIn: null, tokensOut: null };
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: GeminiUsageMetadata;
    };
    logGeminiCacheHit('AnswerChecker', json?.usageMetadata);
    const tokensIn =
      typeof json?.usageMetadata?.promptTokenCount === 'number' ? json.usageMetadata.promptTokenCount : null;
    const tokensOut =
      typeof json?.usageMetadata?.candidatesTokenCount === 'number' ? json.usageMetadata.candidatesTokenCount : null;
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = raw ? parseAnswerCheckerJson(raw) : null;
    if (!parsed) {
      console.warn('[AnswerChecker] Invalid or empty Gemini JSON:', (raw || '(empty)').slice(0, 160));
    }
    return { parsed, tokensIn, tokensOut };
  } catch (err) {
    console.warn('[AnswerChecker] Gemini call failed:', err instanceof Error ? err.message : String(err));
    return { parsed: null, tokensIn: null, tokensOut: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkChatbotAnswer(input: {
  supabase?: SupabaseClient;
  mode: AnswerCheckerMode;
  dailyCap: number;
  skipFixedText?: boolean;
  /** Skip Layer 2 Gemini call while still running Layer 1 deterministic rules. */
  skipAiCall?: boolean;
  skipDailyCapCheck?: boolean;
  todayAiCallsUsed?: number;
  draftReply: string;
  latestCustomerText: string;
  recentThreadLines: string;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  recommendedPicks?: RecommendedPick[];
  customer?: AnswerRuleCustomerContext | null;
  customerQuestions?: string[];
  pendingShopOrderSummary?: string | null;
  adReferralText?: string | null;
  buyerNeedsSummary?: string | null;
  customerSentImage?: boolean;
  preorderLeadTimeNote?: string | null;
  outboundPhotos?: OutboundProductPhoto[];
  staffScheduleFact?: string | null;
}): Promise<{ answerCheck: ChatbotAnswerCheckResult; checkerBlocked: boolean }> {
  if (input.mode === 'off' || input.skipFixedText) {
    return {
      answerCheck: { verdict: null, problems: [], source: 'skipped', tokensIn: null, tokensOut: null },
      checkerBlocked: false,
    };
  }

  const { problems: ruleProblems } = runChatbotAnswerRules({
    draftReply: input.draftReply,
    matchedProducts: input.matchedProducts,
    matchedFaqs: input.matchedFaqs,
    recommendedPicks: input.recommendedPicks,
    customer: input.customer,
    customerMessagesText: input.latestCustomerText,
    earlierTranscriptText: input.recentThreadLines,
    customerQuestions: input.customerQuestions,
    pendingShopOrderSummary: input.pendingShopOrderSummary,
    adReferralText: input.adReferralText,
    buyerNeedsSummary: input.buyerNeedsSummary,
    customerSentImage: input.customerSentImage,
  });

  const hasRuleHold = ruleProblems.some((p) => p.severity === 'hold');
  if (hasRuleHold) {
    return {
      answerCheck: { verdict: 'hold', problems: ruleProblems, source: 'rules_only', tokensIn: null, tokensOut: null },
      checkerBlocked: input.mode === 'enforce',
    };
  }

  if (!hasCheckableFacts(input.draftReply, input.matchedProducts)) {
    return {
      answerCheck: {
        verdict: ruleProblems.length > 0 ? 'fix' : 'ok',
        problems: ruleProblems,
        source: 'rules_only',
        tokensIn: null,
        tokensOut: null,
      },
      checkerBlocked: false,
    };
  }

  if (input.skipAiCall) {
    return {
      answerCheck: {
        verdict: ruleProblems.length > 0 ? 'fix' : 'ok',
        problems: ruleProblems,
        source: 'rules_only',
        tokensIn: null,
        tokensOut: null,
      },
      checkerBlocked: false,
    };
  }

  if (!input.skipDailyCapCheck) {
    const usedToday =
      typeof input.todayAiCallsUsed === 'number'
        ? input.todayAiCallsUsed
        : input.supabase
          ? await countTodayCheckerAiCalls(input.supabase).catch(() => 0)
          : 0;
    if (usedToday >= input.dailyCap) {
      return {
        answerCheck: {
          verdict: ruleProblems.length > 0 ? 'fix' : 'ok',
          problems: ruleProblems,
          source: 'rules_only',
          tokensIn: null,
          tokensOut: null,
        },
        checkerBlocked: false,
      };
    }
  }

  const prompt = buildCheckerPromptParts({
    latestCustomerText: input.latestCustomerText,
    recentThreadLines: input.recentThreadLines,
    draftReply: input.draftReply,
    matchedProducts: input.matchedProducts,
    matchedFaqs: input.matchedFaqs,
    customer: input.customer,
    pendingShopOrderSummary: input.pendingShopOrderSummary,
    adReferralText: input.adReferralText,
    buyerNeedsSummary: input.buyerNeedsSummary,
    preorderLeadTimeNote: input.preorderLeadTimeNote,
    outboundPhotos: input.outboundPhotos,
    staffScheduleFact: input.staffScheduleFact,
  });
  const aiRes = await callGeminiChecker(prompt);
  if (!aiRes.parsed) {
    return {
      answerCheck: {
        verdict: null,
        problems: ruleProblems,
        source: 'ai_error',
        tokensIn: aiRes.tokensIn,
        tokensOut: aiRes.tokensOut,
      },
      checkerBlocked: false,
    };
  }

  const mergedProblems = [...ruleProblems, ...aiRes.parsed.problems];
  const finalVerdict: AnswerCheckerVerdict =
    aiRes.parsed.verdict === 'hold'
      ? 'hold'
      : aiRes.parsed.verdict === 'fix' || ruleProblems.length > 0
        ? 'fix'
        : 'ok';

  return {
    answerCheck: {
      verdict: finalVerdict,
      problems: mergedProblems,
      source: 'rules+ai',
      tokensIn: aiRes.tokensIn,
      tokensOut: aiRes.tokensOut,
    },
    checkerBlocked: input.mode === 'enforce' && finalVerdict === 'hold',
  };
}
