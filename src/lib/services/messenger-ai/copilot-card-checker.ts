/**
 * Copilot Card Guard, layer 2: a second opinion on a new card (owner, 2026-12-05).
 *
 * The 2026-12-05 queue check found 68 valid cards with something wrong: wrong size or color, an
 * item missing, lay-away vs COD, the wrong order, or a question treated as an order. Before a card
 * is saved, this asks: does the card match what the customer said?
 *   1. Cheap checks first (`quickMismatchProblems`): a size/color the card doesn't have, or a payment
 *      far above what the linked order owes. If they find something, no Gemini call.
 *   2. Otherwise one short Gemini call for edits, new orders, holds, cancels, complaints, promises and
 *      notes. Payments and bus cards get the cheap checks only (the receiver/ref checks cover them).
 * The verdict is a label on the card ("Checker: please verify"). It never blocks a card: if Gemini
 * fails or is out of credit, the card is saved without a label. A card the checker calls "not an
 * action" is closed only when the owners turn on Auto-close for that check type (shadow by default).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { quickMismatchProblems } from '@/lib/messenger-ai/card-guard-rules';
import { ruleTypeForAction } from '@/lib/messenger-ai/urgency';
import type {
  CopilotActionPayload,
  CopilotGuardVerdict,
  CopilotOpenOrderOption,
  MessengerAiActionType,
} from '@/types';
import { prepareNewCard } from './copilot-card-guard';

const GEMINI_TYPES: ReadonlySet<MessengerAiActionType> = new Set<MessengerAiActionType>([
  'order_edit_items',
  'order_hold_or_reschedule',
  'order_cancel',
  'damage_or_complaint',
  'payment_promise',
  'delivery_or_order_note',
]);

export interface NewCardInput {
  psid: string;
  actionType: MessengerAiActionType;
  proposedPayload: CopilotActionPayload | null;
  summaryTaglish: string;
  /** The customer's messages the card was made from. */
  chatExcerpt: string;
  /** Recent lines of the chat, both sides, oldest first ("[SALES] ...", "[CUSTOMER] ..."). */
  recentThread?: string;
  openOrders: CopilotOpenOrderOption[];
}

export interface CheckerResult {
  verdict: CopilotGuardVerdict;
  problems: string[];
}

function compactPayload(p: CopilotActionPayload | null, orders: CopilotOpenOrderOption[]): string {
  if (!p) return '{}';
  const orderId = 'orderId' in p ? p.orderId : null;
  const order = orderId ? orders.find((o) => o.id === orderId) : null;
  const linked = order
    ? `Linked order ${order.shortId}: ${order.status}, ${order.paymentMethod}, owes ₱${order.balanceDue}, items: ${order.itemsSummary}`
    : 'No linked order.';
  return `${linked}\nCard details: ${JSON.stringify(p).slice(0, 1500)}`;
}

function checkerPrompt(input: NewCardInput): string {
  return `You double-check cards an AI made from a Filipino store's Messenger chat (Taglish).
The card is a suggested CRM action for a sales agent. Say whether it matches what the CUSTOMER said.

Card type: ${input.actionType}
Card summary: ${input.summaryTaglish}
${compactPayload(input.proposedPayload, input.openOrders)}

Recent chat (oldest first):
${(input.recentThread || '').slice(-2500)}

Customer messages the card was made from:
${input.chatExcerpt.slice(0, 1500)}

Answer "not_an_action" when the customer only asked a question (price, stock, size, "hm po"),
said they will decide or buy later, backed out, or the chat shows sales already did it.
Answer "check" when the card is a real request but something is off: a size, color, variant or
quantity different from the chat, an item the customer asked for that is missing, lay-away vs COD vs
installment vs full payment wrong, the wrong order, or a date/reason different from the chat.
Answer "ok" when it matches. Do not nitpick wording. If unsure, answer "ok".

Return JSON only: {"verdict":"ok"|"check"|"not_an_action","problems":["short English sentence", ...]}
At most 3 problems, each under 90 characters, naming what the chat says vs what the card has.`;
}

