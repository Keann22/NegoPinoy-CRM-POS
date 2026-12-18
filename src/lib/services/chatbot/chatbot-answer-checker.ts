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
  RecommendedPick,
} from '@/types';
import {
  formatPolicyFactsForChecker,
  runChatbotAnswerRules,
  type AnswerRuleCustomerContext,
} from './chatbot-answer-rules';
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
    .eq('checker_source', 'rules+ai');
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
      problems.some((p) => p.code === 'unsupported_fact' || p.code === 'wrong_product')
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

function compactProductsBlock(products: MatchedProductContext[]): string {
  if (!products.length) return '(no matched catalog products)';
  return products
    .slice(0, 10)
    .map((p) => {
      const priceParts = [`₱${Math.round(p.effectivePrice)}`];
      if (p.sellingPrice && Math.round(p.sellingPrice) !== Math.round(p.effectivePrice)) {
        priceParts.push(`reg ₱${Math.round(p.sellingPrice)}`);
      }
      if (p.installmentPrice && p.installmentPrice > 0) {
        priceParts.push(`inst ₱${Math.round(p.installmentPrice)}`);
      }
      const stockTag =
        p.availabilityStatus === 'unavailable_discontinued' || p.supplierFlagStatus === 'stop_selling'
          ? 'STOP_SELLING'
          : p.availabilityStatus === 'waiting_restock' || p.supplierFlagStatus === 'waiting_restock'
            ? 'WAITING_RESTOCK'
            : p.shelfStock > 0
              ? `shelf ${p.shelfStock}`
              : 'preorder(0 shelf)';
      const snippet = p.descriptionSnippet ? ` | ${p.descriptionSnippet.slice(0, 90)}` : '';
      return `- ${p.name}${p.variantName ? ` [${p.variantName}]` : ''} | ${priceParts.join(', ')} | ${stockTag}${snippet}`;
    })
    .join('\n');
}

function compactFaqsBlock(faqs: MatchedFaqItem[]): string {
  if (!faqs.length) return '(no matched FAQs)';
  return faqs
    .slice(0, 4)
    .map((f) => `- Q: ${f.question.slice(0, 90)} -> A: ${f.answer.slice(0, 220)}`)
    .join('\n');
}

function buildCheckerPrompt(params: {
  latestCustomerText: string;
  recentThreadLines: string;
  draftReply: string;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  customer?: AnswerRuleCustomerContext | null;
}): string {
  const orderSummary = params.customer?.orders?.length
    ? params.customer.orders
        .slice(0, 3)
        .map(
          (o) =>
            `${o.status} (total ₱${Math.round(o.totalAmount)}, bal ₱${Math.round(o.balanceDue)}${
              o.itemsSummary ? `, items: ${o.itemsSummary.slice(0, 80)}` : ''
            }${o.trackingNumber ? `, tracking: ${o.trackingNumber}` : ''})`
        )
        .join('; ')
    : 'none';

  return `You check a Philippine home-goods Messenger sales chatbot draft BEFORE it is sent to a customer.
Verify facts against the Store Facts below and the chat. Keep it strict on facts, lenient on Taglish phrasing.

=== CUSTOMER'S NEW MESSAGE(S) ===
${params.latestCustomerText.slice(0, 800)}

=== RECENT CHAT (oldest to newest) ===
${(params.recentThreadLines || '(none)').slice(-1800)}

=== BOT DRAFT TO CHECK ===
${params.draftReply.slice(0, 1200)}

=== STORE FACTS ===
Store Policy:
${formatPolicyFactsForChecker()}
Customer: ${params.customer?.fullName || '(name from Facebook/CRM profile)'} | Overdue lay-away: ${params.customer?.hasOverdueLayaway ? 'YES (no product pitch allowed)' : 'no'} | Orders: ${orderSummary}
Matched Catalog Products:
${compactProductsBlock(params.matchedProducts)}
Matched FAQs:
${compactFaqsBlock(params.matchedFaqs)}

Check:
1. Does every fact in the draft (price, size, color, specs, stock, delivery time, policy) match the Store Facts or chat?
2. Does the draft mention any customer details (address, phone number, order status) that are NOT in the chat or Store Facts?
3. Is it about the right product/variant the customer asked for?
4. Does it answer every question in the customer's new message(s)? (Honest hand-off when a spec/product isn't in Store Facts is OK.)
5. Does it promise anything the bot cannot (payment verified, order confirmed/shipped, refund, discount, exact delivery date)?

Verdict rules:
- Catalog prices in Store Facts ALWAYS override older prices mentioned earlier in the chat (e.g. Meta AI's old price).
- Do NOT flag the customer's name/honorific — the bot sees their Facebook/CRM profile name.
- Layer 1 already checked catalog prices and 20% lay-away / 50%+3-month installment math (±₱5 rounding); do NOT second-guess valid rounded lay-away/installment math.
- Never return "hold" solely because the draft hands off to the sales team ("ipapasa sa team" / "iche-check ng team"). Handing off to the team is NOT a contradiction. Use "ok" when the answer isn't in Store Facts, or "fix" at most.
- "hold": wrong or invented price, spec, size, stock, policy, or policy requirement (e.g. wrong number of references/IDs); invented customer address/phone/order; wrong product/variant; unauthorized promise; or contradicts what the customer asked/decided. If you list an "unsupported_fact" or "wrong_product" problem, the verdict MUST be "hold".
- "fix": minor issue only (missed a small secondary question, slightly confusing wording, or re-asked known info) while all stated facts and sizes are grounded.
- "ok": all facts are grounded (or it honestly hands off without inventing facts). Do NOT nitpick Taglish warmth or /shop links.

Return JSON only: {"verdict":"ok"|"fix"|"hold","problems":[{"code":"unsupported_fact"|"wrong_product"|"missed_question"|"promise"|"contradicts_chat"|"other","detail":"short English sentence (<100 chars)"}]}`;
}

async function callGeminiChecker(prompt: string): Promise<{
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
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            maxOutputTokens: 300,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      }
    );
    if (!res.ok) return { parsed: null, tokensIn: null, tokensOut: null };
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const tokensIn =
      typeof json?.usageMetadata?.promptTokenCount === 'number' ? json.usageMetadata.promptTokenCount : null;
    const tokensOut =
      typeof json?.usageMetadata?.candidatesTokenCount === 'number' ? json.usageMetadata.candidatesTokenCount : null;
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = raw ? parseAnswerCheckerJson(raw) : null;
    return { parsed, tokensIn, tokensOut };
  } catch {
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

  const prompt = buildCheckerPrompt({
    latestCustomerText: input.latestCustomerText,
    recentThreadLines: input.recentThreadLines,
    draftReply: input.draftReply,
    matchedProducts: input.matchedProducts,
    matchedFaqs: input.matchedFaqs,
    customer: input.customer,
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
