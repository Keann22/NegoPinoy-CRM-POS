'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  InboundPackageSummary,
  InnerBoxScanResult,
  UnboxBindablePo,
  UnboxManifest,
  UnboxWarehouseOption,
} from '@/types';
import {
  addUnlinkedProductApi,
  fetchUnboxOverviewApi,
  lookupOrStartBagApi,
  matchOpenPosForProductApi,
  postUnboxRaw,
  receiveOntoOpenPoApi,
  receiveSplitBagItemApi,
  scanOuterStickerApi,
  searchBindablePosApi,
  searchProductsApi,
} from './pddUnboxApi';

export interface InnerScanBanner {
  tone: 'green' | 'blue' | 'amber';
  message: string;
  checking?: boolean; // the box # was read and is being looked up (shows a spinner)
  /** Box numbers read off the sticker that no open PO has yet: each gets a Link button. */
  unlinkedCodes?: string[];
}

/** "Read as X → " prefix when the camera's code was matched to a slightly different box #. */
const readAs = (r: InnerBoxScanResult) =>
  r.matchedFrom ? `Read as ${r.matchedFrom} → matched box ${r.chinaTrackingNo}. ` : '';

export function usePddUnbox() {
  const [packages, setPackages] = useState<InboundPackageSummary[]>([]);
  const [warehouses, setWarehouses] = useState<UnboxWarehouseOption[]>([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  const [bindablePos, setBindablePos] = useState<UnboxBindablePo[]>([]);
  const [manifest, setManifest] = useState<UnboxManifest | null>(null);
  const [isManagement, setIsManagement] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusedParcelId, setFocusedParcelId] = useState<string | null>(null);
  const [lastInnerScanBanner, setLastInnerScanBanner] = useState<InnerScanBanner | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchUnboxOverviewApi();
      setPackages(data.packages || []);
      const whs: UnboxWarehouseOption[] = data.warehouses || [];
      setWarehouses(whs);
      setSelectedWarehouseId((prev) => {
        if (prev && whs.some((w) => w.id === prev)) return prev;
        // Owners unbox Pinduoduo bags at home (4A = UNIT2) before Al brings them to 3C.
        return whs.find((w) => w.code === 'UNIT2')?.id || whs[0]?.id || '';
      });
      setBindablePos(data.bindablePos || []);
      setIsManagement(Boolean(data.isManagement));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load unbox overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const openBag = useCallback(
    async (trackingNo: string, warehouseId?: string | null) => {
      setBusy(true);
      setError(null);
      if (manifest?.package.phTrackingNo && manifest.package.phTrackingNo !== trackingNo.trim()) {
        setFocusedParcelId(null);
        setLastInnerScanBanner(null);
      }
      try {
        const nextManifest = (await lookupOrStartBagApi(
          trackingNo,
          warehouseId || selectedWarehouseId || null
        )) as UnboxManifest;
        setManifest(nextManifest);
        return nextManifest;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Failed to open bag';
        setError(msg);
        throw new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    [manifest?.package.phTrackingNo, selectedWarehouseId]
  );

  // A box scan skips the bag list reload: the list is hidden while a bag is open.
  const refreshActiveBag = useCallback(async (skipOverview = false) => {
    if (!manifest?.package.phTrackingNo) return;
    await openBag(manifest.package.phTrackingNo, manifest.package.warehouseId || selectedWarehouseId);
    if (!skipOverview) await loadOverview();
  }, [manifest, openBag, loadOverview, selectedWarehouseId]);

  const bindParcel = useCallback(
    async (input: { trackingOrOrder?: string | null; poId?: string | null; labelPhotoPath?: string | null }) => {
      if (!manifest?.package.id) throw new Error('No active bag');
      setBusy(true);
      try {
        const result = await postUnboxRaw(
          { action: 'bind_parcel', packageId: manifest.package.id, ...input },
          'Failed to bind parcel'
        );
        await refreshActiveBag();
        return result;
      } finally {
        setBusy(false);
      }
    },
    [manifest, refreshActiveBag]
  );

  const reconcileItem = useCallback(
    async (input: {
      parcelItemId: string;
      receivedQty: number;
      damagedQty?: number;
      wrongItemQty?: number;
      isSplitWaiting?: boolean;
      photoPaths?: string[] | null;
      notes?: string | null;
      variantCounts?: { productId: string; qty: number }[];
    }) => {
      setBusy(true);
      try {
        const result = await postUnboxRaw(
          {
            action: 'reconcile_item',
            // The bag's own warehouse (4A, or 3C after the handoff) wins over the picker.
            warehouseId: manifest?.package.warehouseId || selectedWarehouseId || null,
            ...input,
          },
          'Failed to save item check'
        );
        await refreshActiveBag();
        return result;
      } finally {
        setBusy(false);
      }
    },
    [manifest, refreshActiveBag, selectedWarehouseId]
  );

  const completeBag = useCallback(
    async (notes?: string | null) => {
      if (!manifest?.package.id) throw new Error('No active bag');
      setBusy(true);
      try {
        const result = await postUnboxRaw<{ status: string; missing_parcels_count: number; short_lines_count?: number }>(
          { action: 'complete_package', packageId: manifest.package.id, notes: notes || null },
          'Failed to complete bag'
        );
        await refreshActiveBag();
        return result;
      } finally {
        setBusy(false);
      }
    },
    [manifest, refreshActiveBag]
  );

  const saveOuterPhoto = useCallback(
    async (outerPhotoPath: string) => {
      if (!manifest?.package.id) return;
      await postUnboxRaw(
        { action: 'update_outer_photo', packageId: manifest.package.id, outerPhotoPath },
        'Failed to save photo'
      ).catch(() => null);
      await refreshActiveBag();
    },
    [manifest, refreshActiveBag]
  );

  const transferBagTo3c = useCallback(
    async (packageId: string) => {
      setBusy(true);
      setError(null);
      try {
        const result = await postUnboxRaw<{
          package_id: string;
          transfer_id: string | null;
          total_pieces: number;
          bag_pieces?: number;
          item_count: number;
          warehouse_id?: string | null;
        }>({ action: 'transfer_to_3c', packageId }, 'Failed to transfer bag to 3C');
        await loadOverview();
        if (manifest?.package.id === packageId) {
          await openBag(manifest.package.phTrackingNo, result.warehouse_id || null);
        }
        return result;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Failed to transfer bag to 3C';
        setError(msg);
        throw new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    [loadOverview, manifest, openBag]
  );

  const searchPos = useCallback(async (q: string): Promise<UnboxBindablePo[]> => {
    const list = (await searchBindablePosApi(q)) as UnboxBindablePo[];
    setBindablePos(list);
    return list;
  }, []);

  const scanInnerParcel = useCallback(
    async (chinaTrackingNo: string): Promise<InnerBoxScanResult> => {
      if (!manifest?.package.id) throw new Error('No active bag');
      setBusy(true);
      setError(null);
      // Show at once that the camera read the box, so nobody scans it again while it's looked up.
      setLastInnerScanBanner({ tone: 'blue', checking: true, message: `Read ${chinaTrackingNo.trim()} · checking box…` });
      try {
        const result = await postUnboxRaw<InnerBoxScanResult>(
          { action: 'scan_inner_parcel', packageId: manifest.package.id, chinaTrackingNo },
          'Failed to scan inner China box'
        );
        const found = result.outcome === 'in_bag' || result.outcome === 'auto_bound';
        setLastInnerScanBanner(
          result.outcome === 'in_bag'
            ? { tone: 'green', message: `${readAs(result)}Matched in this bag (${result.chinaTrackingNo}) — ready to count below.` }
            : result.outcome === 'auto_bound'
              ? { tone: 'blue', message: `${readAs(result)}Auto-linked open PO (${result.chinaTrackingNo}) into this bag — ready to count below.` }
              : { tone: 'amber', message: `Camera read "${result.chinaTrackingNo}": no open PO has this box #. Check the number matches the label, then pick the order below or log it as an Extra / Unexpected Box.` }
        );
        if (found) {
          await refreshActiveBag(true);
          setFocusedParcelId(result.parcelId);
        }
        return result;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Failed to scan inner China box';
        setLastInnerScanBanner(null);
        setError(msg);
        throw new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    [manifest?.package.id, refreshActiveBag]
  );

  const logExtraParcel = useCallback(
    async (input: { chinaTrackingNo: string; labelPhotoPath?: string | null; notes?: string | null }) => {
      if (!manifest?.package.id) throw new Error('No active bag');
      setBusy(true);
      setError(null);
      try {
        const result = await postUnboxRaw<{ parcelId: string; chinaTrackingNo: string; isExtraUnlinked: boolean }>(
          { action: 'log_extra_parcel', packageId: manifest.package.id, ...input },
          'Failed to log extra box'
        );
        await refreshActiveBag();
        setFocusedParcelId(result.parcelId);
        setLastInnerScanBanner({
          tone: 'amber',
          message: `Logged Extra / Unlinked Box (${result.chinaTrackingNo}). No stock was added until matched to a PO.`,
        });
        return result;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Failed to log extra box';
        setError(msg);
        throw new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    [manifest?.package.id, refreshActiveBag]
  );

  const searchProducts = useCallback((q: string) => searchProductsApi(q), []);

  const matchOpenPosForProduct = useCallback(
    (productId: string, excludePoItemIds: string[]) =>
      matchOpenPosForProductApi(productId, excludePoItemIds),
    []
  );

  const runBusy = useCallback(async <T>(fn: () => Promise<T>, fallbackMsg: string): Promise<T> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : fallbackMsg;
      setError(msg);
      throw new Error(msg);
    } finally {
      setBusy(false);
    }
  }, []);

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
    [manifest?.package.id, manifest?.package.warehouseId, refreshActiveBag, runBusy, selectedWarehouseId]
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
    [manifest?.package.id, manifest?.package.warehouseId, refreshActiveBag, runBusy, selectedWarehouseId]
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
    [manifest?.package.id, manifest?.package.warehouseId, refreshActiveBag, runBusy, selectedWarehouseId]
  );

  const scanOuterSticker = useCallback(
    (imageBase64: string) =>
      runBusy(async () => {
        if (!manifest?.package.id) throw new Error('No active bag');
        const res = await scanOuterStickerApi(manifest.package.id, imageBase64);
        await refreshActiveBag();
        const totalInBag = res.linkedCount + res.alreadyInBagCount;
        const unknown = res.unknownCodes || [];
        const unknownNote = unknown.length ? ` ${unknown.length} box number(s) on the sticker aren't linked to an order yet:` : '';
        setLastInnerScanBanner({
          tone: res.linkedCount > 0 ? 'green' : totalInBag > 0 ? 'blue' : 'amber',
          message: (res.linkedCount > 0
              ? `Sticker loaded ${res.linkedCount} China box(es) into this bag. Scan each box to confirm it.`
              : totalInBag > 0
                ? `Sticker matched ${totalInBag} box(es) already in this bag.`
                : 'Sticker saved, but none of its box numbers match an open order.') + unknownNote,
          unlinkedCodes: unknown,
        });
        return res;
      }, 'Failed to read outer bag sticker'),
    [manifest?.package.id, refreshActiveBag, runBusy]
  );

  return {
    packages,
    warehouses,
    selectedWarehouseId,
    setSelectedWarehouseId,
    bindablePos,
    manifest,
    setManifest,
    isManagement,
    loading,
    busy,
    error,
    focusedParcelId,
    setFocusedParcelId,
    lastInnerScanBanner,
    setLastInnerScanBanner,
    loadOverview,
    openBag,
    bindParcel,
    reconcileItem,
    completeBag,
    transferBagTo3c,
    saveOuterPhoto,
    scanInnerParcel,
    logExtraParcel,
    searchPos,
    searchProducts,
    matchOpenPosForProduct,
    addUnlinkedProduct,
    receiveSplitBagItem,
    receiveOntoOpenPo,
    scanOuterSticker,
  };
}
