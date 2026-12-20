export type OnlinePlatform = 'Pinduoduo' | 'Shopee';

export type TrackingKind = 'pdd_order' | 'shopee_order' | 'ph_waybill' | 'china_express' | 'unknown';

export interface TrackingClassification {
  kind: TrackingKind;
  normalized: string;
  courier: string | null;
  label: string;
}

export type InboundPackageStatus =
  | 'in_transit'
  | 'delivered'
  | 'unboxing'
  | 'completed'
  | 'discrepancy';

export type InboundParcelStatus =
  | 'expected'
  | 'in_bag'
  | 'unboxed'
  | 'partial_split'
  | 'missing_from_bag'
  | 'discrepancy';

export type ParcelItemCondition =
  | 'pending'
  | 'exact_match'
  | 'short'
  | 'over'
  | 'damaged'
  | 'wrong_item'
  | 'split_waiting';

export type PddClaimType =
  | 'shortage'
  | 'wrong_item'
  | 'damaged'
  | 'missing_from_bag'
  | 'never_arrived';

export type PddFaultParty = 'merchant' | 'consolidator_ph' | 'unknown';

export type PddClaimStatus =
  | 'open'
  | 'submitted_pdd'
  | 'escalated'
  | 'refunded'
  | 'rejected'
  | 'closed';

export type HandoffStatus = 'none' | 'ready_for_3c' | 'transferred_to_3c';

export interface InboundPackageSummary {
  id: string;
  phTrackingNo: string;
  courier: string;
  platform?: OnlinePlatform;
  status: InboundPackageStatus;
  warehouseId: string | null;
  warehouseCode: string | null;
  handoffStatus: HandoffStatus;
  transferredTo3cAt: string | null;
  transferredTo3cByName: string | null;
  deliveredAt: string | null;
  unboxedAt: string | null;
  unboxedByName: string | null;
  completedAt: string | null;
  parcelCount: number;
  pendingCount: number;
  verifiedCount: number;
  discrepancyCount: number;
  goodPiecesCount: number;
  handoffItems: { productName: string; variantName: string | null; qty: number }[];
}

export interface UnboxVariantOption {
  id: string;
  label: string;
}

export interface UnboxParcelItem {
  id: string;
  parcelId: string;
  poItemId: string | null;
  productId: string;
  productName: string;
  variantName: string | null;
  sku: string | null;
  imageUrl: string | null;
  expectedQty: number | null;
  blindCount: boolean;
  receivedQty: number;
  damagedQty: number;
  wrongItemQty: number;
  condition: ParcelItemCondition;
  isSplitWaiting: boolean;
  unboxPhotoPaths: string[];
  unboxPhotoUrls: string[];
  notes: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  unitCost: number | null;
  hasVariants: boolean;
  variants: UnboxVariantOption[] | null;
  pickerCount: { at: string; unit1: number | null; byName: string | null } | null;
  reservedFor: { orderNumber: string; customerName: string } | null;
}

export interface UnboxSampleInfo {
  reviewId: string;
  platform: OnlinePlatform;
  title: string;
  spec: string | null;
  thumbUrl: string | null;
  qty: number;
  statusText: string | null;
  platformOrderNo: string | null;
  unitPriceCny: number | null;
  unitPricePhp: number | null;
}

export interface UnboxParcel {
  id: string;
  poId: string | null;
  chinaTrackingNo: string | null;
  platform: string;
  platformOrderNo: string | null;
  supplierName: string | null;
  status: InboundParcelStatus;
  labelPhotoPath: string | null;
  labelPhotoUrl?: string | null;
  scannedAt: string | null;
  isExtraUnlinked?: boolean;
  extraNotes?: string | null;
  sampleInfo?: UnboxSampleInfo | null;
  items: UnboxParcelItem[];
}

