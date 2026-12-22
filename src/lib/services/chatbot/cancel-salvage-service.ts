import type { SupabaseClient } from '@supabase/supabase-js';
import { callColabChatJson, isColabLlmEnabled } from '@/lib/ai/colab-llm';
import { logGeminiCacheHit, type GeminiUsageMetadata } from '@/lib/ai/gemini-prompt-utils';
import { loadCustomerContext } from './chatbot-customer-context';
import { toMessengerText } from './chatbot-reply-engine';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';

function fallbackSalvageReply(firstName: string | null, reason: string): string {
  const name = firstName ? ` ${firstName}` : '';
  const r = reason.toLowerCase();
  if (/payday|sahod|budget|walang pera|gastos|next week|later/.test(r)) {
    return `Hi${name} po! Naiintindihan namin yan. Kung gusto nyo po, pwede namin i-hold muna ang order nyo hanggang sahod o gawing lay-away (20% down). Sabihan nyo lang po kami kung ano ang mas convenient sa inyo.`;
  }
  return `Hi${name} po! Naiintindihan namin po. Pwede po namin i-hold muna ng ilang araw ang order nyo o palitan ng ibang variant kung may gusto kayong baguhin. Sabihan nyo lang po kami kung paano namin kayo matutulungan!`;
}

const noHonorific = (s: string) => s.replace(/\b(?:Ma'?am|Mam|Madam|Sir)\s+(?=[A-Z])/g, '');

/**
 * Generates a warm Wais na Nanay save-the-sale reply using the Sales Chatbot's full persona,
 * past orders, store policy, and `toMessengerText` (no-urgency filter + plain Messenger text).
 */
export async function generateCancelSalvageReply(
  supabase: SupabaseClient,
  input: { psid: string; customerId: string | null; customerName: string | null; cancelReason: string; chatExcerpt: string }
): Promise<string> {
  const [persona, settingsRes] = await Promise.all([
    loadCustomerContext(supabase, input.psid, input.customerId).catch(() => null),
    loadChatbotSettingsAndRules(supabase).catch(() => null),
  ]);
  const firstName = (persona?.fullName || input.customerName || '').trim().split(/\s+/)[0] || null;
  const fallback = toMessengerText(fallbackSalvageReply(firstName, input.cancelReason));

  const personaBlock = persona
    ? [
        `Name: ${persona.fullName || 'Customer'}`,
        persona.sukiTier ? `SukiTier: ${persona.sukiTier}` : null,
        persona.personaLabel ? `Profile: ${persona.personaLabel}` : null,
        persona.personaSummary ? `Summary: ${noHonorific(persona.personaSummary)}` : null,
        persona.interests.length ? `Interests: ${persona.interests.join(', ')}` : null,
        persona.lifeClues.length ? `Life Clues: ${noHonorific(persona.lifeClues.join('; '))}` : null,
        persona.objectionsAndPainPoints.length ? `Concerns / Pain Points: ${noHonorific(persona.objectionsAndPainPoints.join('; '))}` : null,
        persona.unboughtInquiries.length ? `Previously Asked (Unbought): ${persona.unboughtInquiries.join(', ')}` : null,
        persona.salesTips.length ? `Sales Tips: ${noHonorific(persona.salesTips.join('; '))}` : null,
        persona.paydayPattern ? `Payday: ${persona.paydayPattern}` : null,
        `Store Credit: ₱${persona.storeCredit.toLocaleString()} | Overdue Layaway: ${persona.hasOverdueLayaway ? 'YES' : 'No'}`,
        persona.orders.length
          ? `Past & Open Orders:\n${persona.orders
              .slice(0, 5)
              .map((o) => `  * ${o.shortId} [${o.status}] ${o.orderDate} | ${o.paymentMethod} | Total ₱${o.totalAmount} | Bal ₱${o.balanceDue} | Items: ${o.itemsSummary}`)
              .join('\n')}`
          : 'Past & Open Orders: None',
      ]
        .filter(Boolean)
        .join('\n')
    : `Name: ${input.customerName || 'Customer'}`;

  const voice = settingsRes?.settings?.personaVoicePrompt || 'Warm, honest Wais na Nanay Taglish assistant.';
  const policy = settingsRes?.settings?.storePolicyPrompt || 'Lay-away is 20% down; no cancellation once confirmed.';
  const system =
    `${voice}\nStore policy: ${policy}\n` +
    'Task: Write ONE warm, respectful, no-pressure Taglish save-the-sale reply (2-3 sentences max) for a customer who asked to cancel. ' +
    'Offer holding until payday, switching to Lay-away (20% down), or swapping items. ' +
    'STRICT RULE: NO URGENCY OF ANY KIND (never say stocks are running out, limited slots, or "bago maubusan"). Never guess Ma\'am/Sir; use first name + "po". ' +
    'Return JSON: {"reply": "..."}.';
  const user = `${personaBlock}\nCancel reason: ${input.cancelReason}\nChat excerpt: "${input.chatExcerpt.slice(0, 400)}"`;

  try {
    let raw: string | undefined;
    if (isColabLlmEnabled()) {
      raw = await callColabChatJson({ promptText: `${system}\n\n${user}`, temperature: 0.35, maxTokens: 1024 });
    } else {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) return fallback;
      const model = process.env.GEMINI_LITE_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash-lite';
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12_000);
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: system }] },
              contents: [{ role: 'user', parts: [{ text: user }] }],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.35,
                maxOutputTokens: 1024,
                thinkingConfig: { thinkingBudget: 0 },
              },
            }),
          }
        );
        if (!resp.ok) return fallback;
        const json = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          usageMetadata?: GeminiUsageMetadata;
        };
        logGeminiCacheHit('CancelSalvage', json?.usageMetadata);
        raw = json.candidates?.[0]?.content?.parts?.[0]?.text;
      } finally {
        clearTimeout(timer);
      }
    }

    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { reply?: string };
    return parsed.reply?.trim() ? toMessengerText(parsed.reply) : fallback;
  } catch {
    return fallback;
  }
}
