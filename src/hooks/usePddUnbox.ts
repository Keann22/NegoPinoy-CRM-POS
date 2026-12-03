'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  InboundPackageSummary,
  InnerBoxScanResult,
  UnboxBindablePo,
  UnboxManifest,
  UnboxSearchProduct,
  UnboxWarehouseOption,
} from '@/types';

export interface InnerScanBanner {
  tone: 'green' | 'blue' | 'amber';
  message: string;
}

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
      const res = await fetch('/api/inventory/pdd/unbox', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load unbox overview');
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
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'lookup_or_start',
            trackingNo,
            warehouseId: warehouseId || selectedWarehouseId || null,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to open bag');
        setManifest(data.manifest);
        return data.manifest as UnboxManifest;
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

  const refreshActiveBag = useCallback(async () => {
    if (!manifest?.package.phTrackingNo) return;
    await openBag(manifest.package.phTrackingNo, manifest.package.warehouseId || selectedWarehouseId);
    await loadOverview();
  }, [manifest, openBag, loadOverview, selectedWarehouseId]);

  const bindParcel = useCallback(
    async (input: { trackingOrOrder?: string | null; poId?: string | null; labelPhotoPath?: string | null }) => {
      if (!manifest?.package.id) throw new Error('No active bag');
      setBusy(true);
      try {
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'bind_parcel',
            packageId: manifest.package.id,
            ...input,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to bind parcel');
        await refreshActiveBag();
        return data.result;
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
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'reconcile_item',
            warehouseId: selectedWarehouseId || manifest?.package.warehouseId || null,
            ...input,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to save item check');
        await refreshActiveBag();
        return data.result;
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
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'complete_package',
            packageId: manifest.package.id,
            notes: notes || null,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to complete bag');
        await refreshActiveBag();
        return data.result as { status: string; missing_parcels_count: number };
      } finally {
        setBusy(false);
      }
    },
    [manifest, refreshActiveBag]
  );

  const saveOuterPhoto = useCallback(
    async (outerPhotoPath: string) => {
      if (!manifest?.package.id) return;
      const res = await fetch('/api/inventory/pdd/unbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_outer_photo',
          packageId: manifest.package.id,
          outerPhotoPath,
        }),
      });
      if (res.ok) await refreshActiveBag();
    },
    [manifest, refreshActiveBag]
  );

  const transferBagTo3c = useCallback(
    async (packageId: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'transfer_to_3c', packageId }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to transfer bag to 3C');
        await loadOverview();
        if (manifest?.package.id === packageId) {
          await openBag(manifest.package.phTrackingNo, data.result?.warehouse_id || null);
        }
        return data.result as { package_id: string; transfer_id: string | null; total_pieces: number; item_count: number };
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
    const res = await fetch(`/api/inventory/pdd/unbox?searchPo=${encodeURIComponent(q)}`, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) return [];
    const list = data.bindablePos || [];
    setBindablePos(list);
    return list;
  }, []);

  const scanInnerParcel = useCallback(
    async (chinaTrackingNo: string): Promise<InnerBoxScanResult> => {
      if (!manifest?.package.id) throw new Error('No active bag');
      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'scan_inner_parcel',
            packageId: manifest.package.id,
            chinaTrackingNo,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to scan inner China box');
        const result = data.result as InnerBoxScanResult;

        if (result.outcome === 'in_bag') {
          await refreshActiveBag();
          setFocusedParcelId(result.parcelId);
          setLastInnerScanBanner({
            tone: 'green',
            message: `Matched in this bag (${result.chinaTrackingNo}) — ready to count below.`,
          });
        } else if (result.outcome === 'auto_bound') {
          await refreshActiveBag();
          setFocusedParcelId(result.parcelId);
          setLastInnerScanBanner({
            tone: 'blue',
            message: `Auto-linked open PO (${result.chinaTrackingNo}) into this bag — ready to count below.`,
          });
        } else {
          setLastInnerScanBanner({
            tone: 'amber',
            message: `China box ${result.chinaTrackingNo} is not linked to any open PO — link it or log as an Extra / Unexpected Box.`,
          });
        }
        return result;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Failed to scan inner China box';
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
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'log_extra_parcel',
            packageId: manifest.package.id,
            ...input,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to log extra box');
        const result = data.result as { parcelId: string; chinaTrackingNo: string; isExtraUnlinked: boolean };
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

  const searchProducts = useCallback(async (q: string): Promise<UnboxSearchProduct[]> => {
    const res = await fetch(`/api/inventory/pdd/unbox?searchProduct=${encodeURIComponent(q)}`, {
      cache: 'no-store',
    });
    const data = await res.json();
    if (!res.ok) return [];
    return (data.products || []) as UnboxSearchProduct[];
  }, []);

  const addUnlinkedProduct = useCallback(
    async (input: {
      chinaTrackingNo?: string | null;
      productId: string;
      qty: number;
      labelPhotoPath?: string | null;
      notes?: string | null;
    }) => {
      if (!manifest?.package.id) throw new Error('No active bag');
      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'add_unlinked_product',
            packageId: manifest.package.id,
            warehouseId: manifest.package.warehouseId || selectedWarehouseId || null,
            ...input,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to receive product');
        const result = data.result as {
          parcelId: string;
          parcelItemId: string;
          productId: string;
          receivedQty: number;
          chinaTrackingNo: string | null;
        };
        await refreshActiveBag();
        setFocusedParcelId(result.parcelId);
        setLastInnerScanBanner({
          tone: 'green',
          message: `Received ${input.qty} pc(s) directly into bag & stock${result.chinaTrackingNo ? ` (${result.chinaTrackingNo})` : ''}.`,
        });
        return result;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Failed to receive product';
        setError(msg);
        throw new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    [manifest?.package.id, manifest?.package.warehouseId, refreshActiveBag, selectedWarehouseId]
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
    addUnlinkedProduct,
  };
}
