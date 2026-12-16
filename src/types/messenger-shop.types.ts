import type { PriceType } from '@/lib/pricing';

export type MessengerShopOrderStatus =
  | 'pending_confirmation'
  | 'customer_confirmed'
  | 'needs_attention'
  | 'converted'
  | 'cancelled';

export type MessengerShopPaymentType = 'COD' | 'Lay-away' | 'Installment' | 'Full Payment';

export type MessengerShopSourceChannel =
  | 'sales_link'
  | 'chatbot_link'
  | 'direct_shop'
  | 'messenger_link';

export type MessengerConfirmStatus = 'pending' | 'sent' | 'blocked_24h' | 'no_psid' | 'failed';

export interface ShopTokenPayload {
  /** Customer Messenger PSID */
  p: string;
  /** Optional linked CRM customer ID */
  c?: string;
  /** Optional assigned/sending staff user ID */
  a?: string;
  /** Optional assigned/sending staff name */
  n?: string;
  /** Link source */
  s: 'sales' | 'bot';
  /** Expiry unix timestamp in seconds */
  exp: number;
}

export interface ShopProductVariant {
  id: string;
  name: string;
  label: string;
  regularPrice: number;
  salePrice: number | null;
  effectivePrice: number;
  installmentPrice: number | null;
  priceType: PriceType;
  imageUrl: string | null;
  isPreorderFlagged: boolean;
  preorderNote: string | null;
  isInStock?: boolean;
}

export interface ShopProductItem {
  id: string;
  name: string;
  category: string;
  description: string;
  images: string[];
  variants: ShopProductVariant[];
  minPrice: number;
  maxPrice: number;
  hasSale: boolean;
  isFeatured: boolean;
  isInductionReady: boolean;
  initialVariantId?: string;
  isInStock?: boolean;
}

export interface ShopSessionContext {
  valid: boolean;
  hasPsid: boolean;
  firstName: string | null;
  hasSavedDetails: boolean;
  maskedPhone: string | null;
  maskedAddress: string | null;
  isReturningSuki: boolean;
  hasOverdueInstallment: boolean;
  hasPastInstallment?: boolean;
  preferredPayment?: MessengerShopPaymentType | null;
  greetingTagline?: string | null;
}

export type ShopSuggestionReasonKind =
  | 'past_inquiry'
  | 'ad_interest'
  | 'persona_match'
  | 'induction_fit'
  | 'complementary'
  | 'suki_favorite';

export interface ShopSuggestedProduct {
  item: ShopProductItem;
  badgeLabel: string;
  reasonKind: ShopSuggestionReasonKind;
  highlightedVariantId?: string | null;
}

export interface ShopSuggestionsResponse {
  suggestions: ShopSuggestedProduct[];
  headline: string;
  subheadline: string;
  isPersonalized: boolean;
}

export interface ShopOrderItemSnapshot {
  productId: string;
  productName: string;
  variantLabel: string | null;
  quantity: number;
  unitPrice: number;
  installmentUnitPrice: number | null;
  priceType: PriceType;
  lineTotal: number;
  imageUrl: string | null;
}

export interface ShopVerificationChecks {
  phoneValid: boolean;
  addressComplete: boolean;
  allVariantsValid: boolean;
  hasStopSelling: boolean;
  supplierFlagIds: string[];
  hasOverdueInstallment: boolean;
  phoneMatchesLinkedCustomer: boolean;
  isReturningSuki: boolean;
  suggestedAddToOrderId: string | null;
  suggestedAddToShortId: string | null;
  needsAttentionReasons: string[];
}

export interface MessengerShopOrder {
  id: string;
  orderCode: string;
  idempotencyKey: string | null;
  psid: string | null;
  customerId: string | null;
  assignedAgentId: string | null;
  assignedAgentName: string | null;
  sourceChannel: MessengerShopSourceChannel;
  linkSentById: string | null;
  linkSentByName: string | null;
  status: MessengerShopOrderStatus;
  items: ShopOrderItemSnapshot[];
  paymentType: MessengerShopPaymentType;
  includeInsurance: boolean;
  subtotal: number;
  insuranceFee: number;
  estimatedTotal: number;
  receiverName: string;
  receiverPhone: string;
  deliveryAddress: string;
  customerNote: string | null;
  usedSavedDetails: boolean;
  verificationChecks: ShopVerificationChecks;
  messengerConfirmStatus: MessengerConfirmStatus;
  messengerConfirmSentAt: string | null;
  messengerConfirmMid: string | null;
  messengerConfirmError: string | null;
  customerConfirmedAt: string | null;
  customerConfirmedVia: 'chatbot' | 'staff' | 'direct_reply' | null;
  customerReplyExcerpt: string | null;
  convertedOrderId: string | null;
  conversionMode: 'new_order' | 'added_to_existing' | null;
  reviewedById: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShopCartClientItem {
  productId: string;
  parentProductId: string;
  productName: string;
  variantLabel: string;
  unitPrice: number;
  installmentPrice: number | null;
  quantity: number;
  imageUrl: string | null;
}
