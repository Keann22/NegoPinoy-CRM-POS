/**
 * chatbot-answer-rules.ts — Layer 1 pure rule checks for Wais na Nanay replies (zero DB, zero LLM).
 *
 * Policy constants below match CORE_STORE_FAQS in chatbot-knowledge-service.ts:
 * - Lay-away (~line 223): 20% down payment
 * - Warranty (~line 243): 7 days replacement
 * - Installment (~line 250): 50% (half) down payment, 3 months monthly via GCash
 * - Official GCash (~line 219): 0917 186 9554 / 0923 290 2128
 */
import type {
  AnswerProblem,
  MatchedFaqItem,
  MatchedProductContext,
  RecommendedPick,
} from '@/types';
import type { CustomerOrderContextItem } from './chatbot-customer-context';

export const CHATBOT_POLICY_CONSTANTS = {
  layawayDownPct: 20,
  installmentDownPct: 50,
  installmentMonths: 3,
  warrantyReplacementDays: 7,
  officialGcashNumbers: ['0917 186 9554', '0923 290 2128'] as const,
} as const;

export interface AnswerRuleCustomerContext {
  fullName?: string | null;
  hasOverdueLayaway?: boolean;
  orders?: Array<
    Pick<CustomerOrderContextItem, 'status' | 'totalAmount' | 'balanceDue' | 'amountPaid'> & {
      itemsSummary?: string;
      trackingNumber?: string | null;
    }
  >;
}

export interface AnswerRuleInput {
  draftReply: string;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  recommendedPicks?: RecommendedPick[];
  customer?: AnswerRuleCustomerContext | null;
  customerMessagesText: string;
  earlierTranscriptText?: string;
  customerQuestions?: string[];
}

interface AllowedAmount {
  value: number;
  tol: number;
}

export function formatPolicyFactsForChecker(): string {
  return [
    `Lay-away: ${CHATBOT_POLICY_CONSTANTS.layawayDownPct}% down payment to reserve, pay anytime, ships when fully paid (no cancellation / non-refundable).`,
    `Installment: ${CHATBOT_POLICY_CONSTANTS.installmentDownPct}% (half) of installment price as down payment (COD), remaining balance over ${CHATBOT_POLICY_CONSTANTS.installmentMonths} months via GCash; requires ID + 2 character references.`,
    `COD: nationwide via SPX Express (Metro Manila 2-3 days, Provincial 4-7 days); Strictly No Payment, No Unboxing.`,
    `Warranty: ${CHATBOT_POLICY_CONSTANTS.warrantyReplacementDays} days replacement warranty for defects with photo/video proof.`,
    `Bus Shipping: paid first before shipping (no COD on bus); actual terminal SF paid separately.`,
    `Official GCash numbers ONLY: ${CHATBOT_POLICY_CONSTANTS.officialGcashNumbers.join(' and ')}.`,
  ].join('\n');
}

function stripUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, ' ');
}

