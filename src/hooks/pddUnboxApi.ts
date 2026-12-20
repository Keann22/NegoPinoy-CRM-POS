import type {
  UnboxBindablePo,
  UnboxLikelyOrder,
  UnboxOpenPoMatch,
  UnboxSampleInfo,
  UnboxSearchProduct,
} from '@/types';

async function postUnboxAction<T>(body: Record<string, unknown>, fallbackMsg: string): Promise<T> {
  const res = await fetch('/api/inventory/pdd/unbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || fallbackMsg);
  return data.result as T;
}

export async function searchProductsApi(q: string): Promise<UnboxSearchProduct[]> {
  const res = await fetch(`/api/inventory/pdd/unbox?searchProduct=${encodeURIComponent(q)}`, {
    cache: 'no-store',
  });
  const data = await res.json();
  if (!res.ok) return [];
  return (data.products || []) as UnboxSearchProduct[];
}

export async function matchOpenPosForProductApi(
  productId: string,
  excludePoItemIds: string[]
): Promise<UnboxOpenPoMatch[]> {
  const qs = new URLSearchParams({
    matchProductId: productId,
    excludePoItemIds: excludePoItemIds.join(','),
  });
  const res = await fetch(`/api/inventory/pdd/unbox?${qs.toString()}`, { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) return [];
  return (data.matches || []) as UnboxOpenPoMatch[];
}

export async function addUnlinkedProductApi(input: {
  packageId: string;
  warehouseId?: string | null;
  chinaTrackingNo?: string | null;
  productId: string;
  qty: number;
  labelPhotoPath?: string | null;
  notes?: string | null;
}) {
  return postUnboxAction<{
    parcelId: string;
    parcelItemId: string;
    productId: string;
    receivedQty: number;
    chinaTrackingNo: string | null;
  }>({ action: 'add_unlinked_product', ...input }, 'Failed to receive product');
}

export async function receiveSplitBagItemApi(input: {
  parcelItemId: string;
  chinaTrackingNo?: string | null;
  qty: number;
  warehouseId?: string | null;
  labelPhotoPath?: string | null;
  notes?: string | null;
}) {
  return postUnboxAction<{
    parcel_id: string;
    parcel_item_id: string;
    received_qty: number;
    expected_qty: number;
    condition: string;
    china_tracking_no: string | null;
  }>({ action: 'receive_split_bag_item', ...input }, 'Failed to add split box to bag item');
}

export async function receiveOntoOpenPoApi(input: {
  packageId: string;
  poItemId: string;
  chinaTrackingNo?: string | null;
  qty: number;
  warehouseId?: string | null;
  labelPhotoPath?: string | null;
  notes?: string | null;
}) {
  return postUnboxAction<{
    parcel_id: string;
    parcel_item_id: string;
    po_id: string;
    po_item_id: string;
    received_qty: number;
    china_tracking_no: string | null;
    condition: string;
  }>({ action: 'receive_onto_open_po', ...input }, 'Failed to receive onto open PO');
}

export async function postUnboxRaw<T>(body: Record<string, unknown>, fallbackMsg: string): Promise<T> {
  return postUnboxAction<T>(body, fallbackMsg);
}

export async function lookupOrStartBagApi(trackingNo: string, warehouseId: string | null) {
  const res = await fetch('/api/inventory/pdd/unbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'lookup_or_start', trackingNo, warehouseId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to open bag');
  return data.manifest;
}

/** Open PDD orders with no China box # yet: the likely owners of an unknown box. */
export async function fetchPosMissingBoxApi(): Promise<UnboxBindablePo[]> {
  const res = await fetch('/api/inventory/pdd/unbox?missingBoxPos=1', { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) return [];
  return (data.missingBoxPos || []) as UnboxBindablePo[];
}

/** Ranked likely orders for an unknown China box (sibling-prefix, partial-split, missing-box). */
export async function fetchLikelyOrdersForBoxApi(
  boxNo: string,
  packageId?: string | null
): Promise<UnboxLikelyOrder[]> {
  const qs = new URLSearchParams({ likelyForBox: boxNo });
  if (packageId) qs.set('packageId', packageId);
  const res = await fetch(`/api/inventory/pdd/unbox?${qs.toString()}`, { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) return [];
  return (data.likelyOrders || []) as UnboxLikelyOrder[];
}

export async function searchBindablePosApi(q: string) {
  const res = await fetch(`/api/inventory/pdd/unbox?searchPo=${encodeURIComponent(q)}`, { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) return [];
  return data.bindablePos || [];
}

export interface OuterStickerScanResult {
  outerPhotoPath: string;
  detectedCodes: string[];
  linkedCount: number;
  alreadyInBagCount: number;
  unmatchedCodes: string[];
  unknownCodes?: string[];
  skippedMessages: string[];
}

export async function scanOuterStickerApi(packageId: string, imageBase64: string) {
  return postUnboxAction<OuterStickerScanResult>(
    { action: 'scan_outer_sticker', packageId, imageBase64 },
    'Failed to read outer bag sticker'
  );
}

export async function attachSampleInBagApi(input: {
  packageId: string;
  reviewId: string;
  chinaTrackingNo?: string | null;
}) {
  return postUnboxAction<{
    parcelId: string;
    chinaTrackingNo: string | null;
    sampleInfo: UnboxSampleInfo;
  }>({ action: 'attach_sample_in_bag', ...input }, 'Failed to add live test sample to bag');
}

export async function markSampleCheckedApi(parcelId: string) {
  return postUnboxAction<{ parcelId: string; status: 'unboxed' }>(
    { action: 'mark_sample_checked', parcelId },
    'Failed to mark sample checked'
  );
}

export async function fetchUnboxOverviewApi() {
  const res = await fetch('/api/inventory/pdd/unbox', { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load unbox overview');
  return data;
}
