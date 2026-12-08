/**
 * inventory-guardian.types.ts
 *
 * Types for the Agentic AI Physical Inventory Guardian and Monitoring System.
 */

export type InventoryAnomalyType =
  | 'unrecorded_purchase'   // stock_level < 0 with fulfilled orders (goods arrived & sold, unrecorded)
  | 'picker_shortage'       // picker reported out of stock on floor
  | 'uncosted_receipt'      // items received at 0 cost
  | 'borrowed_debt'         // items borrowed to fulfill an order needing replenishment
  | 'stale_reservation';    // orders holding stock for prolonged period

export interface InventoryAnomaly {
  id: string;
  productId: string;
  productName: string;
  sku?: string | null;
  currentStock: number;
  unfulfilledOrdersCount: number;
  unfulfilledQty: number;
  type: InventoryAnomalyType;
  severity: 'high' | 'medium' | 'low';
  title: string;
  description: string;
  recommendation: string;
  detectedAt: string;
  details?: {
    lastMovementDate?: string | null;
    shippedWithoutPurchaseQty?: number;
    pickerReportedQty?: number;
    reportedByName?: string | null;
    orderId?: string | null;
  };
  memoryContext?: {
    lastVerifiedCount?: number | null;
    lastVerifiedAt?: string | null;
    lastVerifiedBy?: string | null;
    expectedShelfCount?: number | null;
    repeatDiscrepancyCount?: number;
    hasMemoryConflict?: boolean;
  };
}