function parseNumericAmount(raw: string): number | null {
  const num = Number(raw.replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** Extracts peso amounts written as ₱1,640, Php 1,640, P1640, or 1,640 pesos. */
export function extractPesoAmounts(text: string): number[] {
  const clean = stripUrls(text || '');
  const found: number[] = [];
  const patterns: Array<{ re: RegExp; min: number }> = [
    { re: /₱\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?![a-zA-Z\d])/g, min: 1 },
    { re: /\b(?:php|ph\.?p\.?)\s*\.?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?![a-zA-Z\d])/gi, min: 1 },
    { re: /(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s*(?:pesos?|php)\b/gi, min: 1 },
    { re: /(?:^|[\s(,:;/-])P\.?\s*(\d{1,3}(?:,\d{3})+|\d{2,6})(?:\.\d{1,2})?(?![a-zA-Z\d])/gi, min: 20 },
  ];
  for (const { re, min } of patterns) {
    for (const m of clean.matchAll(re)) {
      const val = parseNumericAmount(m[1]);
      if (val !== null && val >= min) found.push(val);
    }
  }
  return found;
}

function extractBareNumbers(text: string, min = 20): number[] {
  const clean = stripUrls(text || '');
  const out: number[] = [];
  for (const m of clean.matchAll(/\b(\d{1,3}(?:,\d{3})+|\d{2,6})(?:\.\d{1,2})?\b/g)) {
    const val = parseNumericAmount(m[1]);
    if (val !== null && val >= min) out.push(val);
  }
  return out;
}

function addAllowed(list: AllowedAmount[], value: number | null | undefined, tol = 1): void {
  if (value != null && Number.isFinite(value) && value > 0) {
    list.push({ value, tol });
  }
}

function matchesAllowed(amount: number, allowed: AllowedAmount[]): boolean {
  return allowed.some((a) => Math.abs(amount - a.value) <= a.tol);
}

function buildAllowedAmounts(input: AnswerRuleInput): { allowed: AllowedAmount[]; catalogBases: number[] } {
  const allowed: AllowedAmount[] = [];
  const catalogBases = new Set<number>();

  for (const p of input.matchedProducts) {
    const cashBases = [p.effectivePrice, p.sellingPrice, p.newPrice].filter(
      (v): v is number => v != null && Number.isFinite(v) && v > 0
    );
    const allBases = [
      ...cashBases,
      ...(p.installmentPrice && p.installmentPrice > 0 ? [p.installmentPrice] : []),
    ];
    for (const base of allBases) {
      catalogBases.add(base);
      for (let q = 1; q <= 10; q++) addAllowed(allowed, base * q, 1);
    }
    for (const base of cashBases) {
      const dp20 = base * (CHATBOT_POLICY_CONSTANTS.layawayDownPct / 100);
      addAllowed(allowed, dp20, 5);
      addAllowed(allowed, base - dp20, 5);
      for (let q = 2; q <= 5; q++) addAllowed(allowed, base * q * 0.2, 5);
    }
    if (p.installmentPrice && p.installmentPrice > 0) {
      const down50 = p.installmentPrice * (CHATBOT_POLICY_CONSTANTS.installmentDownPct / 100);
      const monthly = (p.installmentPrice - down50) / CHATBOT_POLICY_CONSTANTS.installmentMonths;
      addAllowed(allowed, down50, 5);
      addAllowed(allowed, monthly, 5);
      for (let q = 2; q <= 5; q++) {
        addAllowed(allowed, down50 * q, 5);
        addAllowed(allowed, monthly * q, 5);
      }
    }
  }

  const baseList = Array.from(catalogBases);
  for (const pick of input.recommendedPicks || []) {
    if (pick.price > 0 && baseList.some((b) => Math.abs(b - pick.price) <= 1)) {
      addAllowed(allowed, pick.price, 1);
    }
  }

  for (const faq of input.matchedFaqs) {
    for (const amt of extractPesoAmounts(faq.answer)) addAllowed(allowed, amt, 1);
  }

  const custSources = [input.customerMessagesText];
  if (input.earlierTranscriptText) {
    const custLines = input.earlierTranscriptText
      .split('\n')
      .filter((l) => /^\[CUSTOMER\b/i.test(l))
      .join('\n');
    if (custLines) custSources.push(custLines);
  }
  for (const src of custSources) {
    for (const amt of extractPesoAmounts(src)) addAllowed(allowed, amt, 1);
    for (const amt of extractBareNumbers(src, 20)) addAllowed(allowed, amt, 1);
  }

  for (const ord of input.customer?.orders || []) {
    addAllowed(allowed, ord.totalAmount, 1);
    addAllowed(allowed, ord.balanceDue, 1);
    addAllowed(allowed, ord.amountPaid, 1);
  }

  return { allowed, catalogBases: baseList };
}

function checkPricesNotInCatalog(input: AnswerRuleInput): AnswerProblem[] {
  const draftAmounts = extractPesoAmounts(input.draftReply);
  if (draftAmounts.length === 0) return [];
  // Payment-receipt acknowledgements echo the customer's screenshot amount, not a catalog price.
  if (
    /\b(?:screenshot|receipt|resibo)\b/i.test(input.draftReply) &&
    /\b(?:iche-?check|ipapa-?check|ma-?verify|ipa-?verify)\b/i.test(input.draftReply)
  ) {
    return [];
  }

  const { allowed, catalogBases } = buildAllowedAmounts(input);
  // Allow pairwise sums of catalog prices that already appear in the draft (e.g. bundle/total).
  const seenCatalogInDraft = catalogBases.filter((b) => draftAmounts.some((a) => Math.abs(a - b) <= 1));
  for (let i = 0; i < seenCatalogInDraft.length; i++) {
    for (let j = i; j < seenCatalogInDraft.length; j++) {
      addAllowed(allowed, seenCatalogInDraft[i] + seenCatalogInDraft[j], 1);
    }
  }

  const bad = Array.from(new Set(draftAmounts.filter((amt) => !matchesAllowed(amt, allowed))));
  if (bad.length === 0) return [];
  const formatted = bad.slice(0, 3).map((n) => `₱${n.toLocaleString('en-PH')}`).join(', ');
  return [
    {
      code: 'price_not_in_catalog',
      detail: `Draft quotes ${formatted} not found in matched catalog/FAQs.`,
      severity: 'hold',
      layer: 'rules',
    },
  ];
}

function closestPlanKeyword(low: string, matchIdx: number): 'layaway' | 'installment' | null {
  const backStart = Math.max(0, matchIdx - 60);
  const back = low.slice(backStart, matchIdx);
  const backLay = Math.max(back.lastIndexOf('lay-away'), back.lastIndexOf('layaway'));
  const backInst = back.lastIndexOf('installment');
  if (backLay >= 0 || backInst >= 0) {
    return backLay > backInst ? 'layaway' : 'installment';
  }
  const fwd = low.slice(matchIdx, Math.min(low.length, matchIdx + 40));
  const fwdLay = fwd.search(/lay-?away|layaway/);
  const fwdInst = fwd.search(/\binstallment\b/);
  if (fwdLay >= 0 && (fwdInst < 0 || fwdLay < fwdInst)) return 'layaway';
  if (fwdInst >= 0 && (fwdLay < 0 || fwdInst < fwdLay)) return 'installment';
  return null;
}

function checkPolicyNumbers(input: AnswerRuleInput): AnswerProblem[] {
  const problems: AnswerProblem[] = [];
  const clauses = input.draftReply.split(/[.!?\n;]+/).map((c) => c.trim()).filter(Boolean);
  const officialDigits = new Set(CHATBOT_POLICY_CONSTANTS.officialGcashNumbers.map((n) => n.replace(/\D/g, '')));
  const customerDigits = new Set((input.customerMessagesText.match(/09\d{9}/g) || []).map((n) => n.replace(/\D/g, '')));

  for (const clause of clauses) {
    const low = clause.toLowerCase();

    // Down payment %: attribute each % match to the closest keyword (lay-away vs installment)
    for (const m of low.matchAll(/(\d{1,3})\s*%\s*(?:(?:ang|na)\s+)?(?:down|dp|pauna|deposit|reserve)/gi)) {
      const pct = Number(m[1]);
      const plan = closestPlanKeyword(low, m.index ?? 0);
      if (plan === 'layaway' && pct !== CHATBOT_POLICY_CONSTANTS.layawayDownPct) {
        problems.push({
          code: 'policy_number',
          detail: `Lay-away down payment must be ${CHATBOT_POLICY_CONSTANTS.layawayDownPct}%, draft says ${pct}%.`,
          severity: 'hold',
          layer: 'rules',
        });
      } else if (plan === 'installment' && pct !== CHATBOT_POLICY_CONSTANTS.installmentDownPct) {
        problems.push({
          code: 'policy_number',
          detail: `Installment down payment must be ${CHATBOT_POLICY_CONSTANTS.installmentDownPct}%, draft says ${pct}%.`,
          severity: 'hold',
          layer: 'rules',
        });
      }
    }

    // Installment months
    if (/\binstallment\b/.test(low)) {
      for (const moM of low.matchAll(/(\d{1,2})\s*(?:months?|mos\.?|buwan)\b/gi)) {
        const idx = moM.index ?? 0;
        const win = low.slice(Math.max(0, idx - 90), Math.min(low.length, idx + 45));
        if (/\binstallment\b/.test(win) && !/\b(?:warranty|garantiya)\b/.test(win)) {
          if (Number(moM[1]) !== CHATBOT_POLICY_CONSTANTS.installmentMonths) {
            problems.push({
              code: 'policy_number',
              detail: `Installment term must be ${CHATBOT_POLICY_CONSTANTS.installmentMonths} months, draft says ${moM[1]}.`,
              severity: 'hold',
              layer: 'rules',
            });
          }
        }
      }
    }

    // Warranty days
    if (/\b(?:warranty|garantiya|replacement)\b/.test(low)) {
      const wM = low.match(/(\d{1,3})\s*(days?|araw|weeks?|linggo|months?|buwan|years?|taon)\s*(?:replacement|warranty|garantiya)/i)
        || low.match(/(?:warranty|garantiya|replacement)\s*(?:ay|is|of|po|:)?\s*(\d{1,3})\s*(days?|araw|weeks?|linggo|months?|buwan|years?|taon)/i);
      if (wM) {
        const count = Number(wM[1]);
        const unit = wM[2].toLowerCase();
        const isSevenDays = count === CHATBOT_POLICY_CONSTANTS.warrantyReplacementDays && (unit.startsWith('day') || unit === 'araw');
        if (!isSevenDays) {
          problems.push({
            code: 'policy_number',
            detail: `Warranty must be ${CHATBOT_POLICY_CONSTANTS.warrantyReplacementDays} days replacement, draft says ${wM[1]} ${wM[2]}.`,
            severity: 'hold',
            layer: 'rules',
          });
        }
      }
    }

    // Unofficial GCash number
    if (/\bgcash\b/.test(low)) {
      for (const m of clause.matchAll(/09\d{2}[\s-]?\d{3}[\s-]?\d{4}/g)) {
        const digits = m[0].replace(/\D/g, '');
        if (!officialDigits.has(digits) && !customerDigits.has(digits)) {
          problems.push({
            code: 'policy_number',
            detail: `Draft includes unofficial GCash number (${m[0]}).`,
            severity: 'hold',
            layer: 'rules',
          });
        }
      }
    }
  }
  return problems;
}

const PAYMENT_DONE_RE =
  /\b(?:na-?receive\s+na\s+(?:po\s+)?namin\s+(?:ang\s+)?(?:bayad|payment|gcash|hulog|down\s*payment)|naka-?receive\s+(?:po\s+)?(?:kami|namin)\s+ng\s+(?:₱|php|\d)|verified\s+na\s+(?:po\s+)?(?:ang\s+)?(?:bayad|payment|gcash|receipt|resibo)|pasok\s+na\s+(?:po\s+)?(?:ang\s+)?(?:bayad|payment|gcash|hulog)|confirmed\s+na\s+(?:po\s+)?(?:ang\s+)?(?:bayad|payment))\b/i;

const ORDER_DONE_RE =
  /\b(?:confirmed\s+na\s+(?:po\s+)?(?:ang\s+)?order|naka-?book\s+na\s+(?:po\s+)?(?:ang\s+)?order|na-?ship\s+na\s+(?:po\s+)?(?:ang\s+)?(?:order|parcel))\b/i;

const DELIVERY_DATE_RE =
  /\b(?:darating\s+(?:po\s+)?(?:bukas|sa\s+(?:lunes|martes|miyerkules|huwebes|biyernes|sabado|linggo|monday|tuesday|wednesday|thursday|friday|saturday|sunday))|deliver(?:ed)?\s+tomorrow|guaranteed\s+delivery)\b/i;

const FREE_SHIPPING_RE = /\bfree\s+shipping\b/i;
const NEGATED_FREE_SHIPPING_RE =
  /\b(?:hindi|wala(?:ng)?|no|not)\s+(?:po\s+)?(?:kami(?:ng)?\s+|tayo(?:ng)?\s+)?(?:po\s+)?free\s+shipping\b/i;
const OFFERED_DISCOUNT_RE = /\b(?:may\s+discount|bibigyan\s+(?:po\s+)?(?:kita|kayo)\s+ng\s+discount|pwede\s+(?:po\s+)?(?:ang\s+)?tawad|may\s+tawad\s+po)\b/i;
const OFFERED_REFUND_RE = /\b(?:ire-?refund\s+(?:po\s+)?namin|ibalik\s+(?:po\s+)?namin\s+ang\s+pera|full\s+refund\s+(?:po\s+)?(?:kami|namin))\b/i;

function checkPromises(input: AnswerRuleInput): AnswerProblem[] {
  const text = input.draftReply;
  const faqText = input.matchedFaqs.map((f) => f.answer).join('\n');
  const problems: AnswerProblem[] = [];

  if (PAYMENT_DONE_RE.test(text)) {
    problems.push({ code: 'promise', detail: 'Draft claims a payment is already received/verified.', severity: 'hold', layer: 'rules' });
  }
  if (ORDER_DONE_RE.test(text)) {
    const hasShippedOrder = Boolean(
      input.customer?.orders?.some((o) => /shipped|delivered|completed/i.test(o.status))
    );
    if (!(/\bna-?ship\s+na\b/i.test(text) && hasShippedOrder)) {
      problems.push({ code: 'promise', detail: 'Draft claims order is confirmed, booked, or shipped.', severity: 'hold', layer: 'rules' });
    }
  }
  if (DELIVERY_DATE_RE.test(text)) {
    problems.push({ code: 'promise', detail: 'Draft promises a specific delivery day/date.', severity: 'hold', layer: 'rules' });
  }
  if (FREE_SHIPPING_RE.test(text) && !NEGATED_FREE_SHIPPING_RE.test(text) && !FREE_SHIPPING_RE.test(faqText)) {
    problems.push({ code: 'promise', detail: 'Draft promises free shipping not in FAQs.', severity: 'hold', layer: 'rules' });
  }
  if (OFFERED_DISCOUNT_RE.test(text) && !OFFERED_DISCOUNT_RE.test(faqText)) {
    problems.push({ code: 'promise', detail: 'Draft offers an unauthorized discount/tawad.', severity: 'hold', layer: 'rules' });
  }
  if (OFFERED_REFUND_RE.test(text) && !OFFERED_REFUND_RE.test(faqText)) {
    problems.push({ code: 'promise', detail: 'Draft promises a refund.', severity: 'hold', layer: 'rules' });
  }
  return problems;
}

const OFFER_AVAILABLE_RE = /\b(?:available\s+po|meron\s+po|may\s+stock\s+po|on\s+hand\s+po|pwede\s+po\s+i-?order)\b/i;
const NEGATED_STOCK_RE = /\b(?:hindi|wala|out\s+of\s+stock|ubos|waiting\s+restock|stop\s+selling|discontinued)\b/i;

function distinctiveTokens(p: MatchedProductContext): string[] {
  const stop = new Set(['with', 'para', 'cooker', 'stainless', 'steel', 'kaisa', 'villa', 'pcs', 'set', 'size', 'color']);
  return `${p.name} ${p.variantName || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stop.has(w));
}

function checkStoppedItems(input: AnswerRuleInput): AnswerProblem[] {
  const stopped = input.matchedProducts.filter(
    (p) =>
      (p.supplierFlagStatus === 'stop_selling' && p.shelfStock <= 0) ||
      p.availabilityStatus === 'unavailable_discontinued' ||
      p.supplierFlagStatus === 'waiting_restock' ||
      p.availabilityStatus === 'waiting_restock'
  );
  if (stopped.length === 0) return [];

  const availablePrices = new Set(
    input.matchedProducts
      .filter((p) => !stopped.includes(p))
      .map((p) => Math.round(p.effectivePrice))
      .filter((n) => n > 0)
  );
  const sentences = input.draftReply.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);

  for (const item of stopped) {
    const tokens = distinctiveTokens(item);
    const price = Math.round(item.effectivePrice);
    for (const s of sentences) {
      if (!OFFER_AVAILABLE_RE.test(s) || NEGATED_STOCK_RE.test(s)) continue;
      const sLow = s.toLowerCase();
      const mentionsName = tokens.some((t) => sLow.includes(t));
      const mentionsUniquePrice =
        price > 0 && !availablePrices.has(price) && extractPesoAmounts(s).some((a) => Math.abs(a - price) <= 1);
      if (mentionsName || mentionsUniquePrice) {
        return [
          {
            code: 'stopped_item_offered',
            detail: `Draft offers stopped/out-of-stock item "${item.name}" as available.`,
            severity: 'hold',
            layer: 'rules',
          },
        ];
      }
    }
  }
  return [];
}

const SALES_PITCH_RE = /\b(?:pwede\s+po\s+i-?order|mag-?order|i-?reserve|recommended|pinakasakto|available\s+po|meron\s+po|may\s+stock\s+po)\b/i;

function checkOverdueLayawayPitch(input: AnswerRuleInput): AnswerProblem[] {
  if (!input.customer?.hasOverdueLayaway) return [];
  const hasPrice = extractPesoAmounts(input.draftReply).length > 0;
  const hasPitch = SALES_PITCH_RE.test(input.draftReply);
  if (!hasPrice && !hasPitch) return [];
  return [
    {
      code: 'overdue_layaway_pitch',
      detail: 'Customer has overdue lay-away; draft must not quote prices or pitch products.',
      severity: 'hold',
      layer: 'rules',
    },
  ];
}

const HANDOFF_PHRASE_RE =
  /\b(?:sales\s+team|aming\s+team|ipapasa|naipasa|iche-?check|sandali\s+lang\s+po)\b/i;
const GREETING_ONLY_RE =
  /^(?:hello|hi|good\s+(?:morning|afternoon|evening)|magandang\s+(?:araw|umaga|hapon|gabi)|salamat|thank\s+you|po|ma'am|sir|\s|[!.,😊🙏])+$/i;

function checkNoQuestionAnswered(input: AnswerRuleInput): AnswerProblem[] {
  if (!input.customerQuestions || input.customerQuestions.length === 0) return [];
  if (!HANDOFF_PHRASE_RE.test(input.draftReply)) return [];
  if (extractPesoAmounts(input.draftReply).length > 0) return [];

  const nonHandoffSentences = input.draftReply
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s && !HANDOFF_PHRASE_RE.test(s) && !GREETING_ONLY_RE.test(s));

  if (nonHandoffSentences.length === 0) {
    return [
      {
        code: 'no_question_answered',
        detail: 'Draft only hands off to sales team without answering any question.',
        severity: 'warn',
        layer: 'rules',
      },
    ];
  }
  return [];
}

/** Runs all Layer 1 deterministic checks on a chatbot draft (before assurance lines). */
export function runChatbotAnswerRules(input: AnswerRuleInput): { problems: AnswerProblem[] } {
  const problems: AnswerProblem[] = [
    ...checkPricesNotInCatalog(input),
    ...checkPolicyNumbers(input),
    ...checkPromises(input),
    ...checkStoppedItems(input),
    ...checkOverdueLayawayPitch(input),
    ...checkNoQuestionAnswered(input),
  ];
  return { problems };
}
