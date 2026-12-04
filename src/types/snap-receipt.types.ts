/**
 * snap-receipt.types.ts
 * Centralized types for Snap Receipt & Counter-Check.
 */

export type SnapReceiptLineRawStatus = 'recorded' | 'unmatched' | 'not_in_list' | 'not_product';

export type SnapReceiptLineCheckStatus =
  | 'matched'
  | 'short'
  | 'over'
  | 'pending'
  | 'removed'
  | 'unmatched'
  | 'not_in_list'
  | 'not_product';

export type SnapReceiptOverallStatus = 'mismatch' | 'waiting' | 'complete' | 'verified';

export type SnapReceiptVariantSplit = {
  productId: string;
  productName: string;
  expectedQty: number;
  receivedQty: number;
};

export type SnapReceiptReceiveEvent = {
  movementId: string;
  qty: number;
  at: string;
  by: string | null;
  reason: string | null;
};

export type SnapReceiptOtherPoHint = {
  qty: number;
  at: string;
  by: string | null;
  poId: string | null;
};

export type SnapReceiptCounterCheckLine = {
  id: string;
  photoId: string | null;
  rawText: string | null;
  description: string;
  code: string | null;
  boughtQty: number;
  unitCost: number;
  lineTotal: number;
  lineStatus: SnapReceiptLineRawStatus;
  matchedBy: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  productId: string | null;
  productName: string | null;
  poId: string | null;
  receivedQty: number;
  diff: number | null;
  checkStatus: SnapReceiptLineCheckStatus;
  variantSplits: SnapReceiptVariantSplit[];
  receiveEvents: SnapReceiptReceiveEvent[];
  otherPoHint: SnapReceiptOtherPoHint | null;
  cancelledAfterPartial: boolean;
};

export type SnapReceiptCheckSummary = {
  totalLines: number;
  activeLines: number;
  exactMatch: number;
  mismatched: number;
  shortCount: number;
  overCount: number;
  pending: number;
  unmatched: number;
  notInList: number;
  removed: number;
  totalBoughtQty: number;
  totalReceivedQty: number;
  totalBoughtCost: number;
  overallStatus: SnapReceiptOverallStatus;
};

export type SnapReceiptPhotoMeta = {
  id: string;
  status: string;
  error: string | null;
};

export type SnapReceiptPhotoSigned = SnapReceiptPhotoMeta & {
  signedUrl: string | null;
};

export type SnapReceiptCounterCheckItem = {
  id: string;
  createdAt: string;
  createdBy: string | null;
  supplierId: string | null;
  supplierName: string | null;
  checkedAt: string | null;
  checkedByName: string | null;
  checkNote: string | null;
  photos: SnapReceiptPhotoMeta[];
  lines: SnapReceiptCounterCheckLine[];
  summary: SnapReceiptCheckSummary;
};

export type SnapReceiptDaysOption = '7' | '14' | '30' | '90' | 'all';

export type DeliverySlipDaysOption = '3' | '7' | '14' | '30';

export type DeliverySlipLineStatus =
  | 'matched'
  | 'short'
  | 'over'
  | 'pending'
  | 'removed'
  | 'unmatched'
  | 'not_in_list';

export type DeliverySlipVariantSplit = {
  productName: string;
  receivedQty: number;
};

export type DeliverySlipLine = {
  id: string;
  description: string;
  matchedProductName: string | null;
  qty: number;
  receivedQty: number;
  status: DeliverySlipLineStatus;
  variantSplits: DeliverySlipVariantSplit[];
  /** "Removed" line whose goods came in on another delivery: not re-matchable by staff. */
  receivedElsewhere?: boolean;
};

export type DeliverySlipIgnoredLine = {
  id: string;
  description: string;
  qty: number;
};

export type DeliverySlipItem = {
  id: string;
  slipNumber: number;
  slipLabel: string;
  createdAt: string;
  dayKey: string;
  totalItems: number;
  totalQty: number;
  totalReceivedQty: number;
  matchedCount: number;
  pendingCount: number;
  shortCount: number;
  unmatchedCount: number;
  notInListCount: number;
  lines: DeliverySlipLine[];
  ignoredLines?: DeliverySlipIgnoredLine[];
};

export type DeliverySlipSuggestion = {
  productId: string;
  productName: string;
  isParent: boolean;
  onBuyList: boolean;
};
