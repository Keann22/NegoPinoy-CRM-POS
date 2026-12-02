export type AuditChannel = 'spx' | 'other_courier' | 'walkin_bus_lalamove' | 'installment_layaway';

export interface AuditUnremittedOrder {
  id: string;
  shortId: string;
  customerId: string | null;
  customerName: string;
  salesPersonName: string | null;
  paymentMethod: string;
  orderStatus: string;
  trackingNumber: string | null;
  shippedAt: string;
  daysSinceShipped: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  channel: AuditChannel;
}

export type AuditZeroAnomalyType = 'zero_balance_no_payment' | 'sf_only_unpaid';

export interface AuditZeroPaymentOrder {
  id: string;
  shortId: string;
  customerId: string | null;
  customerName: string;
  salesPersonName: string | null;
  paymentMethod: string;
  shippingPaymentType: string | null;
  orderStatus: string;
  trackingNumber: string | null;
  orderDate: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  anomalyType: AuditZeroAnomalyType;
}

export interface AuditStoreCreditOrder {
  id: string;
  shortId: string;
  customerId: string;
  customerName: string;
  orderStatus: string;
  paymentMethod: string;
  orderDate: string;
  balanceDue: number;
  customerStoreCredit: number;
  applicableAmount: number;
}

export interface AuditDuplicateTrackingGroup {
  trackingNumber: string;
  orders: Array<{
    id: string;
    shortId: string;
    customerName: string;
    orderStatus: string;
    totalAmount: number;
    amountPaid: number;
    balanceDue: number;
    orderDate: string;
  }>;
}

export interface PaymentAuditResponse {
  unremittedCod: AuditUnremittedOrder[];
  zeroPaymentAnomalies: AuditZeroPaymentOrder[];
  unappliedStoreCredit: AuditStoreCreditOrder[];
  duplicateTracking: AuditDuplicateTrackingGroup[];
  checkedAt: string;
}
