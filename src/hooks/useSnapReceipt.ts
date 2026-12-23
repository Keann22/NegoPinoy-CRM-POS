import { useCallback, useEffect, useRef, useState } from 'react';
import { receiptFileToDataUri } from '@/lib/receipt-image';
import { useToast } from '@/hooks/use-toast';

export type SnapSupplier = { id: string; name: string };
export type SnapResult = { photoId?: string; lines: number; recorded: number; toMatch: number };
export type SnapPhoto = {
  key: string;
  file: File;
  previewUrl: string;
  photoId?: string;
  status: 'waiting' | 'reading' | 'done' | 'failed';
  result?: SnapResult;
  error?: string;
};
export type RecentReceipt = {
  id: string;
  createdAt: string;
  createdBy: string | null;
  supplierName: string | null;
  photos: { id: string; status: string; error: string | null }[];
  recorded: number;
  toMatch: number;
  notProduct: number;
  notInList: { id: string; description: string; qty: number; unitCost: number }[];
};

const RECENT_KEY = 'snapRecentSuppliers';
const readRecent = (): string[] => {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
};

// Snap receipt: photos go up one at a time, each read on the server, while the
// page stays open. A failed photo stays on the list with Retry.
export function useSnapReceipt() {
  const { toast } = useToast();
  const [suppliers, setSuppliers] = useState<SnapSupplier[]>([]);
  const [receipts, setReceipts] = useState<RecentReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  // '' = supplier not known.
  const [supplierId, setSupplierId] = useState('');
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<SnapPhoto[]>([]);
  const [removingPhotoKey, setRemovingPhotoKey] = useState<string | null>(null);
  const [deletingReceiptId, setDeletingReceiptId] = useState<string | null>(null);
  const busy = useRef(false);
  const queue = useRef<SnapPhoto[]>([]);
  const receiptRef = useRef<string | null>(null);
  const sessionRef = useRef(0);
  const previewUrlsRef = useRef<string[]>([]);

  const revokeAllPreviews = useCallback(() => {
    for (const url of previewUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    previewUrlsRef.current = [];
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/inventory/purchase-receipts', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load');
      setSuppliers(data.suppliers || []);
      setReceipts(data.receipts || []);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setRecentIds(readRecent());
    load();
  }, [load]);

  useEffect(() => () => revokeAllPreviews(), [revokeAllPreviews]);

  const working = photos.some((p) => p.status === 'waiting' || p.status === 'reading');

  // Warn before leaving while photos are still going up.
  useEffect(() => {
    if (!working) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [working]);

  const patch = (key: string, p: Partial<SnapPhoto>) =>
    setPhotos((prev) => prev.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const ensureReceipt = async (sessionToken: number) => {
    if (receiptRef.current) return receiptRef.current;
    const res = await fetch('/api/inventory/purchase-receipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ supplierId: supplierId || null }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not start the receipt');
    if (sessionRef.current !== sessionToken) return null;
    receiptRef.current = data.id;
    setReceiptId(data.id);
    if (supplierId) {
      const next = [supplierId, ...readRecent().filter((id) => id !== supplierId)].slice(0, 6);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      setRecentIds(next);
    }
    return data.id as string;
  };

  const send = async (photo: SnapPhoto, sessionToken: number) => {
    if (sessionRef.current !== sessionToken) return;
    patch(photo.key, { status: 'reading', error: undefined });
    try {
      const imageBase64 = await receiptFileToDataUri(photo.file);
      if (sessionRef.current !== sessionToken) return;
      const id = await ensureReceipt(sessionToken);
      if (!id || sessionRef.current !== sessionToken) return;
      const res = await fetch('/api/inventory/purchase-receipts/photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiptId: id, imageBase64 }),
      });
      if (res.status === 413) {
        throw new Error('Photo is too large to upload. Try a closer shot or smaller image.');
      }
      const data = await res.json().catch(() => ({}));
      if (sessionRef.current !== sessionToken) return;
      const savedPhotoId = typeof data.photoId === 'string' ? data.photoId : undefined;
      if (!res.ok) {
        patch(photo.key, {
          photoId: savedPhotoId,
          status: 'failed',
          error: data.error || 'Upload failed',
        });
        return;
      }
      if (data.lines === 0) {
        patch(photo.key, {
          photoId: savedPhotoId,
          status: 'failed',
          error: "Couldn't read any items. Retake it straight on, in good light.",
        });
        return;
      }
      patch(photo.key, { photoId: savedPhotoId, status: 'done', result: data });
    } catch (e: unknown) {
      if (sessionRef.current !== sessionToken) return;
      patch(photo.key, { status: 'failed', error: e instanceof Error ? e.message : 'Upload failed' });
    }
  };

  // One at a time, in the order taken. Photos added mid-run join the queue.
  const drain = async (more: SnapPhoto[]) => {
    const token = sessionRef.current;
    queue.current.push(...more);
    if (busy.current) return;
    busy.current = true;
    try {
      while (queue.current.length > 0) {
        if (sessionRef.current !== token) break;
        await send(queue.current.shift()!, token);
      }
    } finally {
      busy.current = false;
      load();
    }
  };

  const addPhotos = (files: File[]) => {
    const added: SnapPhoto[] = files.map((file) => {
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.push(previewUrl);
      return {
        key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl,
        status: 'waiting',
      };
    });
    setPhotos((prev) => [...prev, ...added]);
    drain(added);
  };

  const retry = async (key: string) => {
    const p = photos.find((x) => x.key === key);
    if (!p || p.status !== 'failed') return;
    patch(p.key, { status: 'waiting', error: undefined });
    if (p.photoId) {
      try {
        const res = await fetch('/api/inventory/purchase-receipts/photo', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ photoId: p.photoId }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.deletedReceipt && receiptRef.current === data.receiptId) {
          receiptRef.current = null;
          setReceiptId(null);
        }
      } catch {
        // Non-fatal: still let the owner retry uploading.
      }
      patch(p.key, { photoId: undefined });
    }
    drain([{ ...p, photoId: undefined }]);
  };

  // Next receipt: maybe a different supplier.
  const newReceipt = () => {
    sessionRef.current += 1;
    queue.current = [];
    revokeAllPreviews();
    receiptRef.current = null;
    setReceiptId(null);
    setPhotos([]);
    setSupplierId('');
  };

  const removePhoto = async (photoKey: string): Promise<boolean> => {
    const target = photos.find((x) => x.key === photoKey);
    if (!target) return false;
    if (!target.photoId) {
      URL.revokeObjectURL(target.previewUrl);
      previewUrlsRef.current = previewUrlsRef.current.filter((u) => u !== target.previewUrl);
      setPhotos((prev) => prev.filter((x) => x.key !== photoKey));
      return true;
    }
    setRemovingPhotoKey(photoKey);
    try {
      const res = await fetch('/api/inventory/purchase-receipts/photo', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoId: target.photoId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not remove photo');
      URL.revokeObjectURL(target.previewUrl);
      previewUrlsRef.current = previewUrlsRef.current.filter((u) => u !== target.previewUrl);
      setPhotos((prev) => prev.filter((x) => x.key !== photoKey));
      if (data.deletedReceipt && receiptRef.current === data.receiptId) {
        receiptRef.current = null;
        setReceiptId(null);
      }
      toast({ title: 'Receipt photo removed' });
      await load();
      return true;
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'Could not remove photo',
        description: e instanceof Error ? e.message : 'Please try again.',
      });
      return false;
    } finally {
      setRemovingPhotoKey(null);
    }
  };

  const deleteReceipt = async (targetReceiptId: string): Promise<boolean> => {
    setDeletingReceiptId(targetReceiptId);
    try {
      const res = await fetch('/api/inventory/purchase-receipts', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiptId: targetReceiptId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not delete receipt');
      if (receiptRef.current === targetReceiptId) {
        newReceipt();
      }
      toast({ title: 'Receipt deleted' });
      await load();
      return true;
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'Could not delete receipt',
        description: e instanceof Error ? e.message : 'Please try again.',
      });
      return false;
    } finally {
      setDeletingReceiptId(null);
    }
  };

  return {
    suppliers, receipts, loading, recentIds,
    supplierId, setSupplierId, receiptId, photos, working,
    removingPhotoKey, deletingReceiptId,
    reload: load, addPhotos, retry, newReceipt, removePhoto, deleteReceipt,
  };
}
