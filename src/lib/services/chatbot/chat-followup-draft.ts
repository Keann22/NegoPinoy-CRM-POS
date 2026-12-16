import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatFollowupReason, ChatFollowupStage } from '@/types/chat-followups.types';
import type { TailoredFollowupProduct } from './chat-followup-recommender';
import { toMessengerText } from './chatbot-reply-engine';
import { retrieveChatbotContext, type RetrievedChatbotContext } from './chatbot-retrieval-service';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';

/**
 * Writes the Option A follow-up message in Wais na Nanay voice (never urgency, never
 * a discount, never a URL/product link until reviewed by owner).
 * - Stage 1: warm check-in on the exact item they asked about.
 * - Stage 2: tailored in-stock product recommendation (with catalog photo sent separately).
 * - Stage 3: ultra-short zero-pressure closing door-opener (high-intent only).
 */

const REASON_HINT: Record<ChatFollowupReason, string> = {
  ready: 'They were ready to order but went quiet: kindly ask only for the missing details (name, number, full address, COD / lay-away / installment) and repeat the item and price.',
  budget: 'Budget was the worry: show the easy way to pay. Lay-away: 20% of the cash price reserves it, pay any amount anytime, no interest. Or installment (half down by COD, rest over 3 months), or a cheaper option that still fits.',
  thinking: 'They wanted to think about it or ask someone at home: a 2-3 line summary they can show at home (item, price, ways to pay) and one easy next step.',
  deciding: 'They were choosing between options: give ONE clear pick with the reason tied to what they said ("Kung ako po sa inyo, ... kasi ...").',
  asked: 'They asked about price/size/terms and stopped replying: a warm check-in, the one detail that helps them decide, and one easy next step (a choice question).',
};

const STAGE_HINT: Record<ChatFollowupStage, string> = {
  1: 'Touch 1 (gentle check-in 2-3 hours after they went quiet). 2-3 short lines focused on the item they asked about.',
  2: 'Touch 2 (tailored recommendation ~10-20 hours later). 2-3 short lines. If a TAILORED PICK is provided below, suggest that exact item warmly ("Baka mas sakto po ito..." or "Sakto pong isabay...") with its exact price. Never include any URL or link.',
  3: 'Touch 3 (final ultra-short zero-pressure check-in for high-intent lead before 24h closes). 1-2 short lines max: remind them warmly of 20% Lay-away or leave the door open. No product pitch, no pushiness, no URL.',
};

/** Strips any accidental URLs/links (product links disabled until reviewed) and normalizes for Messenger. */
export function sanitizeFollowupDraft(text: string): string {
  const withoutUrls = text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\bwww\.\S+/gi, '')
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|ph|net|org|co|io|me|ly)\/\S*/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return toMessengerText(withoutUrls);
}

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
      return sanitizeFollowupDraft(String(parsed.draft || ''));
    }
    if (attempt >= 2 || ![429, 500, 502, 503, 504].includes(res.status)) throw new Error(`Gemini ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

export async function writeFollowupDraft(
  supabase: SupabaseClient,
  input: {
    psid: string;
    stage: ChatFollowupStage;
    reason: ChatFollowupReason;
    transcript: string;
    customerText: string;
    recommendedProduct?: TailoredFollowupProduct | null;
    preloadedContext?: RetrievedChatbotContext;
    willAttachPhoto?: boolean;
  }
): Promise<string> {
  const [{ settings }, context] = await Promise.all([
    loadChatbotSettingsAndRules(supabase),
    input.preloadedContext
      ? Promise.resolve(input.preloadedContext)
      : retrieveChatbotContext(supabase, {
          psid: input.psid,
          searchText: input.customerText,
          contextText: input.transcript.slice(-500),
        }),
  ]);
  const cust = context.customer;
  if (cust?.hasOverdueLayaway) {
    throw new Error('overdue lay-away: payment follow-up, not a sales follow-up');
  }
  const products = context.matchedProducts
    .slice(0, 6)
    .map((p) => `- ${p.name} | ₱${p.effectivePrice}${p.installmentPrice ? ` | Installment ₱${p.installmentPrice}` : ''}${p.supplierFlagStatus ? ` | ${p.supplierFlagStatus}` : ''}`)
    .join('\n') || 'None found.';

  const rec = input.stage === 2 ? input.recommendedProduct : null;
  const attachPhoto = Boolean(rec?.imageUrl && (input.willAttachPhoto ?? settings.followupIncludeProductPhoto));
  const recBlock = rec
    ? `\n=== TAILORED PICK FOR TOUCH 2 (in-stock; ${attachPhoto ? 'photo will be attached separately' : 'text only — do NOT say a photo is attached'}) ===\n- Product: ${rec.name}\n- Price: ₱${rec.price}${rec.installmentPrice ? ` | Installment ₱${rec.installmentPrice}` : ''}\n- Angle: ${rec.pitchHint}\n`
    : '';

  const prompt = `You are "${settings.personaName}"'s Buying Assistant on Facebook Messenger. Write the follow-up message our sales agent will send to a customer who stopped replying.

=== VOICE ===
${settings.personaVoicePrompt}

=== STORE POLICIES ===
${settings.storePolicyPrompt}

=== RULES ===
- ${STAGE_HINT[input.stage]}
- ${REASON_HINT[input.reason]}
- Prices only from CATALOG or TAILORED PICK below (today's prices). Never a discount, never a lower price, never a promise of delivery dates.
- NEVER include any website URL, link, or "click here" (links are disabled).
- Ways to pay (don't mix them up): LAY-AWAY = cash price, 20% down to reserve, pay any amount anytime, no interest, shipped when fully paid, non-refundable. INSTALLMENT = the product's Installment price, HALF of it as down payment by COD when the item arrives, the rest monthly for 3 months; needs complete details, 2 character references and a valid ID.
- NO urgency or time pressure of any kind: owner rule. Never say or hint the item may run out ("maubusan", "para hindi maubusan", "habang may stock", "ilan na lang", "limited") and no deadlines ("ngayon lang", "hanggang bukas", "price going up").
- Don't repeat the whole earlier conversation. Don't re-ask what the customer already said.
- Use the customer's first name with "po"; never guess Ma'am/Sir. No internal words (AI, bot, system).
- Plain text for Messenger: no markdown, no asterisks. End with ONE easy next-step question.

=== CATALOG (today's prices) ===
${products}
${recBlock}
=== CHAT SO FAR (oldest -> newest) ===
${input.transcript || '(none)'}

=== WHAT THE CUSTOMER LAST SAID ===
${input.customerText}

Return JSON: {"draft":"the Taglish message"}`;

  const draft = await geminiText(prompt);
  if (!draft) throw new Error('empty draft');
  return draft;
}