export interface InnerBoxScanResult {
  outcome: 'in_bag' | 'auto_bound' | 'not_found';
  parcelId: string | null;
  poId: string | null;
  chinaTrackingNo: string;
  /** What the camera read, when it was matched to a slightly different known box #. */
  matchedFrom?: string | null;
  isSample?: boolean;
  sampleTitle?: string | null;
  unencodedMatch?: (UnboxSampleInfo & { chinaTrackingNo: string }) | null;
}

export interface UnboxManifest {
  package: {
    id: string;
    phTrackingNo: string;
    courier: string;
    platform?: OnlinePlatform;
    status: InboundPackageStatus;
    warehouseId: string | null;
    warehouseCode: string | null;
    handoffStatus: HandoffStatus;
    transferredTo3cAt: string | null;
    transferredTo3cByName: string | null;
    outerPhotoPath: string | null;
    outerPhotoUrl: string | null;
    deliveredAt: string | null;
    unboxedByName: string | null;
    unboxedAt: string | null;
    completedAt: string | null;
    notes: string | null;
  };
  isNewUnlinked: boolean;
  parcels: UnboxParcel[];
}

export interface UnboxBindablePo {
  poId: string;
  createdAt: string;
  platform?: OnlinePlatform;
  trackingNo: string | null;
  platformOrderNo: string | null;
  supplierName: string | null;
  itemsSummary: string;
  openQty: number;
}

export interface UnboxLikelyOrder extends UnboxBindablePo {
  matchKind: 'sibling_prefix' | 'partial_split' | 'missing_box';
  matchedPrefix?: string | null;
  siblingBoxNo?: string | null;
  inCurrentBagParcelId?: string | null;
  inCurrentBagPending?: boolean;
  alreadyReceivedQty?: number;
}

export interface UnboxSearchProduct {
  id: string;
  name: string;
  variantName: string | null;
  sku: string | null;
  imageUrl: string | null;
}

export interface UnboxOpenPoMatch {
  poId: string;
  poItemId: string;
  productId: string;
  expectedQty: number;
  receivedQty: number;
  remainingQty: number;
  trackingNo: string | null;
  platformOrderNo: string | null;
  createdAt: string;
}

export interface UnboxWarehouseOption {
  id: string;
  code: string;
  name: string;
  label: string;
  isFulfillmentHub: boolean;
}

