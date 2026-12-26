/**
 * chatbot-answer-checker-prompt.ts — Store Facts & prompt builder for Layer 2 Answer Checker.
 */
import type { SplitPrompt } from '@/lib/ai/gemini-prompt-utils';
import type { MatchedFaqItem, MatchedProductContext, OutboundProductPhoto } from '@/types';
import { extractPesoAmounts } from './chatbot-answer-price-rules';
import { formatPolicyFactsForChecker, type AnswerRuleCustomerContext } from './chatbot-answer-rules';

export const MAX_CHECKER_MENTIONED_PRODUCTS = 20;
export const MAX_CHECKER_UNMENTIONED_PRODUCTS = 6;

const CHECKER_GENERIC_TOKENS = new Set([
  'with', 'para', 'cooker', 'stainless', 'steel', 'kaisa', 'villa', 'pcs', 'set', 'sets',
  'size', 'sizes', 'color', 'colors', 'black', 'white', 'gold', 'silver', 'pink', 'blue',
  'heavy', 'duty', 'kitchen', 'layer', 'layers', 'tier', 'tiers', 'piece', 'pieces',
  'glass', 'handle', 'cover', 'takip',
]);

const CHECKER_SHORT_PRODUCT_WORDS = new Set(['wok', 'pot', 'pan', 'lid', 'mug']);

