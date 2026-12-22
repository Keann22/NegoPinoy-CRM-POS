import { COPILOT_ACTION_HINT_RE } from './messenger-thread-context';
import type { BurstContext } from './messenger-context-builder';

export const STRONG_ORDER_OR_CONTACT_RE =
  /(?:\+?63|0)9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b|₱\s*\d|\b(pa-?order|order\s+ko|kukunin\s+ko|tuloy\s+po|cod\s+na|mine\s+\w|gcash|bdo|bpi|maya|palawan|western\s+union|lalamove|grab|pick-?up|pickup|address|brgy|barangay)\b/i;

const SCREENER_TIMEOUT_MS = 6_000;

export function isCopilotPrefilterEnabled(): boolean {
  return process.env.COPILOT_PREFILTER_ENABLED !== 'false';
}

export function shouldBypassCopilotScreener(ctx: BurstContext): { bypass: boolean; reason: string | null } {
  if (!isCopilotPrefilterEnabled()) return { bypass: true, reason: 'disabled' };
  if (ctx.burst.attachmentUrl) return { bypass: true, reason: 'has_image' };
  if (ctx.chatbotHint?.handoff?.needed) return { bypass: true, reason: 'chatbot_handoff' };
  if (ctx.waitingPrompts.length > 0) return { bypass: true, reason: 'open_waiting_prompt' };
  if (COPILOT_ACTION_HINT_RE.test(ctx.burst.chatExcerpt)) return { bypass: true, reason: 'action_hint_keyword' };
  if (STRONG_ORDER_OR_CONTACT_RE.test(ctx.burst.chatExcerpt)) return { bypass: true, reason: 'order_or_contact_signal' };
  return { bypass: false, reason: null };
}

export function resolveCopilotThinkingBudget(ctx: BurstContext, hasInlineImage: boolean): number {
  const trimmed = process.env.COPILOT_THINKING_BUDGET?.trim();
  const parsed = trimmed ? Number(trimmed) : 512;
  const maxBudget = Number.isFinite(parsed) ? Math.max(0, parsed) : 512;
  if (maxBudget === 0) return 0;

  const handoffIntent = ctx.chatbotHint?.handoff?.intent;
  if (
    hasInlineImage ||
    ctx.openOrders.length >= 2 ||
    ctx.waitingPrompts.length > 0 ||
    handoffIntent === 'payment_proof' ||
    handoffIntent === 'edit_order'
  ) {
    return maxBudget;
  }
  return 0;
}

export function buildCopilotScreenerPrompt(ctx: BurstContext): string {
  const openSummaries = ctx.openOrders.length
    ? ctx.openOrders
        .slice(0, 3)
        .map((o) => `- ${o.shortId} [${o.status}] ${o.paymentMethod} bal=₱${o.balanceDue}`)
        .join('\n')
    : 'None';

  const recentLines = ctx.recentThread.length
    ? ctx.recentThread
        .slice(-3)
        .map((m) => `[${m.senderType === 'customer' ? 'CUSTOMER' : 'SALES'}]: ${m.text.slice(0, 160)}`)
        .join('\n')
    : '(none)';

  return `Decide if the latest Messenger customer burst could possibly require a CRM action (recall-biased screener).
OPEN ORDERS (${ctx.openOrders.length}):
${openSummaries}
RECENT CLOSED ORDERS: ${ctx.recentClosedOrders.length}

LAST MESSAGE FROM SALES/PAGE:
${ctx.lastStaffQuestion || 'None'}

LAST 3 EARLIER MESSAGES:
${recentLines}

LATEST CUSTOMER BURST:
${ctx.burst.chatExcerpt.slice(0, 600)}

Return ONLY JSON: {"needs_copilot": true|false, "reason": "short"}
- Return true for ANY possible new order confirmation, order edit/add/swap/cancel/hold/reschedule, payment sent/promised, delivery note/address/phone, bus shipping, or damaged/missing item complaint — INCLUDING short confirmations ("Opo", "Yes", "32cm", color choice) answering Sales's question.
- Return false ONLY for pure product/price/size/FAQ inquiries, undecided browsing, or casual chat/thanks.
- When unsure, return true.`;
}

export function parseCopilotScreenerJson(raw: string): { needsCopilot: boolean; reason: string } | null {
  try {
    const cleaned = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
    const parsed = JSON.parse(cleaned) as { needs_copilot?: unknown; reason?: unknown };
    if (typeof parsed.needs_copilot !== 'boolean') return null;
    const reason = typeof parsed.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim().slice(0, 120) : 'ok';
    return { needsCopilot: parsed.needs_copilot, reason };
  } catch {
    return null;
  }
}

export async function screenBurstWithLiteModel(
  ctx: BurstContext,
  apiKey: string,
  fetchFn?: typeof fetch
): Promise<{ needsCopilot: boolean; reason: string }> {
  const model = process.env.GEMINI_LITE_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
  const fetchImpl = fetchFn ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SCREENER_TIMEOUT_MS);
  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: buildCopilotScreenerPrompt(ctx) }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            maxOutputTokens: 128,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      }
    );
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`[CopilotPrefilter] Lite screener failed (${res.status}): ${errBody.slice(0, 160)}`);
      return { needsCopilot: true, reason: 'screener_fail_open' };
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = raw ? parseCopilotScreenerJson(raw) : null;
    if (!parsed) {
      console.warn('[CopilotPrefilter] Invalid or truncated Lite screener JSON:', (raw || '(empty)').slice(0, 160));
      return { needsCopilot: true, reason: 'screener_fail_open' };
    }
    return parsed;
  } catch (err) {
    console.warn('[CopilotPrefilter] Lite screener error:', err instanceof Error ? err.message : String(err));
    return { needsCopilot: true, reason: 'screener_fail_open' };
  } finally {
    clearTimeout(timer);
  }
}