export interface InventoryGuardianMemoryEntry {
  id: string;
  productId: string;
  actionType: 'physical_count_audit' | 'purchase_backfill' | 'borrow_tagged' | 'anomaly_dismissed' | 'anomaly_notified';
  physicalCount?: number | null;
  systemStockBefore?: number | null;
  systemStockAfter?: number | null;
  discrepancy?: number | null;
  activeOrdersCount?: number | null;
  actorName?: string | null;
  notes?: string | null;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface PhysicalCountCorrectionPayload {
  productId: string;
  physicalShelfCount: number;
  notes?: string;
  actorName?: string;
  actorId?: string;
}

export interface BackfillPurchasePayload {
  productId: string;
  quantity: number;
  unitCost: number;
  supplierName?: string;
  purchaseDate?: string;
  actorName?: string;
  actorId?: string;
}

export interface BorrowStockPayload {
  productId: string;
  quantity: number;
  orderId?: string;
  notes?: string;
  actorName?: string;
  actorId?: string;
}

export interface CompletedDailyAuditItem {
  id: string;
  productId: string;
  productName: string;
  actorName: string;
  actionType: string;
  physicalCount?: number | null;
  systemStockBefore?: number | null;
  systemStockAfter?: number | null;
  discrepancy?: number | null;
  timestamp: string;
}

export interface GuardianDailyProgress {
  baseTarget: number;
  carryOver: number;
  target: number;
  completedToday: number;
  remainingToday: number;
  isGoalMet: boolean;
  isRestDay?: boolean;
  completedItems: CompletedDailyAuditItem[];
  totalBacklogCount: number;
  assignedStaffName?: string;
  teamCompletedToday?: number;
  allAuditedProductIdsToday?: string[];
  /** Shelf counts today (recorded purchases left out): the base for accuracy. */
  countedToday?: number;
  matchedToday?: number;
  accuracyRateToday?: number;
}

/** Single verified inventory count item with match/discrepancy details. */
export interface InventoryCountProgressItem {
  id: string;
  productId: string;
  productName: string;
  sku: string | null;
  variantName?: string | null;
  physicalCount: number;
  systemStockBefore: number | null;
  systemStockAfter: number | null;
  /** Shelf (unallocated) number shown before the count; null on old rows without the numbers. */
  shelfBefore: number | null;
  /** Count minus shelfBefore (0 = matched the shelf). */
  discrepancy: number;
  actorName: string;
  actorId?: string | null;
  createdAt: string;
  notes?: string | null;
  actionType: string;
}

/** Aggregated daily counting accuracy metric for historical progress tracking. */
export interface InventoryCountDailyStat {
  date: string;
  totalCounted: number;
  matchedCount: number;
  diffCount: number;
  accuracyRate: number;
}

/** Breakdown of count accuracy by staff member. */
export interface StaffCountAccuracy {
  staffName: string;
  totalCounted: number;
  matchedCount: number;
  accuracyRate: number;
}

/** Full summary of inventory counting effort and progress. */
export interface InventoryCountProgressSummary {
  today: {
    date: string;
    totalCounted: number;
    matchedCount: number;
    discrepancyCount: number;
    accuracyRate: number;
  };
  staffBreakdown: StaffCountAccuracy[];
  recentItems: InventoryCountProgressItem[];
  history: InventoryCountDailyStat[];
}

/** Picker shelf guard: unallocated stock (both units) and Unit 2 reserve for one product. */
export interface PickerShelfInfo {
  unallocated: number;
  unit2: number;
}

/** Another open order that still needs a product (picker: give the pieces to the order they can finish). */
export interface WaitingOrder {
  orderId: string;
  customerName: string;
  need: number;
  status: string;
  createdAt: string;
}

/** An owner's request for Jas to count a product (sticky pop-up until counted). */
export interface RecountRequest {
  id: string;
  batchId: string;
  productId: string;
  productName: string;
  sku: string | null;
  message: string;
  requestedByName: string | null;
  createdAt: string;
}

/** A recount line on the Pabilang page: open, or already counted (Jas's own counts, never the system's). */
export interface RecountPageRow extends RecountRequest {
  status: 'open' | 'done';
  countedUnit1: number | null;
  countedUnit2: number | null;
  systemBefore?: number | null;
  doneByName: string | null;
  doneAt: string | null;
  dueDate: string | null;
}

/**
 * A picker count higher than the shelf number, held for the owners instead of
 * added (owner 2026-11-12). No supplier or cost.
 */
export type HeldCountStatus = 'open' | 'purchase_recorded' | 'approved' | 'dismissed';

export interface HeldPickerCount {
  id: string;
  productId: string;
  productName: string;
  pickerName: string;
  counted: number;
  systemHad: number;
  extra: number;
  countedAt: string;
  status: HeldCountStatus;
  resolvedBy: string | null;
  resolvedAt: string | null;
  order: { id: string; shortId: string; status: string } | null;
  /** Purchases of this product recorded after the count. */
  purchasesSince: { at: string; qty: number; received: number }[];
  shelfNow: number | null;
}

/** An open held count, shown on the matching Receiving line. */
export interface OpenHeldCount {
  id: string;
  at: string;
  extra: number;
  byName: string;
  orderId: string | null;
}

export type CountSourceKind = 'Guardian' | 'Picker' | 'Procurement' | 'Pabilang' | 'Other';

export interface IrregularRapidSessionItem {
  id: string;
  productId: string;
  productName: string;
  physicalCount: number;
  shelfBefore: number | null;
  discrepancy: number;
  createdAt: string;
  gapSecFromPrev: number | null;
}

/** Owner review of a flag: looked at it, or sent the product to Recount. */
export interface IrregularFlagReview {
  outcome: 'reviewed' | 'recount';
  byName: string;
  at: string;
}

export interface IrregularRapidSession {
  id: string;
  staffName: string;
  date: string;
  startTime: string;
  endTime: string;
  durationSec: number;
  itemCount: number;
  zeroCount: number;
  under10sCount: number;
  avgSecPerItem: number;
  zeroedStockCount: number;
  items: IrregularRapidSessionItem[];
  reviewed: IrregularFlagReview | null;
}

export type IrregularConflictKind = 'owner_correction' | 'staff_vs_staff' | 'self_contradiction';
export type IrregularConflictType = 'false_zero' | 'wiped_to_zero' | 'qty_mismatch';

export interface IrregularCountConflict {
  id: string;
  productId: string;
  productName: string;
  sku: string | null;
  currentShelfStock: number | null;
  conflictKind: IrregularConflictKind;
  conflictType: IrregularConflictType;
  hoursApart: number;
  /** Net shelf ledger change between the two counts (picks -, put-backs/receiving +). */
  shelfChangeBetween: number;
  /** First count + shelfChangeBetween: what the second count should have been. */
  expectedCount: number;
  reviewed: IrregularFlagReview | null;
  first: {
    staffName: string;
    source: CountSourceKind;
    count: number;
    createdAt: string;
  };
  second: {
    staffName: string;
    source: CountSourceKind;
    count: number;
    createdAt: string;
  };
}

export interface IrregularSingleCount {
  id: string;
  productId: string;
  productName: string;
  sku: string | null;
  staffName: string;
  source: CountSourceKind;
  kind: 'zeroed_positive' | 'extreme_spike';
  physicalCount: number;
  shelfBefore: number;
  discrepancy: number;
  createdAt: string;
  notes: string | null;
  reviewed: IrregularFlagReview | null;
}

export interface StaffIrregularSummary {
  staffName: string;
  guardianCount: number;
  guardianUnder10sCount: number;
  guardianUnder10sPct: number;
  rapidSessionCount: number;
  conflictCount: number;
  falseZeroCount: number;
  wipedToZeroCount: number;
  singleFlagCount: number;
}

export interface IrregularCountMonitorReport {
  days: number;
  generatedAt: string;
  totals: {
    rapidSessions: number;
    conflicts: number;
    suspiciousSingles: number;
    /** Open (not yet reviewed) flags only. */
    totalFlags: number;
    recent48hFlags: number;
    reviewedFlags: number;
  };
  staffSummaries: StaffIrregularSummary[];
  rapidSessions: IrregularRapidSession[];
  conflicts: IrregularCountConflict[];
  suspiciousSingles: IrregularSingleCount[];
}
