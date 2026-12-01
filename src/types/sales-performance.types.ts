/**
 * sales-performance.types.ts
 * Centralized types for the Owner-only Sales AI Transition & Performance Scorecard.
 */

export type ReceivableHealthBand = 'green' | 'amber' | 'red';

export type ReceivableBucket = 'unshipped_layaway' | 'delivered_installment';

export interface ReceivableHealthSummary {
  totalOrders: number;
  totalAmount: number;
  greenCount: number;
  amberCount: number;
  redCount: number;
  greenAmount: number;
  amberAmount: number;
  redAmount: number;
  /** Percentage of receivable peso balance currently in the Green band (0-100), or null if ₱0. */
  healthPct: number | null;
}

export interface SalesIncentiveEstimate {
  salesIncentiveEstimate: number;
  bigItemsIncentiveEstimate: number;
  perfumeKitBonusEstimate: number;
  totalEstimate: number;
}

export interface SalesAgentScorecardRow {
  personKey: string;
  name: string;
  roles: string[];
  // 1. Volume, Big Items & Current Incentive Reference
  ordersCreated: number;
  shippedOrders: number;
  shippedSales: number;
  avgOrderValue: number;
  bigItemsShippedAmount: number;
  bigItemsQty: number;
  perfumeKitQty: number;
  incentiveEstimate: SalesIncentiveEstimate;
  cancelOrRtsCount: number;
  cancelOrRtsRate: number | null;
  // 2. Receivables & Hulugan Health
  newHuluganCount: number;
  newHuluganAmount: number;
  unshippedReceivables: ReceivableHealthSummary;
  deliveredInstallments: ReceivableHealthSummary;
  collectionsInPeriod: number;
  layawayCohortCount: number;
  layawayCompletedCount: number;
  layawayCompletionRate: number | null;
  // 3. Customer Retention (Suki)
  uniqueBuyers: number;
  repeatOrdersCount: number;
  repeatOrderRate: number | null;
  finishedLayawayBuyers: number;
  finishedLayawayReordered: number;
  postLayawayReorderRate: number | null;
  // 4. Chat Handover & Task Responsiveness
  transferredChats: number;
  unansweredChatsOpen: number;
  unansweredChats24h: number;
  medianChatReplyMins: number | null;
  tasksAssigned: number;
  tasksCompleted: number;
  tasksLate: number;
  medianTaskDoneHours: number | null;
}

export interface OverdueReceivableItem {
  orderId: string;
  shortId: string;
  customerId: string;
  customerName: string;
  personKey: string;
  agentName: string;
  paymentMethod: string;
  bucket: ReceivableBucket;
  band: 'amber' | 'red';
  balanceDue: number;
  daysOverdueOrSilent: number;
  nextDueDate: string | null;
  lastPaymentDate: string | null;
  orderStatus: string;
}

export interface UnansweredTransferChatItem {
  psid: string;
  customerId: string | null;
  customerName: string;
  personKey: string | null;
  assignedAgentName: string | null;
  transferReason: string;
  transferAt: string;
  hoursWaiting: number;
  windowExpired24h: boolean;
  lastCustomerSnippet: string;
}

export interface ReadyToRepitchCustomerItem {
  customerId: string;
  customerName: string;
  psid: string | null;
  personKey: string;
  agentName: string;
  completedOrderId: string;
  completedOrderShortId: string;
  completedAt: string;
  completedAmount: number;
  daysSinceFinished: number;
}

export interface SalesPerformanceTeamSummary {
  shippedSales: number;
  shippedOrders: number;
  bigItemsShippedAmount: number;
  estimatedTotalIncentive: number;
  unshippedReceivables: ReceivableHealthSummary;
  deliveredInstallments: ReceivableHealthSummary;
  collectionsInPeriod: number;
  repeatOrderRate: number | null;
  postLayawayReorderRate: number | null;
  readyToRepitchCount: number;
  transferredChats: number;
  unansweredChatsOpen: number;
  unansweredChats24h: number;
  medianChatReplyMins: number | null;
  tasksAssigned: number;
  tasksCompleted: number;
  tasksLate: number;
}

export interface UnassignedChatSummary {
  transferredChats: number;
  unansweredChatsOpen: number;
  unansweredChats24h: number;
  medianChatReplyMins: number | null;
}

export interface SalesPerformanceReportData {
  from: string;
  to: string;
  chatWindowStart: string;
  summary: SalesPerformanceTeamSummary;
  agents: SalesAgentScorecardRow[];
  unassignedChats: UnassignedChatSummary;
  overdueReceivables: OverdueReceivableItem[];
  unansweredTransfers: UnansweredTransferChatItem[];
  readyToRepitch: ReadyToRepitchCustomerItem[];
}
