import type { Customer, OrderFormValues } from '@/lib/schemas/order';
import type { AddOrNewDecision } from '@/lib/messenger-ai/new-order-rules';
import type { PriceType } from '@/lib/pricing';
import type { OrderEditItemChange } from '@/types';

export interface OrderPrefillItem {
  op?: 'add' | 'remove' | 'set_qty' | 'swap';
  productId: string;
  productName: string;
  replaceProductId?: string | null;
  replaceProductName?: string | null;
  quantity: number;
  costPriceAtSale: number;
  sellingPriceAtSale: number;
  priceType: PriceType;
  chatQuotedPrice?: number | null;
  phraseUsed?: string | null;
}

export interface UnmatchedPrefillItem {
  op: 'add' | 'remove' | 'set_qty' | 'swap';
  productName: string;
  quantity: number;
  phraseUsed?: string | null;
}

export interface OrderDialogPrefill {
  copilotActionId: string;
  psid?: string;
  customer?: Customer | null;
  shippingDetails?: string;
  paymentType?: OrderFormValues['paymentType'];
  items: OrderPrefillItem[];
  unmatchedItems?: UnmatchedPrefillItem[];
  proposedItems?: OrderEditItemChange[];
  sourceWasNewOrder?: boolean;
  isInstallmentFirstTimer?: boolean;
  extractedCustomer?: { name: string | null; phone: string | null; address: string | null };
  phoneMatchedDifferentCustomer?: boolean;
  phoneMatchedCustomerName?: string | null;
  /** Product ID -> quoted price in chat (when different from CRM price). */
  chatPrices?: Record<string, number>;
  /** Product ID -> chat phrase / quote highlight. */
  aiLineHighlights?: Record<string, string>;
}

export interface PreparedCopilotOrder {
  prefill: OrderDialogPrefill;
  addOrNew: AddOrNewDecision;
  hasPastInstallment: boolean;
  needsCustomerCreation: boolean;
  extractedCustomer: {
    name: string | null;
    phone: string | null;
    address: string | null;
  };
}
