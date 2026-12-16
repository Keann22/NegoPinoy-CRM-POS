/**
 * Pure (zero-DB) rules for Messenger Product-Link Ordering & Hybrid Verification (Option A).
 */
import { randomInt } from 'crypto';
import { hasAddressSignal } from '@/lib/messenger-ai/new-order-rules';
import { normalizePhMobile } from '@/lib/services/customers/ph-address-normalizer';
import type {
  MessengerShopOrder,
  MessengerShopPaymentType,
  ShopOrderItemSnapshot,
  ShopVerificationChecks,
} from '@/types';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateShopOrderCode(): string {
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return `WEB-${suffix}`;
}

export function extractWebOrderCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = String(text).match(/\b(WEB-[A-Z0-9]{4,8})\b/i);
  return m ? m[1].toUpperCase() : null;
}

export function maskPhPhone(phone: string | null | undefined): string | null {
  const norm = normalizePhMobile(phone);
  if (!norm) return null;
  const local = norm.length === 10 ? `0${norm}` : norm;
  return `${local.slice(0, 4)} ••• ${local.slice(-4)}`;
}

export function maskAddress(address: string | null | undefined): string | null {
  const clean = String(address || '').trim();
  if (!clean) return null;
  const parts = clean
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return `•••, ${parts.slice(-2).join(', ')}`;
  }
  return 'Saved delivery address on file';
}

export interface PaymentPlanBreakdown {
  cashTotal: number;
  layawayDownpayment: number;
  installmentTotal: number | null;
  installmentDownpayment: number | null;
  installmentMonthly: number | null;
}

/** Exact Chatbot Rule 10 math: Lay-away 20% DP; Installment 50% DP COD + 3 months rounded up. */
export function computePaymentPlanBreakdown(
  cashTotal: number,
  installmentTotal: number | null
): PaymentPlanBreakdown {
  const cleanCash = Math.max(0, Math.round(cashTotal * 100) / 100);
  const layawayDownpayment = Math.ceil(cleanCash * 0.2);
  const cleanInst =
    installmentTotal != null && Number.isFinite(installmentTotal) && installmentTotal > 0
      ? Math.round(installmentTotal * 100) / 100
      : null;
  if (!cleanInst) {
    return {
      cashTotal: cleanCash,
      layawayDownpayment,
      installmentTotal: null,
      installmentDownpayment: null,
      installmentMonthly: null,
    };
  }
  const installmentDownpayment = Math.ceil(cleanInst / 2);
  const installmentMonthly = Math.ceil((cleanInst - installmentDownpayment) / 3);
  return {
    cashTotal: cleanCash,
    layawayDownpayment,
    installmentTotal: cleanInst,
    installmentDownpayment,
    installmentMonthly,
  };
}

const CANCEL_RE =
  /\b(?:cancel(?:led)?|kansel|wag\s*na|huwag\s*na|pass\s*muna|hindi\s*na\s*po|ayaw\s*ko\s*na|bawi(?:in)?)\b/i;
const EDIT_OR_QUESTION_RE =
  /\?|(?:\b(?:palit(?:an)?|change|baguhin|dagdag|add\s*pa|bawas|remove|tanggal|magkano|hm|how\s*much|pwede\s*ba|iba|kulay|color|size|wrong|mali|address|number|phone)\b)/i;
const CONFIRM_RE =
  /\b(?:confirm(?:ed)?|yes|yep|yeah|oo|opo|tama|correct|sige|cge|sge|go|proceed|ok\s*na|okay\s*na|ok\s*po|okay\s*po|tuloy|approve|approved)\b/i;

export function classifyCustomerOrderReply(
  text: string | null | undefined
): 'confirm' | 'cancel' | 'edit_or_question' | 'unknown' {
  const clean = String(text || '').trim();
  if (!clean) return 'unknown';
  if (CANCEL_RE.test(clean)) return 'cancel';
  if (EDIT_OR_QUESTION_RE.test(clean)) return 'edit_or_question';
  if (CONFIRM_RE.test(clean)) return 'confirm';
  const strippedCode = clean.replace(/\bWEB-[A-Z0-9]{4,8}\b/gi, '').trim();
  if (!strippedCode && extractWebOrderCode(clean)) return 'confirm';
  return 'unknown';
}

