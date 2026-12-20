'use client';

import { useCallback } from 'react';
import type { UnboxManifest } from '@/types';
import {
  addUnlinkedProductApi,
  attachSampleInBagApi,
  markSampleCheckedApi,
  receiveOntoOpenPoApi,
  receiveSplitBagItemApi,
} from './pddUnboxApi';
import type { InnerScanBanner } from './pddUnboxBanners';

interface UsePddUnboxMutationsParams {
  manifest: UnboxManifest | null;
  selectedWarehouseId: string;
  refreshActiveBag: (skipOverview?: boolean) => Promise<void>;
  runBusy: <T>(fn: () => Promise<T>, fallbackMsg: string) => Promise<T>;
  setFocusedParcelId: (id: string | null) => void;
  setLastInnerScanBanner: (banner: InnerScanBanner | null) => void;
  setUnencodedMatch: (val: null) => void;
}

export function usePddUnboxMutations({
  manifest,
  selectedWarehouseId,
  refreshActiveBag,
  runBusy,
  setFocusedParcelId,
  setLastInnerScanBanner,
  setUnencodedMatch,
}: UsePddUnboxMutationsParams) {
  const addUnlinkedProduct = useCallback(
    (input: { chinaTrackingNo?: string | null; productId: string; qty: number; labelPhotoPath?: string | null; notes?: string | null }) =>
      runBusy(async () => {
        if (!manifest?.package.id) throw new Error('No active bag');
        const result = await addUnlinkedProductApi({
          packageId: manifest.package.id,
          warehouseId: manifest.package.warehouseId || selectedWarehouseId || null,
          ...input,
        });
        await refreshActiveBag();
        setFocusedParcelId(result.parcelId);
        setLastInnerScanBanner({
          tone: 'green',
          message: `Received ${input.qty} pc(s) directly into bag & stock${result.chinaTrackingNo ? ` (${result.chinaTrackingNo})` : ''}.`,
        });
        return result;
      }, 'Failed to receive product'),
    [manifest?.package.id, manifest?.package.warehouseId, refreshActiveBag, runBusy, selectedWarehouseId, setFocusedParcelId, setLastInnerScanBanner]
  );

  const receiveSplitBagItem = useCallback(
    (input: { parcelItemId: string; chinaTrackingNo?: string | null; qty: number; labelPhotoPath?: string | null; notes?: string | null }) =>
      runBusy(async () => {
        if (!manifest?.package.id) throw new Error('No active bag');
        const result = await receiveSplitBagItemApi({
          warehouseId: manifest.package.warehouseId || selectedWarehouseId || null,
          ...input,
        });
        await refreshActiveBag();
        setFocusedParcelId(result.parcel_id);
        setLastInnerScanBanner({
          tone: 'green',
          message: `Added +${input.qty} split box to bag item (${result.received_qty}/${result.expected_qty} received).`,
        });
        return result;
      }, 'Failed to add split box'),
    [manifest?.package.id, manifest?.package.warehouseId, refreshActiveBag, runBusy, selectedWarehouseId, setFocusedParcelId, setLastInnerScanBanner]
  );

  const receiveOntoOpenPo = useCallback(
    (input: { poItemId: string; chinaTrackingNo?: string | null; qty: number; labelPhotoPath?: string | null; notes?: string | null }) =>
      runBusy(async () => {
        if (!manifest?.package.id) throw new Error('No active bag');
        const result = await receiveOntoOpenPoApi({
          packageId: manifest.package.id,
          warehouseId: manifest.package.warehouseId || selectedWarehouseId || null,
          ...input,
        });
        await refreshActiveBag();
        setFocusedParcelId(result.parcel_id);
        setLastInnerScanBanner({
          tone: 'blue',
          message: `Received +${input.qty} against matching open PO${result.china_tracking_no ? ` (${result.china_tracking_no})` : ''}.`,
        });
        return result;
      }, 'Failed to receive onto open PO'),
    [manifest?.package.id, manifest?.package.warehouseId, refreshActiveBag, runBusy, selectedWarehouseId, setFocusedParcelId, setLastInnerScanBanner]
  );

  const attachSampleInBag = useCallback(
    (input: { reviewId: string; chinaTrackingNo?: string | null }) =>
      runBusy(async () => {
        if (!manifest?.package.id) throw new Error('No active bag');
        const res = await attachSampleInBagApi({ packageId: manifest.package.id, ...input });
        setUnencodedMatch(null);
        await refreshActiveBag(true);
        setFocusedParcelId(res.parcelId);
        setLastInnerScanBanner({
          tone: 'violet',
          message: `Added Live Test Sample: ${res.sampleInfo.title}${res.chinaTrackingNo ? ` (${res.chinaTrackingNo})` : ''} — no stock added.`,
        });
        return res;
      }, 'Failed to add live test sample'),
    [manifest?.package.id, refreshActiveBag, runBusy, setFocusedParcelId, setLastInnerScanBanner, setUnencodedMatch]
  );

  const markSampleChecked = useCallback(
    (parcelId: string) =>
      runBusy(async () => {
        const res = await markSampleCheckedApi(parcelId);
        await refreshActiveBag(true);
        return res;
      }, 'Failed to mark sample checked'),
    [refreshActiveBag, runBusy]
  );

  return {
    addUnlinkedProduct,
    receiveSplitBagItem,
    receiveOntoOpenPo,
    attachSampleInBag,
    markSampleChecked,
  };
}