function productAppearsInDraft(p: MatchedProductContext, draftLow: string, draftAmounts: number[]): boolean {
  if (!draftLow) return false;
  const roundedPrices = [p.effectivePrice, p.sellingPrice, p.installmentPrice, p.newPrice]
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0)
    .map((v) => Math.round(v));
  if (roundedPrices.some((rp) => draftAmounts.some((a) => Math.abs(a - rp) <= 1))) {
    return true;
  }
  const derivedDownPayments = [
    p.effectivePrice > 0 ? Math.round(p.effectivePrice * 0.2) : null,
    p.installmentPrice && p.installmentPrice > 0 ? Math.round(p.installmentPrice * 0.5) : null,
    p.effectivePrice > 0 ? Math.round(p.effectivePrice * 0.5) : null,
  ].filter((v): v is number => v != null && Number.isFinite(v) && v >= 50);
  if (derivedDownPayments.some((dp) => draftAmounts.some((a) => Math.abs(a - dp) <= 2))) {
    return true;
  }
  const tokens = `${p.name} ${p.variantName || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return tokens.some((w) => {
    if (w.length >= 4) {
      return !CHECKER_GENERIC_TOKENS.has(w) && draftLow.includes(w);
    }
    if ((/\d/.test(w) && w.length >= 2) || CHECKER_SHORT_PRODUCT_WORDS.has(w)) {
      return new RegExp(`\\b${w}\\b`).test(draftLow);
    }
    return false;
  });
}

export function compactProductsBlock(
  products: MatchedProductContext[],
  draftReply?: string,
  pinnedProductIds?: Iterable<string>
): string {
  if (!products.length) return '(no matched catalog products)';
  const pinnedSet = pinnedProductIds ? new Set(pinnedProductIds) : null;
  const formatLine = (p: MatchedProductContext, includeSnippet: boolean) => {
    const priceParts = [`₱${Math.round(p.effectivePrice)}`];
    if (p.sellingPrice && Math.round(p.sellingPrice) !== Math.round(p.effectivePrice)) {
      priceParts.push(`reg ₱${Math.round(p.sellingPrice)}`);
    }
    if (p.installmentPrice && p.installmentPrice > 0) {
      priceParts.push(`inst ₱${Math.round(p.installmentPrice)}`);
    }
    const stockTag =
      p.availabilityStatus === 'unavailable_discontinued' ||
      (p.supplierFlagStatus === 'stop_selling' && p.shelfStock <= 0)
        ? 'STOP_SELLING (0 shelf)'
        : p.availabilityStatus === 'waiting_restock' ||
            (p.supplierFlagStatus === 'waiting_restock' && p.shelfStock <= 0)
          ? 'WAITING_RESTOCK (0 shelf)'
          : p.shelfStock > 0
            ? `shelf ${p.shelfStock}${p.supplierFlagStatus ? ` (${p.supplierFlagStatus}, remaining shelf OK to sell)` : ''}`
            : 'available_preorder (0 shelf — allowed to say available with configured processing lead time)';
    const snippet = includeSnippet && p.descriptionSnippet ? ` | ${p.descriptionSnippet.slice(0, 220)}` : '';
    return `- ${p.name}${p.variantName ? ` [${p.variantName}]` : ''} | ${priceParts.join(', ')} | ${stockTag}${snippet}`;
  };

  if (!draftReply) {
    if (pinnedSet && pinnedSet.size > 0) {
      const pinned: MatchedProductContext[] = [];
      const rest: MatchedProductContext[] = [];
      for (const p of products) {
        if (pinnedSet.has(p.productId)) pinned.push(p);
        else rest.push(p);
      }
      return [...pinned, ...rest].slice(0, 12).map((p) => formatLine(p, true)).join('\n');
    }
    return products.slice(0, 12).map((p) => formatLine(p, true)).join('\n');
  }

  const draftLow = draftReply.toLowerCase();
  const draftAmounts = extractPesoAmounts(draftReply);
  const mentioned: MatchedProductContext[] = [];
  const unmentioned: MatchedProductContext[] = [];
  for (const p of products) {
    if (pinnedSet?.has(p.productId) || productAppearsInDraft(p, draftLow, draftAmounts)) {
      mentioned.push(p);
    } else {
      unmentioned.push(p);
    }
  }

  return [
    ...mentioned.slice(0, MAX_CHECKER_MENTIONED_PRODUCTS).map((p) => formatLine(p, true)),
    ...unmentioned.slice(0, MAX_CHECKER_UNMENTIONED_PRODUCTS).map((p) => formatLine(p, false)),
  ].join('\n');
}

function compactFaqsBlock(faqs: MatchedFaqItem[]): string {
  if (!faqs.length) return '(no matched FAQs)';
  return faqs
    .slice(0, 4)
    .map((f) => `- Q: ${f.question.slice(0, 90)} -> A: ${f.answer.slice(0, 220)}`)
    .join('\n');
}

export interface CheckerPromptParams {
  latestCustomerText: string;
  recentThreadLines: string;
  draftReply: string;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  customer?: AnswerRuleCustomerContext | null;
  pendingShopOrderSummary?: string | null;
  adReferralText?: string | null;
  buyerNeedsSummary?: string | null;
  preorderLeadTimeNote?: string | null;
  outboundPhotos?: OutboundProductPhoto[];
  staffScheduleFact?: string | null;
}

export function buildCheckerPromptParts(params: CheckerPromptParams): SplitPrompt {
  const orderSummary = params.customer?.orders?.length
    ? params.customer.orders
        .slice(0, 8)
        .map((o) => {
          const idTag = o.shortId ? `${o.shortId} ` : '';
          const methodTag = o.paymentMethod ? `, ${o.paymentMethod}` : '';
          const dueTag = o.nextDueDate ? `, due ${o.nextDueDate}` : '';
          const moTag = o.monthlyPayment ? `, mo ₱${Math.round(o.monthlyPayment)}` : '';
          const itemsTag = o.itemsSummary ? `, items: ${o.itemsSummary.slice(0, 80)}` : '';
          const trkTag = o.trackingNumber ? `, tracking: ${o.trackingNumber}` : '';
          return `${idTag}[${o.status}] (total ₱${Math.round(o.totalAmount)}, paid ₱${Math.round(o.amountPaid)}, bal ₱${Math.round(o.balanceDue)}${methodTag}${dueTag}${moTag}${itemsTag}${trkTag})`;
        })
        .join('; ')
    : 'none';

  const cust = params.customer;
  const custDetails = [
    cust?.fullName || '(name from Facebook/CRM profile)',
    `Overdue lay-away: ${cust?.hasOverdueLayaway ? 'YES (no product pitch allowed)' : 'no'}`,
    cust?.hasCompletedInstallment
      ? 'Repeat installment: QUALIFIED (cash price / 0% interest)'
      : 'Repeat installment: NOT yet qualified (no fully paid 1st installment)',
    cust?.deliveryAddress ? `Addr: ${cust.deliveryAddress.slice(0, 120)}` : null,
    cust?.mobileNumber ? `Phone: ${cust.mobileNumber}` : null,
    cust?.storeCredit && cust.storeCredit > 0 ? `Store credit: ₱${Math.round(cust.storeCredit)}` : null,
    cust?.unboughtInquiries?.length ? `Prior inquiries: ${cust.unboughtInquiries.slice(0, 4).join(', ')}` : null,
  ]
    .filter(Boolean)
    .join(' | ');
  const extraContextLines = [
    params.pendingShopOrderSummary ? `Pending Web Order: ${params.pendingShopOrderSummary}` : null,
    params.adReferralText ? `Recent Ad / Comment: ${params.adReferralText.slice(0, 260)}` : null,
    params.buyerNeedsSummary ? `Known Buyer Needs: ${params.buyerNeedsSummary.slice(0, 220)}` : null,
    params.outboundPhotos?.length
      ? `Outbound Product Photos Attached: ${params.outboundPhotos.map((p) => p.productName).join(', ')}`
      : null,
    params.staffScheduleFact ? `Staff & Office Schedule: ${params.staffScheduleFact}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const systemInstruction = `You check a Philippine home-goods Messenger sales chatbot draft BEFORE it is sent to a customer.
Verify facts against the Store Facts below and the chat. Keep it strict on facts, lenient on Taglish phrasing.

=== STORE POLICY ===
${formatPolicyFactsForChecker(params.preorderLeadTimeNote)}

Check:
1. Does every fact in the draft (price, size, color, specs, stock, delivery time, policy) match the Store Facts or chat?
2. Does the draft mention any customer details (address, phone number, order status) that are NOT in the chat or Store Facts?
3. Is it about the right product/variant the customer asked for?
4. Does it answer every question in the customer's new message(s)? (Honest hand-off when a spec/product isn't in Store Facts is OK.)
5. Does it promise anything the bot cannot (payment verified, order confirmed/shipped, refund, discount, exact delivery date)?

Verdict rules:
- Catalog prices in Store Facts ALWAYS override older prices mentioned earlier in the chat (e.g. Meta AI's old price).
- Do NOT flag "available" or the configured preorder processing lead time (e.g. 2-3 days processing) on available_preorder items — only flag STOP_SELLING or WAITING_RESTOCK items offered as available.
- Do NOT flag the customer's name/honorific — the bot sees their Facebook/CRM profile name.
- Do NOT flag references to known customer CRM details, prior inquiries, or ad context listed in Store Facts.
- Layer 1 already checked catalog prices and 20% lay-away / 50%+3-month installment math (±₱5 rounding); do NOT second-guess valid rounded lay-away/installment math.
- Flag "unsupported_fact" ("hold") if the draft wrongly claims repeat/2nd+ installments after a fully paid 1st installment still have interest, or wrongly promises 0% interest on a customer's 1st installment when they are NOT yet qualified.
- Never return "hold" solely because the draft hands off to the sales team ("ipapasa sa team" / "iche-check ng team"). Handing off to the team is NOT a contradiction. Use "ok" when the answer isn't in Store Facts, or "fix" at most.
- When "Outbound Product Photos Attached" lists matched catalog product(s), the system IS sending those product photos alongside the reply: do NOT flag "Ito po ang photo" as an unsupported promise; flag "wrong_product" ("hold") ONLY if the attached photo product(s) do not match what the customer asked for.
- When the customer asks an ambiguous size-only question (e.g. "magkano tong 38cm?") and same-day chat mentions a different product or no clear model, flag "wrong_product" ("hold") if the draft assumes one specific model from months ago without clarifying or listing alternatives.
- Shortening a catalog product name so it collides with a differently priced catalog item (e.g. calling "Gas Stove Rack with LPG Stand ₱1,700" just "Gas Stove Rack ₱1,700" when "GAS STOVE RACK" is ₱2,150) counts as "wrong_product" ("hold"), not "other".
- When Store Facts includes "Staff & Office Schedule", mentioning a listed closed/holiday date and its resume date is grounded (NOT an unauthorized delivery promise); claiming the office or pick-up is open on a listed closed date is "unsupported_fact" ("hold").
- "hold": wrong or invented price, spec, size, stock, policy, or policy requirement (e.g. wrong number of references/IDs); invented customer address/phone/order; wrong product/variant; unauthorized promise; or contradicts what the customer asked/decided. If you list an "unsupported_fact", "wrong_product", or "promise" problem, the verdict MUST be "hold".
- "fix": minor issue only (missed a small secondary question, slightly confusing wording, or re-asked known info) while all stated facts and sizes are grounded.
- "ok": all facts are grounded (or it honestly hands off without inventing facts). Do NOT nitpick Taglish warmth or /shop links.

Return JSON only: {"verdict":"ok"|"fix"|"hold","problems":[{"code":"unsupported_fact"|"wrong_product"|"missed_question"|"promise"|"contradicts_chat"|"other","detail":"short English sentence (<100 chars)"}]}`;

  const userPrompt = `=== CUSTOMER'S NEW MESSAGE(S) ===
${params.latestCustomerText.slice(0, 800)}

=== RECENT CHAT (oldest to newest) ===
${(params.recentThreadLines || '(none)').slice(-1800)}

=== BOT DRAFT TO CHECK ===
${params.draftReply.slice(0, 1200)}

=== STORE FACTS ===
Customer: ${custDetails}
Orders: ${orderSummary}${extraContextLines ? `\n${extraContextLines}` : ''}
Matched Catalog Products:
${compactProductsBlock(params.matchedProducts, params.draftReply, params.outboundPhotos?.map((p) => p.productId))}
Matched FAQs:
${compactFaqsBlock(params.matchedFaqs)}`;

  return { systemInstruction, userPrompt };
}

export function buildCheckerPrompt(params: CheckerPromptParams): string {
  const { systemInstruction, userPrompt } = buildCheckerPromptParts(params);
  return `${systemInstruction}\n\n${userPrompt}`;
}
