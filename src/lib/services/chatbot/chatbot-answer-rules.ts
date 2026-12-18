/**
 * chatbot-answer-rules.ts — Layer 1 pure rule checks for Wais na Nanay replies (zero DB, zero LLM).
 *
 * Price & peso extraction rules live in `chatbot-answer-price-rules.ts`.
 */
import type { AnswerProblem, MatchedProductContext } from '@/types';
import {
  CHATBOT_POLICY_CONSTANTS,
  checkPricesNotInCatalog,
  extractPesoAmounts,
  stripUrls,
  type AnswerRuleCustomerContext,
  type AnswerRuleInput,
} from './chatbot-answer-price-rules';

export { CHATBOT_POLICY_CONSTANTS, extractPesoAmounts, type AnswerRuleCustomerContext, type AnswerRuleInput };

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

function normalizePhMobileDigits(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('09')) return digits;
  if (digits.length === 12 && digits.startsWith('639')) return `0${digits.slice(2)}`;
  return null;
}

function extractNormalizedPhMobiles(text: string): Array<{ raw: string; digits: string }> {
  const clean = stripUrls(text || '');
  const seen = new Set<string>();
  const out: Array<{ raw: string; digits: string }> = [];
  const patterns = [/(?:\+?63|0)9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}/g, /(?:\+?63|0)9\d{9}\b/g];
  for (const re of patterns) {
    for (const m of clean.matchAll(re)) {
      const digits = normalizePhMobileDigits(m[0]);
      if (digits && !seen.has(digits)) {
        seen.add(digits);
        out.push({ raw: m[0].trim(), digits });
      }
    }
  }
  return out;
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
  const draftHasInstallment = /\binstallment\b/i.test(input.draftReply);

  for (const clause of clauses) {
    const low = clause.toLowerCase();
    const seenPctViolations = new Set<string>();

    const checkDownPct = (pct: number, idx: number, forcedPlan?: 'layaway' | 'installment') => {
      const plan = forcedPlan ?? closestPlanKeyword(low, idx);
      if (plan === 'layaway' && pct !== CHATBOT_POLICY_CONSTANTS.layawayDownPct) {
        const key = `layaway:${pct}`;
        if (seenPctViolations.has(key)) return;
        seenPctViolations.add(key);
        problems.push({
          code: 'policy_number',
          detail: `Lay-away down payment must be ${CHATBOT_POLICY_CONSTANTS.layawayDownPct}%, draft says ${pct}%.`,
          severity: 'hold',
          layer: 'rules',
        });
      } else if (plan === 'installment' && pct !== CHATBOT_POLICY_CONSTANTS.installmentDownPct) {
        const key = `installment:${pct}`;
        if (seenPctViolations.has(key)) return;
        seenPctViolations.add(key);
        problems.push({
          code: 'policy_number',
          detail: `Installment down payment must be ${CHATBOT_POLICY_CONSTANTS.installmentDownPct}%, draft says ${pct}%.`,
          severity: 'hold',
          layer: 'rules',
        });
      }
    };

    for (const m of low.matchAll(/(\d{1,3})\s*%\s*(?:(?:ang|na)\s+)?(?:down|dp|pauna|deposit|reserve)/gi)) {
      checkDownPct(Number(m[1]), m.index ?? 0);
    }
    for (const m of low.matchAll(/(?:down\s*payment|dp|pauna|deposit)\s*(?:ay|is|of|po|na|:)?\s*(\d{1,3})\s*%/gi)) {
      checkDownPct(Number(m[1]), m.index ?? 0);
    }
    for (const m of low.matchAll(/(?:lay-?away|layaway)\b[^.!?\n;]{0,30}?(\d{1,3})\s*%/gi)) {
      const pctIdx = m.index! + m[0].lastIndexOf(m[1]);
      checkDownPct(Number(m[1]), pctIdx);
    }

    // Installment months (same clause or cross-sentence when installment is in the draft)
    if (draftHasInstallment) {
      for (const moM of low.matchAll(/(\d{1,2})\s*(?:months?|mos\.?|buwan)\b/gi)) {
        const idx = moM.index ?? 0;
        const win = low.slice(Math.max(0, idx - 90), Math.min(low.length, idx + 45));
        const hasInstallmentCue =
          /\b(?:installment|hulugan|gcash|to\s+pay|monthly|kada\s+buwan)\b/i.test(win);
        if (hasInstallmentCue && !/\b(?:warranty|garantiya)\b/i.test(win)) {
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
  }

  // Unofficial GCash number check across full draft (handles multi-line "GCash:\n0917..." & +63)
  if (/\bgcash\b/i.test(input.draftReply)) {
    const officialDigits = new Set(
      CHATBOT_POLICY_CONSTANTS.officialGcashNumbers
        .map((n) => normalizePhMobileDigits(n))
        .filter((d): d is string => Boolean(d))
    );
    const customerDigits = new Set<string>();
    for (const m of extractNormalizedPhMobiles(input.customerMessagesText)) customerDigits.add(m.digits);
    if (input.earlierTranscriptText) {
      const custLines = input.earlierTranscriptText
        .split('\n')
        .filter((l) => /^\[CUSTOMER\b/i.test(l))
        .join('\n');
      for (const m of extractNormalizedPhMobiles(custLines)) customerDigits.add(m.digits);
    }
    if (input.customer?.mobileNumber) {
      const norm = normalizePhMobileDigits(input.customer.mobileNumber);
      if (norm) customerDigits.add(norm);
    }
    for (const m of extractNormalizedPhMobiles(input.draftReply)) {
      if (!officialDigits.has(m.digits) && !customerDigits.has(m.digits)) {
        problems.push({
          code: 'policy_number',
          detail: `Draft includes unofficial GCash number (${m.raw}).`,
          severity: 'hold',
          layer: 'rules',
        });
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

function isStoppedProduct(p: MatchedProductContext): boolean {
  return (
    p.availabilityStatus === 'unavailable_discontinued' ||
    p.availabilityStatus === 'waiting_restock' ||
    (p.shelfStock <= 0 &&
      (p.supplierFlagStatus === 'stop_selling' || p.supplierFlagStatus === 'waiting_restock'))
  );
}

function checkStoppedItems(input: AnswerRuleInput): AnswerProblem[] {
  const stopped = input.matchedProducts.filter(isStoppedProduct);
  if (stopped.length === 0) return [];

  const availableProducts = input.matchedProducts.filter((p) => !isStoppedProduct(p));
  const availableTokens = new Set(availableProducts.flatMap((p) => distinctiveTokens(p)));
  const availablePrices = new Set(
    availableProducts.map((p) => Math.round(p.effectivePrice)).filter((n) => n > 0)
  );
  const sentences = input.draftReply.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);

  for (const item of stopped) {
    const tokens = distinctiveTokens(item);
    const uniqueTokens = tokens.filter((t) => !availableTokens.has(t));
    const matchTokens = uniqueTokens.length > 0 ? uniqueTokens : tokens;
    const price = Math.round(item.effectivePrice);
    for (const s of sentences) {
      if (!OFFER_AVAILABLE_RE.test(s) || NEGATED_STOCK_RE.test(s)) continue;
      const sLow = s.toLowerCase();
      const mentionsName = matchTokens.some((t) => sLow.includes(t));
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
