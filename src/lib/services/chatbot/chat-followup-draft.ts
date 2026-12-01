import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatFollowupReason, ChatFollowupStage } from '@/types/chat-followups.types';
import { toMessengerText } from './chatbot-reply-engine';
import { retrieveChatbotContext } from './chatbot-retrieval-service';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';

/**
 * Writes the follow-up message a sales agent sends when an interested customer went quiet
 * (owner, 2026-12-01): Wais na Nanay voice, help them decide (one clear pick or the easy way
 * to pay), never urgency, never a discount. Stage 1 = gentle check-in ~3 h after; stage 2 =
 * last friendly nudge before Facebook's 24-hour window closes.
 */

const REASON_HINT: Record<ChatFollowupReason, string> = {
  ready: 'They were ready to order but went quiet: kindly ask only for the missing details (name, number, full address, COD / lay-away / installment) and repeat the item and price.',
  budget: 'Budget was the worry: show the easy way to pay. Lay-away: 20% of the cash price reserves it, pay any amount anytime, no interest. Or installment (half down by COD, rest over 3 months), or a cheaper option that still fits.',
  thinking: 'They wanted to think about it or ask someone at home: a 2-3 line summary they can show at home (item, price, ways to pay) and one easy next step.',
  deciding: 'They were choosing between options: give ONE clear pick with the reason tied to what they said ("Kung ako po sa inyo, ... kasi ...").',
  asked: 'They asked about price/size/terms and stopped replying: a warm check-in, the one detail that helps them decide, and one easy next step (a choice question).',
};

const STAGE_HINT: Record<ChatFollowupStage, string> = {
  1: 'This is a gentle check-in a few hours after they went quiet. 2-3 short lines.',
  2: 'This is the last friendly message (sent the next day). 2-3 short lines, no pressure, and leave the door open warmly.',
};

async function geminiText(prompt: string): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not configured.');
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.4, responseMimeType: 'application/json', maxOutputTokens: 600, thinkingConfig: { thinkingBudget: 0 } },
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const parsed = JSON.parse(json.candidates?.[0]?.content?.parts?.[0]?.text || '{}') as { draft?: string };
      return toMessengerText(String(parsed.draft || ''));
    }
    if (attempt >= 2 || ![429, 500, 502, 503, 504].includes(res.status)) throw new Error(`Gemini ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

export async function writeFollowupDraft(
  supabase: SupabaseClient,
  input: { psid: string; stage: ChatFollowupStage; reason: ChatFollowupReason; transcript: string; customerText: string }
): Promise<string> {
  const [{ settings }, context] = await Promise.all([
    loadChatbotSettingsAndRules(supabase),
    retrieveChatbotContext(supabase, { psid: input.psid, searchText: input.customerText, contextText: input.transcript.slice(-500) }),
  ]);
  const cust = context.customer;
  if (cust?.hasOverdueLayaway) {
    throw new Error('overdue lay-away: payment follow-up, not a sales follow-up');
  }
  const products = context.matchedProducts
    .slice(0, 6)
    .map((p) => `- ${p.name} | ₱${p.effectivePrice}${p.installmentPrice ? ` | Installment ₱${p.installmentPrice}` : ''}${p.supplierFlagStatus ? ` | ${p.supplierFlagStatus}` : ''}`)
    .join('\n') || 'None found.';

  const prompt = `You are "${settings.personaName}"'s Buying Assistant on Facebook Messenger. Write the follow-up message our sales agent will send to a customer who stopped replying.

=== VOICE ===
${settings.personaVoicePrompt}

=== STORE POLICIES ===
${settings.storePolicyPrompt}

=== RULES ===
- ${STAGE_HINT[input.stage]}
- ${REASON_HINT[input.reason]}
- Prices only from CATALOG below (today's prices). Never a discount, never a lower price, never a promise of delivery dates.
- Ways to pay (don't mix them up): LAY-AWAY = cash price, 20% down to reserve, pay any amount anytime, no interest, shipped when fully paid, non-refundable. INSTALLMENT = the product's Installment price, HALF of it as down payment by COD when the item arrives, the rest monthly for 3 months; needs complete details, 2 character references and a valid ID.
- NO urgency or time pressure of any kind: owner rule. Never say or hint the item may run out ("maubusan", "para hindi maubusan", "habang may stock", "ilan na lang", "limited") and no deadlines ("ngayon lang", "hanggang bukas", "price going up"). Lay-away is offered to make paying easy, not to beat others to it.
- Don't repeat the whole earlier conversation. Don't re-ask what the customer already said.
- Use the customer's first name with "po"; never guess Ma'am/Sir. No internal words (AI, bot, system).
- Plain text for Messenger: no markdown, no asterisks. End with ONE easy next-step question.

=== CATALOG (today's prices) ===
${products}

=== CHAT SO FAR (oldest -> newest) ===
${input.transcript || '(none)'}

=== WHAT THE CUSTOMER LAST SAID ===
${input.customerText}

Return JSON: {"draft":"the Taglish message"}`;

  const draft = await geminiText(prompt);
  if (!draft) throw new Error('empty draft');
  return draft;
}