async function askGemini(prompt: string): Promise<CheckerResult | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || process.env.COPILOT_CARD_CHECKER === 'off') return null;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            maxOutputTokens: 400,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      });
      if (res.status === 402) return null; // out of credit: save the card without a label
      if (!res.ok) {
        if ((res.status === 429 || res.status >= 500) && attempt === 0) continue;
        return null;
      }
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!raw) return null;
      return parseCheckerJson(raw);
    } catch {
      if (attempt === 0) continue;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export function parseCheckerJson(raw: string): CheckerResult | null {
  try {
    const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')) as { verdict?: unknown; problems?: unknown };
    const verdict = String(parsed.verdict || '');
    if (verdict !== 'ok' && verdict !== 'check' && verdict !== 'not_an_action') return null;
    const problems = Array.isArray(parsed.problems)
      ? parsed.problems.map((x) => String(x).trim().slice(0, 140)).filter(Boolean).slice(0, 3)
      : [];
    return { verdict, problems: verdict === 'ok' ? [] : problems };
  } catch {
    return null;
  }
}

/** The checker's verdict for a new card, or null when it couldn't run. Never throws. */
export async function checkNewCard(input: NewCardInput): Promise<CheckerResult | null> {
  try {
    const p = input.proposedPayload;
    const orderId = p && 'orderId' in p ? p.orderId : null;
    const linked = orderId ? input.openOrders.find((o) => o.id === orderId) ?? null : null;
    const quick = quickMismatchProblems(input.chatExcerpt, p, linked);
    if (quick.length > 0) return { verdict: 'check', problems: quick };
    if (!GEMINI_TYPES.has(input.actionType)) return { verdict: 'ok', problems: [] };
    return await askGemini(checkerPrompt(input));
  } catch (e) {
    console.warn('Card checker skipped:', e);
    return null;
  }
}

export interface GuardColumns {
  status?: 'auto_superseded';
  staff_note?: string;
  reviewed_by_name?: string;
  reviewed_at?: string;
  guard_verdict: CopilotGuardVerdict | null;
  guard_notes: string[];
}

/** Recent chat lines for the checker prompt: "[CUSTOMER] ...", "[PAGE] ...". */
export function formatThreadForChecker(thread: Array<{ senderType: string; text: string }>): string {
  return thread
    .slice(-14)
    .map((m) => `[${m.senderType === 'customer' ? 'CUSTOMER' : 'PAGE'}] ${String(m.text || '').slice(0, 300)}`)
    .join('\n');
}

/**
 * Everything the Card Guard adds to a new card's insert row: closes older duplicate cards of the
 * chat, marks a too-late card closed, and saves the checker's label. Spread it into the insert.
 * `status` is only returned when the card should be saved already closed.
 */
export async function guardColumnsForNewCard(
  supabase: SupabaseClient,
  input: NewCardInput
): Promise<GuardColumns> {
  const closed = (note: string) => ({
    status: 'auto_superseded' as const,
    staff_note: note.slice(0, 500),
    reviewed_by_name: 'Card Guard',
    reviewed_at: new Date().toISOString(),
  });
  const layer1 = await prepareNewCard(supabase, input);
  if (layer1.status === 'auto_superseded') {
    return { ...closed(layer1.staffNote || 'Card Guard: no longer needed'), guard_verdict: null, guard_notes: [] };
  }
  const checked = await checkNewCard(input);
  if (!checked) return { guard_verdict: null, guard_notes: [] };
  if (checked.verdict === 'not_an_action') {
    const ruleType = ruleTypeForAction({
      actionType: input.actionType,
      proposedPayload: input.proposedPayload,
      orderId: null,
    });
    const { data: rule } = await supabase
      .from('messenger_ai_action_rules')
      .select('guard_auto_close')
      .eq('action_type', ruleType)
      .maybeSingle();
    if (rule?.guard_auto_close) {
      return {
        ...closed(`Card Guard: checker says no action needed${checked.problems[0] ? ` (${checked.problems[0]})` : ''}`),
        guard_verdict: checked.verdict,
        guard_notes: checked.problems,
      };
    }
  }
  return { guard_verdict: checked.verdict, guard_notes: checked.problems };
}
