import { logGeminiCacheHit, type GeminiUsageMetadata, type SplitPrompt } from '@/lib/ai/gemini-prompt-utils';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatFollowupReason, ChatFollowupStage } from '@/types/chat-followups.types';
import type { ChatbotSettings } from '@/types';
import type { TailoredFollowupProduct } from './chat-followup-recommender';
import { retrieveChatbotContext, type RetrievedChatbotContext } from './chatbot-retrieval-service';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';
import { sanitizeCustomerFacingText } from './chatbot-text-guards';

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
    .replace(/,?\s*\bma'?am\s*\/\s*sir\b/gi, '')
    .replace(/\s+([!.,?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return sanitizeCustomerFacingText(withoutUrls);
}

function safeFirstName(customerName: string | null | undefined): string {
  const first = String(customerName || '')
    .trim()
    .split(/\s+/)[0]
    ?.replace(/[^\p{L}\p{N}'-]/gu, '');
  return first || '';
}

function formatPeso(amount: number): string {
  return `₱${Math.round(amount).toLocaleString('en-PH')}`;
}

/**
 * Deterministic $0 Wais na Nanay Taglish follow-up template used when auto-send is OFF
 * (or as a zero-cost fallback). Never guesses Ma'am/Sir, never includes URLs or urgency.
 */
export function buildTemplateFollowupDraft(input: {
  stage: ChatFollowupStage;
  reason: ChatFollowupReason;
  customerName?: string | null;
  primaryProduct?: { name: string; effectivePrice: number; installmentPrice?: number | null } | null;
  recommendedProduct?: TailoredFollowupProduct | null;
  willAttachPhoto?: boolean;
}): string {
  const firstName = safeFirstName(input.customerName);
  const hi = firstName ? `Hi ${firstName} po!` : 'Hi po!';
  const p = input.primaryProduct ?? null;
  const itemText = p ? `${p.name} (${formatPeso(p.effectivePrice)})` : 'pinag-usapan nating item';

  if (input.stage === 2) {
    const rec = input.recommendedProduct ?? null;
    if (rec) {
      const photoNote = input.willAttachPhoto ? ' (nasa taas po yung photo)' : '';
      const angleLine =
        rec.angle === 'budget_alternative'
          ? `Baka mas sakto sa budget itong ${rec.name} (${formatPeso(rec.price)})${photoNote} — pwede rin sa 20% Lay-away.`
          : rec.angle === 'complementary_pairing'
            ? `Sakto pong isabay itong ${rec.name} (${formatPeso(rec.price)})${photoNote} para isang shipping fee na lang.`
            : `Baka magustuhan nyo rin po itong ${rec.name} (${formatPeso(rec.price)})${photoNote}.`;
      return sanitizeFollowupDraft(
        `${hi} Kumusta po? ${angleLine}\nGusto nyo po bang i-check o i-add ito sa order nyo?`
      );
    }
    return sanitizeFollowupDraft(
      `${hi} Checking in lang po kung may gusto pa kayong itanong tungkol sa ${itemText}.\nMas prefer nyo po ba ang COD o 20% Lay-away?`
    );
  }

  if (input.stage === 3) {
    return sanitizeFollowupDraft(
      `${hi} Checking in lang po ulit — pwede po namin i-reserve sa 20% Lay-away (walang interest, ship pag fully paid) o COD kung ready na kayo.\nSabihan nyo lang po kami anytime kung gusto nyo pong ituloy!`
    );
  }

  // Stage 1 templates by reason
  switch (input.reason) {
    case 'ready':
      return sanitizeFollowupDraft(
        `${hi} Ready na po ba tayo i-process yung ${itemText}?\nPa-send na lang po ng full name, contact number, complete address, at kung COD, 20% Lay-away, o Installment po ang gusto nyo.`
      );
    case 'budget': {
      const instNote = p?.installmentPrice
        ? ` o Installment (${formatPeso(p.installmentPrice)}, kalahati COD down at 3 months ang balance)`
        : '';
      return sanitizeFollowupDraft(
        `${hi} Para mas magaan sa budget yung ${itemText}, pwede po ang 20% Lay-away (walang interest, hulugan anytime, ship pag fully paid)${instNote}.\nAlin po sa mga option ang mas convenient sa inyo?`
      );
    }
    case 'thinking':
      return sanitizeFollowupDraft(
        `${hi} Quick summary lang po para madali nyo mapakita sa bahay: ${itemText} — pwede COD o 20% Lay-away.\nMay iba pa po ba kayong gustong itanong tungkol sa size o gamit nito?`
      );
    case 'deciding':
      return sanitizeFollowupDraft(
        `${hi} Nandito lang po kami kung pinagpipilian nyo pa yung ${itemText}.\nAnong size, color, o gamit sa bahay/negosyo po ang mas gusto nyo para matulungan namin kayo pumili?`
      );
    case 'asked':
    default:
      return sanitizeFollowupDraft(
        `${hi} Checking in lang po tungkol sa ${itemText} na tinanong nyo kanina.\nMas gusto nyo po ba ito via COD o 20% Lay-away?`
      );
  }
}

export function buildFollowupPromptParts(input: {
  settings: ChatbotSettings;
  stage: ChatFollowupStage;
  reason: ChatFollowupReason;
  products: string;
  recBlock: string;
  repeatInstallmentLine: string;
  transcript: string;
  customerText: string;
}): SplitPrompt {
  const { settings } = input;
  const systemInstruction = `You are "${settings.personaName}"'s Buying Assistant on Facebook Messenger. Write the follow-up message our sales agent will send to a customer who stopped replying.

=== VOICE ===
${settings.personaVoicePrompt}

=== STORE POLICIES ===
${settings.storePolicyPrompt}

=== RULES ===
- ONLY mention a product or price from CATALOG if it clearly matches what the customer asked about in CHAT SO FAR. If they have not named a specific item yet (or asked about something not in CATALOG), do NOT guess or force an unrelated catalog item — send a warm general check-in asking which item they would like to check.
- Prices only from CATALOG or TAILORED PICK below (today's prices). Never a discount, never a lower price, never a promise of delivery dates.
- NEVER invent unverified specs not in CATALOG or STORE POLICIES (never claim "dishwasher safe", "oven safe", ply count, or warranty unless explicitly stated).
- NEVER include any website URL, link, or "click here" (links are disabled).
- Ways to pay (don't mix them up): LAY-AWAY = cash price, 20% down to reserve, pay any amount anytime, no interest, shipped when fully paid, non-refundable. INSTALLMENT = 1st installment uses the product's Installment price (after a fully paid 1st installment, 2nd+ installment uses Cash price / 0% interest); HALF (50%) of that price as down payment by COD when the item arrives, the rest over 2 months for ~₱1,000 items or 3 months for >₱1,000 items via GCash; needs complete details, 2 character references (spouse or same-household adult) and a valid govt ID.
- NO urgency or time pressure of any kind: owner rule. Never say or hint the item may run out ("maubusan", "para hindi maubusan", "habang may stock", "ilan na lang", "limited") and no deadlines ("ngayon lang", "hanggang bukas", "price going up").
- Don't repeat the whole earlier conversation. Don't re-ask what the customer already said.
- Use the customer's first name with "po"; NEVER write "Ma'am/Sir" or guess "Ma'am"/"Sir". No internal words (AI, bot, system).
- Plain text for Messenger: no markdown, no asterisks. End with ONE easy next-step question.

Return JSON: {"draft":"the Taglish message"}`;

  const userPrompt = `=== FOLLOW-UP STAGE & ANGLE ===
- ${STAGE_HINT[input.stage]}
- ${REASON_HINT[input.reason]}${input.repeatInstallmentLine}

=== CATALOG (today's prices) ===
${input.products}
${input.recBlock}
=== CHAT SO FAR (oldest -> newest) ===
${input.transcript || '(none)'}

=== WHAT THE CUSTOMER LAST SAID ===
${input.customerText}`;

  return { systemInstruction, userPrompt };
}

/** Strips optional markdown code fences and parses `{"draft": "..."}` JSON safely. */
export function parseFollowupDraftJson(raw: string): string | null {
  const cleaned = raw.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned) as { draft?: unknown };
    if (!parsed || typeof parsed !== 'object') return null;
    return sanitizeFollowupDraft(String(parsed.draft || ''));
  } catch {
    return null;
  }
}

async function geminiText(prompt: SplitPrompt): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not configured.');
  const model = process.env.GEMINI_LITE_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompt.systemInstruction }] },
          contents: [{ parts: [{ text: prompt.userPrompt }] }],
          generationConfig: { temperature: 0.4, responseMimeType: 'application/json', maxOutputTokens: 600, thinkingConfig: { thinkingBudget: 0 } },
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          usageMetadata?: GeminiUsageMetadata;
        };
        logGeminiCacheHit('FollowupDraft', json?.usageMetadata);
        const draft = parseFollowupDraftJson(json.candidates?.[0]?.content?.parts?.[0]?.text || '');
        if (draft !== null) return draft;
        if (attempt >= 2) throw new Error('Gemini invalid JSON');
      } else if (attempt >= 2 || ![429, 500, 502, 503, 504].includes(res.status)) {
        throw new Error(`Gemini ${res.status}`);
      }
    } catch (err) {
      if (attempt >= 2 || (err instanceof Error && /^Gemini \d+$/.test(err.message))) throw err;
    } finally {
      clearTimeout(timer);
    }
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
    customerName?: string | null;
    contextText?: string;
    contextLatestAt?: string | null;
    recommendedProduct?: TailoredFollowupProduct | null;
    preloadedContext?: RetrievedChatbotContext;
    preloadedSettings?: ChatbotSettings;
    willAttachPhoto?: boolean;
    useAi?: boolean;
  }
): Promise<string> {
  const [{ settings }, context] = await Promise.all([
    input.preloadedSettings
      ? Promise.resolve({ settings: input.preloadedSettings })
      : loadChatbotSettingsAndRules(supabase),
    input.preloadedContext
      ? Promise.resolve(input.preloadedContext)
      : retrieveChatbotContext(supabase, {
          psid: input.psid,
          searchText: input.customerText,
          contextText: input.contextText ?? input.transcript.slice(-500),
          contextLatestAt: input.contextLatestAt,
          skipKnowledgeSearch: true,
        }),
  ]);
  const cust = context.customer;
  if (cust?.hasOverdueLayaway) {
    throw new Error('overdue lay-away: payment follow-up, not a sales follow-up');
  }
  const rec = input.stage === 2 ? input.recommendedProduct : null;
  const attachPhoto = Boolean(rec?.imageUrl && (input.willAttachPhoto ?? settings.followupIncludeProductPhoto));
  if (input.useAi === false) {
    return buildTemplateFollowupDraft({
      stage: input.stage,
      reason: input.reason,
      customerName: cust?.fullName || input.customerName,
      primaryProduct: context.matchedProducts[0] ?? null,
      recommendedProduct: rec,
      willAttachPhoto: attachPhoto,
    });
  }
  const products = context.matchedProducts
    .slice(0, 6)
    .map((p) => `- ${p.name} | ₱${p.effectivePrice}${p.installmentPrice ? ` | Installment ₱${p.installmentPrice}` : ''}${p.supplierFlagStatus ? ` | ${p.supplierFlagStatus}` : ''}`)
    .join('\n') || 'None found.';

  const recBlock = rec
    ? `\n=== TAILORED PICK FOR TOUCH 2 (in-stock; ${attachPhoto ? 'photo will be sent right ABOVE this message — never say "nasa baba"; if referencing it, say "nasa taas po yung photo" or "ito po yung photo"' : 'text only — do NOT say a photo is attached'}) ===\n- Product: ${rec.name}\n- Price: ₱${rec.price}${rec.installmentPrice ? ` | Installment ₱${rec.installmentPrice}` : ''}\n- Angle: ${rec.pitchHint}\n`
    : '';

  const repeatInstallmentLine = cust?.hasCompletedInstallment
    ? '\n- REPEAT INSTALLMENT STATUS: Qualified for Cash Price (0% interest) because they have a fully paid 1st installment.'
    : '';

  const prompt = buildFollowupPromptParts({
    settings,
    stage: input.stage,
    reason: input.reason,
    products,
    recBlock,
    repeatInstallmentLine,
    transcript: input.transcript,
    customerText: input.customerText,
  });

  const draft = await geminiText(prompt);
  if (!draft) throw new Error('empty draft');
  const dishwasherClaimed = /\bdishwasher[- ]?safe\b/i.test(draft);
  const dishwasherAllowed = /\bdishwasher\b/i.test(`${products}\n${settings.storePolicyPrompt}`);
  if (dishwasherClaimed && !dishwasherAllowed) {
    return buildTemplateFollowupDraft({
      stage: input.stage,
      reason: input.reason,
      customerName: cust?.fullName || input.customerName,
      primaryProduct: context.matchedProducts[0] ?? null,
      recommendedProduct: rec,
      willAttachPhoto: attachPhoto,
    });
  }
  return draft;
}
