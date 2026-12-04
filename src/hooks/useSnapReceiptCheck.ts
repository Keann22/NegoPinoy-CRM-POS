import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import type {
  DeliverySlipSuggestion,
  SnapReceiptCounterCheckItem,
  SnapReceiptDaysOption,
  SnapReceiptPhotoSigned,
} from '@/types';
import type { SnapSupplier } from './useSnapReceipt';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';

export function useSnapReceiptCheck(active: boolean) {
  const { toast } = useToast();
  const [days, setDays] = useState<SnapReceiptDaysOption>('14');
  const [receipts, setReceipts] = useState<SnapReceiptCounterCheckItem[]>([]);
  const [suppliers, setSuppliers] = useState<SnapSupplier[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [photosByReceipt, setPhotosByReceipt] = useState<Record<string, SnapReceiptPhotoSigned[]>>({});
  const [loadingPhotoId, setLoadingPhotoId] = useState<string | null>(null);
  const [suggestionsByReceipt, setSuggestionsByReceipt] = useState<
    Record<string, Record<string, DeliverySlipSuggestion[]>>
  >({});
  const [loadingSuggestionsId, setLoadingSuggestionsId] = useState<string | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/inventory/purchase-receipts/counter-check?days=${encodeURIComponent(days)}`,
          { cache: 'no-store' },
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load counter-check');
        setReceipts(data.receipts || []);
        setSuppliers(data.suppliers || []);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Failed to load counter-check';
        setError(msg);
      } finally {
        setLoading(false);
      }
    },
    [days],
  );

  useEffect(() => {
    if (active) load();
  }, [active, load]);

  const loadPhotos = useCallback(
    async (receiptId: string): Promise<SnapReceiptPhotoSigned[]> => {
      if (photosByReceipt[receiptId]) return photosByReceipt[receiptId];
      setLoadingPhotoId(receiptId);
      try {
        const res = await fetch(
          `/api/inventory/purchase-receipts/counter-check?photoReceiptId=${encodeURIComponent(receiptId)}`,
          { cache: 'no-store' },
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load receipt photo');
        const list: SnapReceiptPhotoSigned[] = data.photos || [];
        setPhotosByReceipt((prev) => ({ ...prev, [receiptId]: list }));
        return list;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Could not load receipt photo';
        toast({ variant: 'destructive', title: 'Photo unavailable', description: msg });
        return [];
      } finally {
        setLoadingPhotoId(null);
      }
    },
    [photosByReceipt, toast],
  );

  const loadSuggestions = useCallback(
    async (receiptId: string) => {
      if (suggestionsByReceipt[receiptId]) return;
      setLoadingSuggestionsId(receiptId);
      try {
        const res = await fetch(
          `/api/inventory/purchase-receipts/counter-check?suggestionsFor=${encodeURIComponent(receiptId)}`,
          { cache: 'no-store' },
        );
        const data = await res.json();
        if (res.ok && data?.suggestionsByLine) {
          setSuggestionsByReceipt((prev) => ({ ...prev, [receiptId]: data.suggestionsByLine }));
        }
      } catch {
        // Non-fatal: manual search still works
      } finally {
        setLoadingSuggestionsId((prev) => (prev === receiptId ? null : prev));
      }
    },
    [suggestionsByReceipt],
  );

  const runPatch = useCallback(
    async (key: string, payload: Record<string, unknown>, successTitle: string) => {
      setBusyKey(key);
      try {
        const res = await fetch('/api/inventory/purchase-receipts/counter-check', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Action failed');
        toast({ title: successTitle });
        await load(true);
        return true;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Action failed';
        toast({ variant: 'destructive', title: 'Update failed', description: msg });
        return false;
      } finally {
        setBusyKey(null);
      }
    },
    [load, toast],
  );

  const toggleChecked = useCallback(
    (receiptId: string, checked: boolean, note?: string) =>
      runPatch(
        `check:${receiptId}`,
        { action: 'toggle_check', receiptId, checked, note: note ?? null },
        checked ? 'Receipt marked as checked' : 'Receipt reopened',
      ),
    [runPatch],
  );

  const editLine = useCallback(
    (lineId: string, qty: number, unitCost: number) =>
      runPatch(
        `edit:${lineId}`,
        { action: 'edit_line', lineId, qty, unitCost },
        'Receipt line updated',
      ),
    [runPatch],
  );

  const resolveLine = useCallback(
    (lineId: string, lineAction: LineAction, productId?: string, qty?: number, unitCost?: number) =>
      runPatch(
        `resolve:${lineId}`,
        { action: 'resolve_line', lineId, lineAction, productId, qty, unitCost },
        lineAction === 'product' ? 'Matched and recorded as purchase' : 'Receipt line updated',
      ),
    [runPatch],
  );

  const splitLine = useCallback(
    (lineId: string, splits: ReceiptLineSplitInput[]) =>
      runPatch(
        `resolve:${lineId}`,
        { action: 'split_line', lineId, splits },
        'Line split and recorded as purchase',
      ),
    [runPatch],
  );

  const unmatchLine = useCallback(
    async (receiptId: string, lineId: string) => {
      const ok = await runPatch(
        `resolve:${lineId}`,
        { action: 'unmatch_line', lineId },
        'Line reopened for matching',
      );
      if (ok) {
        setSuggestionsByReceipt((prev) => {
          const next = { ...prev };
          delete next[receiptId];
          return next;
        });
      }
      return ok;
    },
    [runPatch],
  );

  return {
    days,
    setDays,
    receipts,
    suppliers,
    loading,
    error,
    busyKey,
    photosByReceipt,
    loadingPhotoId,
    suggestionsByReceipt,
    loadingSuggestionsId,
    load,
    loadPhotos,
    loadSuggestions,
    toggleChecked,
    editLine,
    resolveLine,
    splitLine,
    unmatchLine,
  };
}
