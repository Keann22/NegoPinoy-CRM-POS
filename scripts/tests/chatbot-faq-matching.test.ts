/**
 * Chatbot FAQ keyword/intent matching tests (zero DB, zero network, zero LLM calls).
 * Run: npx tsx scripts/tests/chatbot-faq-matching.test.ts
 */
import assert from 'node:assert/strict';
import { CORE_STORE_FAQS, scoreFaqKeywordMatch } from '@/lib/services/chatbot/chatbot-core-faqs';

function rankFaqs(query: string) {
  return CORE_STORE_FAQS.map((faq) => ({
    faq,
    score: scoreFaqKeywordMatch(query, faq),
  }))
    .filter((r) => r.score >= 0.58)
    .sort((a, b) => b.score - a.score);
}

const cases: Array<{ query: string; expectedSubstring: string; label: string }> = [
  {
    label: 'Direct location question',
    query: 'Where are you located?',
    expectedSubstring: 'Columbian International Tower',
  },
  {
    label: 'Multi-line ad burst with location first',
    query: 'Where are you located?\nCan you check the price of a product?\nmag kano ang pinakamalaking kawale maam',
    expectedSubstring: 'Columbian International Tower',
  },
  {
    label: 'Multi-line ad burst with location second',
    query: 'Can you check the price of a product?\nWhere are you located?',
    expectedSubstring: 'Columbian International Tower',
  },
  {
    label: 'Walk-in inquiry',
    query: 'Pwede walk-in?',
    expectedSubstring: 'walk-in pick-up',
  },
  {
    label: 'Lalamove COD inquiry',
    query: 'Pwede ba Lalamove COD?',
    expectedSubstring: 'walang COD sa Lalamove/Grab',
  },
  {
    label: 'Bank transfer / Maya inquiry',
    query: 'May BDO / BPI / Maya po ba?',
    expectedSubstring: '012900000463',
  },
  {
    label: 'Free shipping inquiry',
    query: 'Free shipping po ba?',
    expectedSubstring: 'wala po kaming free shipping',
  },
  {
    label: 'Shopee / Lazada inquiry',
    query: 'May Shopee / Lazada ba kayo?',
    expectedSubstring: 'Wala po kaming Shopee, Lazada',
  },
  {
    label: 'OFW / abroad inquiry',
    query: 'OFW po ako pwede abroad?',
    expectedSubstring: 'wala pa pong international shipping',
  },
  {
    label: 'Reseller / wholesale / discount inquiry',
    query: 'May reseller / wholesale / discount?',
    expectedSubstring: 'Fixed price na po',
  },
  {
    label: 'Legit / scam check',
    query: 'Legit po ba kayo?',
    expectedSubstring: 'legit po ang Negosyanteng Pinoy PH',
  },
  {
    label: 'Difference between lay-away and installment',
    query: 'Ano pagkakaiba ng layaway at installment?',
    expectedSubstring: '20% down payment lang ng cash price',
  },
  {
    label: 'Order tracking inquiry',
    query: 'Paano mag-track ng order?',
    expectedSubstring: 'https://spx.ph/track',
  },
  {
    label: 'Induction / cookware compatibility',
    query: 'Induction compatible po ba?',
    expectedSubstring: 'gas, electric, at induction stove',
  },
  {
    label: 'Couriers / Visayas / Mindanao',
    query: 'Pwede po ba J&T o LBC sa Mindanao?',
    expectedSubstring: 'Luzon, Visayas, at Mindanao',
  },
  {
    label: 'How to order',
    query: 'Paano mag-order at mag-reserve?',
    expectedSubstring: 'Madali lang po mag-order',
  },
  {
    label: 'Cancel / return / combine',
    query: 'Pwede po ba mag-cancel o magpasabay ng order?',
    expectedSubstring: 'hindi pa po na-pack o na-ship',
  },
];

for (const c of cases) {
  const ranked = rankFaqs(c.query);
  assert.ok(ranked.length > 0, `[${c.label}] Expected >= 1 matched FAQ for "${c.query}"`);
  assert.ok(
    ranked[0].faq.answer.includes(c.expectedSubstring),
    `[${c.label}] Top FAQ for "${c.query}" was "${ranked[0].faq.question}" (score ${ranked[0].score}), expected answer containing "${c.expectedSubstring}"`
  );
}

assert.equal(rankFaqs('Salamat po!').length, 0, 'Pure thank-you should not match a store policy FAQ');

console.log(`chatbot-faq-matching.test.ts passed (${cases.length + 1} assertions).`);