export function evaluateOrderVerificationChecks(input: {
  phone: string;
  address: string;
  allVariantsValid: boolean;
  hasStopSelling: boolean;
  supplierFlagIds: string[];
  hasOverdueInstallment: boolean;
  phoneMatchesLinkedCustomer: boolean;
  isReturningSuki: boolean;
  paymentType: MessengerShopPaymentType;
  suggestedAddToOrderId?: string | null;
  suggestedAddToShortId?: string | null;
}): ShopVerificationChecks {
  const phoneValid = Boolean(normalizePhMobile(input.phone));
  const addressComplete = hasAddressSignal(input.address) && input.address.trim().length >= 10;
  const reasons: string[] = [];

  if (!phoneValid) reasons.push('Invalid PH mobile number');
  if (!addressComplete) reasons.push('Address needs barangay/city detail');
  if (!input.allVariantsValid) reasons.push('Parent or unverified product variant');
  if (input.hasStopSelling) reasons.push('Item marked Stop Selling at supplier');
  if (input.supplierFlagIds.length > 0) reasons.push('Item has active supplier flag');
  if (input.hasOverdueInstallment) reasons.push('Customer has overdue installment balance');
  if (!input.phoneMatchesLinkedCustomer) reasons.push('Typed phone matches another CRM customer');
  if (input.paymentType === 'Installment') reasons.push('Installment requires valid ID + 2 references');

  return {
    phoneValid,
    addressComplete,
    allVariantsValid: input.allVariantsValid,
    hasStopSelling: input.hasStopSelling,
    supplierFlagIds: input.supplierFlagIds,
    hasOverdueInstallment: input.hasOverdueInstallment,
    phoneMatchesLinkedCustomer: input.phoneMatchesLinkedCustomer,
    isReturningSuki: input.isReturningSuki,
    suggestedAddToOrderId: input.suggestedAddToOrderId ?? null,
    suggestedAddToShortId: input.suggestedAddToShortId ?? null,
    needsAttentionReasons: reasons,
  };
}

function peso(amount: number): string {
  return `₱${Math.round(amount).toLocaleString('en-PH')}`;
}

export function formatMessengerOrderSummary(order: {
  orderCode: string;
  items: ShopOrderItemSnapshot[];
  paymentType: MessengerShopPaymentType;
  includeInsurance: boolean;
  subtotal: number;
  insuranceFee: number;
  estimatedTotal: number;
  receiverName: string;
  receiverPhone: string;
  deliveryAddress: string;
  usedSavedDetails: boolean;
}): string {
  const lines = order.items.map(
    (it) => `• ${it.quantity}x ${it.productName} (${peso(it.lineTotal)})`
  );
  const maskedPhone = maskPhPhone(order.receiverPhone) || order.receiverPhone;
  const addrSummary = order.usedSavedDetails
    ? maskAddress(order.deliveryAddress) || 'Saved address on file'
    : order.deliveryAddress;

  const payHint =
    order.paymentType === 'Lay-away'
      ? `\nLay-away 20% DP: ${peso(Math.ceil(order.estimatedTotal * 0.2))} (pa-send po ng GCash receipt pagkatapos mag-confirm)`
      : order.paymentType === 'Installment'
        ? '\nInstallment: pakihanda po ang 1 valid ID at 2 character references'
        : order.paymentType === 'Full Payment'
          ? '\nFull Payment: pa-send po ng GCash/bank receipt pagkatapos mag-confirm'
          : '';

  return [
    `Salamat po sa order ninyo (${order.orderCode})!`,
    '',
    ...lines,
    order.includeInsurance && order.insuranceFee > 0
      ? `Courier Insurance (1%): ${peso(order.insuranceFee)}`
      : null,
    `Total: ${peso(order.estimatedTotal)} (${order.paymentType})${payHint}`,
    `Receiver: ${order.receiverName} (${maskedPhone})`,
    `Address: ${addrSummary}`,
    '',
    'Paki-reply lang po ng CONFIRM kung tama lahat para ma-verify at ma-process na po ng team namin. Kung may babaguhin po, sabihin lang dito!',
  ]
    .filter((l): l is string => l !== null)
    .join('\n');
}

export function formatChatbotOrderVerifiedReply(
  order: Pick<MessengerShopOrder, 'orderCode' | 'paymentType' | 'estimatedTotal'>,
  needsAttention: boolean
): string {
  if (needsAttention) {
    return `Salamat po! Natanggap na namin ang confirmation ninyo para sa ${order.orderCode}. Iche-check lang po ng sales team namin ang detalye at magme-message sila agad dito.`;
  }
  if (order.paymentType === 'Lay-away') {
    const dp = Math.ceil(order.estimatedTotal * 0.2);
    return `Confirmed na po ang order ${order.orderCode}! Para ma-reserve ang item sa Lay-away, pa-send na lang po dito ang screenshot ng 20% down payment (${peso(dp)}) via GCash/Bank Transfer, at ipo-process na ng team namin.`;
  }
  if (order.paymentType === 'Installment') {
    return `Confirmed na po ang order ${order.orderCode}! Para sa Installment, pa-send na lang po dito ng 1 valid ID at pangalan + number ng 2 character references para ma-approve ng team namin.`;
  }
  if (order.paymentType === 'Full Payment') {
    return `Confirmed na po ang order ${order.orderCode}! Pa-send na lang po dito ng screenshot ng payment (${peso(order.estimatedTotal)}) para ma-verify at ma-process ng team namin.`;
  }
  return `Salamat po! Confirmed na ang order ${order.orderCode} (${order.paymentType}, ${peso(order.estimatedTotal)}). Ipo-process na po ito ng sales team namin at magse-send kami ng update dito once ready na!`;
}

export function formatFinalPosConfirmedMessage(
  order: Pick<MessengerShopOrder, 'orderCode' | 'paymentType' | 'estimatedTotal'>,
  posShortId: string
): string {
  return `Na-process na po ang order ninyo! Official Order #${posShortId} (mula sa ${order.orderCode}) — ${order.paymentType}, Total ${peso(order.estimatedTotal)}. Maraming salamat po sa tiwala sa Negosyanteng Pinoy!`;
}