export interface PddDisputeClaim {
  id: string;
  platform?: OnlinePlatform;
  orderIssueId: string | null;
  poId: string | null;
  poItemId: string | null;
  parcelId: string | null;
  parcelItemId: string | null;
  packageId: string | null;
  productId: string | null;
  productName: string;
  variantName: string | null;
  sku: string | null;
  productImageUrl: string | null;
  supplierName: string | null;
  platformOrderNo: string | null;
  chinaTrackingNo: string | null;
  phTrackingNo: string | null;
  claimType: PddClaimType;
  faultParty: PddFaultParty;
  expectedQty: number;
  receivedQty: number;
  shortageQty: number;
  affectedQty: number;
  estimatedLossPhp: number;
  refundedAmountPhp: number;
  proofPhotoPaths: string[];
  proofPhotoUrls: string[];
  deliveredAt: string | null;
  disputeDeadlineAt: string;
  status: PddClaimStatus;
  disputeNotes: string | null;
  createdByName: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface PddDisputeKpis {
  openCount: number;
  phpAtRisk: number;
  urgentUnder48hCount: number;
  phpRecovered: number;
}

export type AgingRadarTab =
  | 'all_open'
  | 'overdue_eta'
  | 'no_tracking_3d'
  | 'partial_split_waiting'
  | 'in_ph_bag_pending'
  | 'on_track'
  /** Filter, not a bucket: PDD orders with no China box # yet (extension never saw them). */
  | 'box_missing';

export interface AgingRadarRow {
  poId: string;
  platform?: OnlinePlatform;
  createdAt: string;
  expectedArrival: string | null;
  daysWaiting: number;
  trackingStage: string | null;
  platformOrderNo: string | null;
  trackingNo: string | null;
  chinaTrackingNo: string | null;
  phTrackingNo: string | null;
  chinaTrackingNos: string[];
  phTrackingNos: string[];
  supplierName: string | null;
  itemsSummary: string;
  openQty: number;
  estimatedValuePhp: number;
  tab: Exclude<AgingRadarTab, 'all_open' | 'box_missing'>;
  /** PDD order # known but no China box # saved: open it in Pinduoduo so PDD Sync captures it. */
  boxMissing: boolean;
}

export interface AgingRadarResponse {
  counts: Record<AgingRadarTab, number>;
  rows: AgingRadarRow[];
}

export interface CapturedPddOrder {
  platform?: OnlinePlatform;
  platformOrderNo: string;
  chinaTrackingNos: string[];
  phTrackingNos: string[];
  courier?: string | null;
  statusText?: string | null;
  itemTitle?: string | null;
  isDelivered?: boolean;
  deliveredAt?: string | null;
  orderPlacedAt?: string | null;
  latestEvent?: string | null;
  goodsId?: string | null;
  skuId?: string | null;
  spec?: string | null;
  thumbUrl?: string | null;
  qty?: number | null;
  unitPriceCny?: number | null;
  totalAmountCny?: number | null;
  unitPricePhp?: number | null;
  totalAmountPhp?: number | null;
  traceEvents?: string[];
  isCancelledOrRefunded?: boolean;
}

export interface CapturedConsolidatedBag {
  phTrackingNos: string[];
  chinaTrackingNos: string[];
  platformOrderNos: string[];
  courier?: string | null;
  statusText?: string | null;
  latestEvent?: string | null;
  traceEvents?: string[];
  isDelivered?: boolean;
  deliveredAt?: string | null;
}

export interface PddExtensionSyncResult {
  receivedCount: number;
  matchedPoCount: number;
  linkedPackagesCount: number;
  linkedParcelsCount: number;
  splitBoxesAdded: number;
  statusUpdatedCount: number;
  deliveredCount: number;
  cancelledCount: number;
  autoLearnedLinksCount: number;
  autoFilledPricesCount: number;
  priceReviewsQueued: number;
  unmatchedProductsQueued: number;
  newlyMissingOrdersCount: number;
  pendingMissingOrdersTotal: number;
  fxRate: number;
  consolidatedBagsMatched?: number;
  unmatchedOrders: { platformOrderNo: string; itemTitle: string | null }[];
}

export interface PddPriceCandidate {
  productId: string;
  productName: string;
  variantName: string | null;
  poId: string;
  platform?: OnlinePlatform;
  expectedQty: number;
  unitCostPhp: number;
}

export interface PddPriceReviewRow {
  id: string;
  platform?: OnlinePlatform;
  platformOrderNo: string;
  pddGoodsId: string | null;
  pddSkuId: string;
  pddGoodsName: string | null;
  pddSpec: string | null;
  pddThumbUrl: string | null;
  qty: number;
  unitPriceCny: number | null;
  totalAmountCny: number | null;
  fxRate: number;
  unitPricePhp: number | null;
  poId: string | null;
  poItemId: string | null;
  productId: string | null;
  productName: string | null;
  variantName: string | null;
  productImageUrl: string | null;
  currentCrmPricePhp: number | null;
  kind: 'price_diff' | 'unmatched_product' | 'missing_order';
  status: 'pending' | 'applied' | 'matched' | 'dismissed' | 'sample';
  chinaTrackingNos?: string[];
  phTrackingNos?: string[];
  statusText?: string | null;
  orderPlacedAt?: string | null;
  createdAt: string;
  candidates?: PddPriceCandidate[];
  sampleParcelStatus?: InboundParcelStatus | null;
  sampleScannedAt?: string | null;
  sampleBagPhTrackingNo?: string | null;
}

export interface PddPriceReviewOverview {
  fxRate: number;
  learnedLinksCount: number;
  priceDiffs: PddPriceReviewRow[];
  unmatchedProducts: PddPriceReviewRow[];
  missingOrders: PddPriceReviewRow[];
  sampleOrders: PddPriceReviewRow[];
}
