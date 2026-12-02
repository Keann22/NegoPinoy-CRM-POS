/**
 * accounting.types.ts
 * Centralized accounting-related type definitions.
 * All components and hooks must import accounting types from here.
 */

export type ExpenseCategory =
  | 'Rent'
  | 'Utilities'
  | 'Salaries'
  | 'Shipping'
  | 'Packaging'
  | 'Marketing'
  | 'Platform Fees'
  | 'Supplies'
  | 'Maintenance'
  | 'Other';

export type Expense = {
  id: string;
  amount: number;
  category: ExpenseCategory | string;
  description?: string;
  expenseDate: string;
  receiptUrl?: string;
  isRecurring?: boolean;
  recurringExpenseId?: string;
  createdBy?: string;
  createdAt?: string;
};

export type RecurringExpense = {
  id: string;
  amount: number;
  category: ExpenseCategory | string;
  description?: string;
  frequency: 'Daily' | 'Weekly' | 'Monthly' | 'Yearly';
  dayOfMonth?: number;
  isActive: boolean;
  lastPostedAt?: string;
  createdAt?: string;
};

export type SpxRemittance = {
  id: string;
  referenceNumber: string;
  amount: number;
  remittanceDate: string;
  status: 'Pending' | 'Verified' | 'Discrepancy';
  orders?: SpxRemittanceOrder[];
  receiptUrl?: string;
  notes?: string;
};

export type SpxRemittanceOrder = {
  orderId: string;
  trackingNumber: string;
  codAmount: number;
};

export type RemittanceCategory =
  | 'success'
  | 'already_paid'
  | 'rts_detected'
  | 'sf_only_unpaid'
  | 'duplicate_tracking'
  | 'not_found'
  | 'error';

export type RemittanceResult = {
  trackingNumber: string;
  orderId?: string;
  fullOrderId?: string;
  customerName?: string;
  orderStatus?: string;
  balanceDue?: number;
  isPartialRts?: boolean;
  rtsTrackingNumbers?: string[];
  rtsBoxIds?: string[];
  refundAmount?: number;
  duplicateOrderIds?: string[];
  codAmount: number;
  shippingFee: number;
  category: RemittanceCategory;
  message: string;
};

export type FinancialSummary = {
  totalRevenue: number;
  totalCost: number;
  grossProfit: number;
  totalExpenses: number;
  netProfit: number;
  totalAccountsReceivable: number;
  arCount: number;
};

export type LayawayReviewItem = {
  name: string;
  quantity: number;
  unitPrice: number;
};

export type LayawayReviewOrder = {
  id: string;
  orderDate: string;
  createdAt: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  salesPersonName: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  status: string;
  notes: string;
  trackingNumber?: string;
  lastPaymentDate?: string;
  lastPaymentAmount?: number;
  lastPaymentMethod?: string;
  daysSinceLastPayment?: number;
  orderAgeDays: number;
  activityStatus: 'dormant' | 'active_paying' | 'no_payment';
  items: LayawayReviewItem[];
};

export type LayawayCustomerHistoryOrder = {
  id: string;
  orderDate: string;
  status: string;
  paymentMethod: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  trackingNumber?: string;
  notes?: string;
  itemsSummary: string;
};
