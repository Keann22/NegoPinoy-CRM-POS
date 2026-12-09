import type { OrderItemChange } from './order-changes';
import type { OrderStatus, PaymentType } from './order.types';

export type MergePaymentMethod = 'COD' | 'Lay-away' | 'Full Payment' | 'Installment';

export type MergeStageGroup = 'unpicked' | 'picked';

export interface MergeCandidateOrder {
  id: string;
  customerId: string;
  customerName?: string;
  orderDate: string;
  orderStatus: OrderStatus;
  paymentType: PaymentType;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  trackingNumber?: string | null;
  installmentMonths?: number | null;
  hasOpenIssues?: boolean;
  shippingFee?: number;
  itemCount?: number;
  hasPackedItems?: boolean;
  hasPartiallyPackedItems?: boolean;
  hasBoxesConfig?: boolean;
  hasPackedMetadata?: boolean;
  shippingPaymentType?: string | null;
}

export interface MergeValidationResult {
  ok: boolean;
  errors: string[];
  stageGroup: MergeStageGroup | null;
  previewStatus: OrderStatus | null;
  revertedFromPacked: boolean;
  suggestedPaymentMethod: MergePaymentMethod;
  combinedTotal: number;
  combinedPaid: number;
  combinedBalance: number;
  hasInstallmentOrder: boolean;
  hasDoubleShippingFee: boolean;
  combinedShippingFee: number;
  hasOnHoldRelease: boolean;
  hasFreeShippingOrder: boolean;
  hasMixedShippingPaymentType: boolean;
  defaultInstallmentMonths: number;
}

export interface MergeOrdersRequest {
  targetOrderId: string;
  sourceOrderIds: string[];
  paymentMethod: MergePaymentMethod;
  installmentMonths?: number | null;
}

export interface MergeOrdersResponse {
  targetOrderId: string;
  targetShortId: string;
  sourceOrderIds: string[];
  newStatus: OrderStatus;
  paymentMethod: MergePaymentMethod;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  movedItems: number;
  movedPayments: number;
  revertedFromPacked: boolean;
  needsReprintAlert: boolean;
  itemChanges?: OrderItemChange[];
}
