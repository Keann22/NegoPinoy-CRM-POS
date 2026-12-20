/**
 * chatbot-answer-price-rules.ts — Layer 1 pure price & amount rules (zero DB, zero LLM).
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
  installmentShortMonths: 2,
  warrantyReplacementDays: 7,
  officialGcashNumbers: ['0917 186 9554', '0923 290 2128'] as const,
} as const;

export interface AnswerRuleCustomerContext {
  fullName?: string | null;
  hasOverdueLayaway?: boolean;
  hasCompletedInstallment?: boolean;
  deliveryAddress?: string | null;
  mobileNumber?: string | null;
  storeCredit?: number | null;
  unboughtInquiries?: string[];
  orders?: Array<
    Pick<CustomerOrderContextItem, 'status' | 'totalAmount' | 'balanceDue' | 'amountPaid'> & {
      shortId?: string;
      paymentMethod?: string;
      nextDueDate?: string | null;
      monthlyPayment?: number | null;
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
  pendingShopOrderSummary?: string | null;
  adReferralText?: string | null;
  buyerNeedsSummary?: string | null;
  customerSentImage?: boolean;
}

interface AllowedAmount {
  value: number;
  tol: number;
}

export function stripUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, ' ');
}

function parseNumericAmount(raw: string): number | null {
  const num = Number(raw.replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** Extracts peso amounts written as ₱1,640, ₱7.50, Php 1,640, P1640, or 1,640 pesos. */
export function extractPesoAmounts(text: string): number[] {
  const clean = stripUrls(text || '');
  const found: number[] = [];
  const patterns: Array<{ re: RegExp; min: number }> = [
    { re: /₱\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?!\d)/g, min: 1 },
    { re: /\b(?:php|ph\.?p\.?)\s*\.?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![a-zA-Z\d])/gi, min: 1 },
    { re: /(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?:pesos?|php)\b/gi, min: 1 },
    { re: /(?:^|[\s(,:;/-])P\.?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{2,6}(?:\.\d{1,2})?)(?![a-zA-Z\d])/g, min: 20 },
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
  for (const m of clean.matchAll(/\b(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{2,6}(?:\.\d{1,2})?)\b/g)) {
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
      addAllowed(allowed, base * 0.01, 1);
      addAllowed(allowed, base * 1.01, 1);
      for (let q = 2; q <= 5; q++) addAllowed(allowed, base * q * 0.2, 5);
      const cashDown50 = base * (CHATBOT_POLICY_CONSTANTS.installmentDownPct / 100);
      const cashMonthly = (base - cashDown50) / CHATBOT_POLICY_CONSTANTS.installmentMonths;
      addAllowed(allowed, cashDown50, 5);
      addAllowed(allowed, cashMonthly, 5);
      if (base <= 1600) {
        addAllowed(allowed, (base - cashDown50) / CHATBOT_POLICY_CONSTANTS.installmentShortMonths, 5);
      }
      for (let q = 2; q <= 5; q++) {
        addAllowed(allowed, cashDown50 * q, 5);
        addAllowed(allowed, cashMonthly * q, 5);
      }
    }
    if (p.installmentPrice && p.installmentPrice > 0) {
      const down50 = p.installmentPrice * (CHATBOT_POLICY_CONSTANTS.installmentDownPct / 100);
      const monthly = (p.installmentPrice - down50) / CHATBOT_POLICY_CONSTANTS.installmentMonths;
      addAllowed(allowed, down50, 5);
      addAllowed(allowed, monthly, 5);
      if (p.installmentPrice <= 1600) {
        addAllowed(allowed, (p.installmentPrice - down50) / CHATBOT_POLICY_CONSTANTS.installmentShortMonths, 5);
      }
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

  addAllowed(allowed, input.customer?.storeCredit, 1);
  for (const ord of input.customer?.orders || []) {
    addAllowed(allowed, ord.totalAmount, 1);
    if (ord.totalAmount > 0) {
      addAllowed(allowed, ord.totalAmount * 0.01, 1);
      addAllowed(allowed, ord.totalAmount * 1.01, 1);
    }
    addAllowed(allowed, ord.balanceDue, 1);
    addAllowed(allowed, ord.amountPaid, 1);
    addAllowed(allowed, ord.monthlyPayment, 5);
  }

  if (input.pendingShopOrderSummary) {
    for (const amt of extractPesoAmounts(input.pendingShopOrderSummary)) addAllowed(allowed, amt, 1);
  }

  return { allowed, catalogBases: baseList };
}

function isReceiptAcknowledgement(draft: string): boolean {
  const hasAckVerb =
    /\b(?:natanggap|nakuha)\b.{0,45}\b(?:screenshot|receipt|resibo)\b|\b(?:screenshot|receipt|resibo)\b.{0,45}\b(?:natanggap|nakuha)\b/i.test(
      draft
    );
  const hasVerifyVerb = /\b(?:iche-?check|ipapa-?check|ma-?verify|ipa-?verify)\b/i.test(draft);
  const hasFutureSendInstruction = /\b(?:paki-?send|mag-?send|i-?send|send\s+po)\b/i.test(draft);
  return hasAckVerb && hasVerifyVerb && !hasFutureSendInstruction;
}

export function checkPricesNotInCatalog(input: AnswerRuleInput): AnswerProblem[] {
  const draftAmounts = extractPesoAmounts(input.draftReply);
  if (draftAmounts.length === 0) return [];
  if (isReceiptAcknowledgement(input.draftReply)) return [];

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
