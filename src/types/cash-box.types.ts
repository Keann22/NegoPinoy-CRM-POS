export type CashLedgerEntryType =
  | 'opening_balance'
  | 'walkin_cash_in'
  | 'cash_topup'
  | 'cash_expense'
  | 'owner_turnover'
  | 'count_adjustment';

export type CashTurnoverStatus = 'pending_owner' | 'confirmed' | 'rejected';
export type CashExpenseOwnerStatus = 'pending' | 'posted' | 'cash_box_only';

export interface CashBoxWalkInPayment {
  id: string;
  orderId: string | null;
  orderShortId: string;
  customerName: string;
  salesPersonName: string;
  amount: number;
  paymentDate: string;
  notes: string | null;
  proofUrl: string | null;
  cashierStatus: 'pending_cashier' | 'held_by_cashier' | 'remitted' | 'disputed';
  cashierConfirmedByName: string | null;
  cashierConfirmedAt: string | null;
}

export interface CashBoxLedgerEntry {
  id: string;
  entryDate: string;
  entryType: CashLedgerEntryType;
  direction: 'in' | 'out';
  amount: number;
  runningBalance: number;
  category: string | null;
  description: string | null;
  proofUrl: string | null;
  paymentId: string | null;
  orderId: string | null;
  turnoverId: string | null;
  expenseId: string | null;
  ownerExpenseStatus: CashExpenseOwnerStatus | null;
  status: 'confirmed' | 'voided';
  recordedByName: string;
  verifiedByName: string | null;
  verifiedAt: string | null;
}

export interface CashBoxTurnover {
  id: string;
  amount: number;
  destination: string;
  proofUrl: string | null;
  notes: string | null;
  coveredPaymentIds: string[];
  status: CashTurnoverStatus;
  submittedByName: string;
  submittedAt: string;
  confirmedByName: string | null;
  confirmedAt: string | null;
  rejectionReason: string | null;
}

export interface CashBoxCount {
  id: string;
  countedAt: string;
  expectedBalance: number;
  actualBalance: number;
  variance: number;
  notes: string | null;
  countedByName: string;
  ownerAcknowledgedByName: string | null;
  ownerAcknowledgedAt: string | null;
}

export interface CashBoxOverview {
  cashOnHand: number;
  todayCashIn: number;
  todayCashOut: number;
  pendingWalkInCount: number;
  pendingWalkInTotal: number;
  heldPaymentsCount: number;
  heldPaymentsTotal: number;
  pendingTurnoverCount: number;
  pendingTurnoverTotal: number;
  pendingExpenseApprovalCount: number;
  pendingWalkInPayments: CashBoxWalkInPayment[];
  heldPayments: CashBoxWalkInPayment[];
  ledgerEntries: CashBoxLedgerEntry[];
  turnovers: CashBoxTurnover[];
  counts: CashBoxCount[];
  lastCount: CashBoxCount | null;
}
