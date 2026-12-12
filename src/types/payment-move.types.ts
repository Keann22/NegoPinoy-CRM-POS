export interface MovePaymentSourceInfo {
  orderId: string;
  shortCode: string;
  status: string;
  paymentType: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  movablePaid: number;
  backedPaid: number;
  hasPendingPayment: boolean;
  shippingVerified: boolean;
  shippingPaymentType: string | null;
}

export interface MovePaymentTargetOrder {
  id: string;
  shortCode: string;
  orderDate: string;
  status: string;
  paymentType: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  hasTracking: boolean;
  itemSummary?: string;
}

export interface MovePaymentContext {
  source: MovePaymentSourceInfo;
  targets: MovePaymentTargetOrder[];
  customerName: string | null;
  blockedReason: string | null;
}

export interface MovePaymentInput {
  sourceOrderId: string;
  targetOrderId: string;
  amount: number;
  switchCodToFullPayment?: boolean;
  note?: string;
}

export interface MovePaymentResult {
  sourceOrderId: string;
  sourceShortCode: string;
  sourceAmountPaid: number;
  sourceBalanceDue: number;
  resetSourceShippingVerified: boolean;
  targetOrderId: string;
  targetShortCode: string;
  targetAmountPaid: number;
  targetBalanceDue: number;
  targetPaymentMethod: string;
  targetStatus: string;
  movedAmount: number;
  movedRowCount: number;
  splitRowCount: number;
}
