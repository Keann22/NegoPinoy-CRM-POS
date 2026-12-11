import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { useSupabase } from '@/lib/supabase/hooks';
import type { Warehouse } from '@/types';

// Items staff added because they arrived but aren't on the list. Kept on this
// device so a reload doesn't lose them while waiting for the receipt.
const ADDED_KEY = 'receivingAddedItems';
const readAdded = (): any[] => {
  try { return JSON.parse(localStorage.getItem(ADDED_KEY) || '[]'); } catch { return []; }
};

// Admin override for goods with no recorded purchase (receipt-first receiving).
const askOverrideReason = (): string | null => {
  const reason = window.prompt('No receipt recorded for this yet. Receive anyway? Type the reason (e.g. urgent order for Maria):');
  return reason && reason.trim() ? reason.trim() : null;
};

const isValidPositiveWholeQty = (val: unknown): boolean => {
  const s = String(val ?? '').trim();
  if (!/^\d+$/.test(s)) return false;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0;
};

const isValidNonNegWholeQty = (val: unknown): boolean => {
  const s = String(val ?? '').trim();
  if (!s) return true;
  if (!/^\d+$/.test(s)) return false;
  return Number.isSafeInteger(Number(s));
};

// More than expected is allowed (supplier sent extra) but is usually a miscount.
const confirmOverExpected = (
  list: Array<{ receivedQty?: string | number; remainingQty?: number; productName?: string }>,
): boolean => {
  const over = list.filter((i) => Number(i.receivedQty) > Number(i.remainingQty));
  if (over.length === 0) return true;
  return window.confirm(`More than expected on: ${over.map((i) => i.productName).join(', ')}. Did the supplier really send extra? Press Cancel to count again.`);
};

const hasInvalidVariantEntry = (item: any): boolean =>
  !!item.variants && Object.values(item.variantCounts || {}).some((v) => !isValidNonNegWholeQty(v));

const variantCountsOf = (item: any) => item.variants
  ? Object.entries(item.variantCounts || {})
      .map(([productId, qty]) => {
        const s = String(qty ?? '').trim();
        return { productId, qty: /^\d+$/.test(s) ? Number(s) : 0 };
      })
      .filter(c => c.qty > 0)
  : undefined;

export function usePendingPurchases(onReceiveComplete: () => void, refreshKey = 0) {
  const supabase = useSupabase();
  const [items, setItems] = useState<any[]>([]);
  const [unexpectedItems, setUnexpectedItems] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [targetWarehouseId, setTargetWarehouseId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const { toast } = useToast();
  const { isManagement } = useRoleCheck();
  const [addedLoaded, setAddedLoaded] = useState(false);

  useEffect(() => {
    setUnexpectedItems(readAdded());
    setAddedLoaded(true);
  }, []);

  useEffect(() => {
    if (!addedLoaded) return;
    try { localStorage.setItem(ADDED_KEY, JSON.stringify(unexpectedItems)); } catch { /* private mode */ }
  }, [unexpectedItems, addedLoaded]);

  const fetchPending = async (clearIds: string[] = []) => {
    try {
      const res = await fetch("/api/inventory/receive/pending-pos");
      const data = await res.json();
      const pending = data.pendingItems || [];
      const clearSet = new Set(clearIds);
      // Keep any counts staff already typed for lines still on the list (e.g.
      // after a 409 conflict or a Delivery Slip update) so work isn't wiped.
      setItems((prev) => {
        const prevById = new Map(prev.map((p) => [p.id, p]));
        return pending.map((next: any) => {
          if (clearSet.has(next.id)) return next;
          const old = prevById.get(next.id);
          if (!old) return next;
          const hasDraft =
            String(old.receivedQty || '').trim() !== '' ||
            Boolean(old.discrepancyReason) ||
            (old.variantCounts && Object.values(old.variantCounts).some((v) => String(v || '').trim() !== ''));
          if (!hasDraft) return next;
          return {
            ...next,
            receivedQty: old.receivedQty,
            variantCounts: old.variantCounts,
            discrepancyReason: old.discrepancyReason,
          };
        });
      });
      // An added item whose purchase has since been recorded is now on the list.
      const listed = new Set(pending.map((p: any) => p.productId));
      setUnexpectedItems(prev => prev.filter(u => !listed.has(u.id)));
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPending();

    const fetchWh = async () => {
      if (!supabase) return;
      try {
        const { data } = await supabase
          .from('warehouses')
          .select('*')
          .eq('is_active', true)
          .order('is_fulfillment_hub', { ascending: false });

        if (data && data.length > 0) {
          setWarehouses(data);
          // Deliveries go on the Unit 1 shelf (owner 2026-11-07: Unit 2 is only for a few SKUs).
          const u1 = data.find((w: any) => w.code === 'UNIT1');
          setTargetWarehouseId(u1 ? u1.id : data[0].id);
        }
      } catch (err) {
        console.error('Failed to load warehouses:', err);
      }
    };

    fetchWh();
  }, [supabase]);

  // A receipt corrected in "Received today" can put a line back in this queue.
  useEffect(() => {
    if (refreshKey > 0) fetchPending();
  }, [refreshKey]);

  const handleQtyChange = (id: string, qty: string) => {
    setItems(items.map(i => i.id === id ? { ...i, receivedQty: qty } : i));
  };

  // Bought as the main product (e.g. "Sdd8 table runner"): count each variant.
  // The total is what was received.
  const handleVariantQtyChange = (id: string, variantId: string, qty: string) => {
    setItems(items.map(i => {
      if (i.id !== id) return i;
      const variantCounts = { ...(i.variantCounts || {}), [variantId]: qty };
      const total = Object.values(variantCounts).reduce((s: number, v: any) => {
        const str = String(v ?? '').trim();
        return s + (/^\d+$/.test(str) ? Number(str) : 0);
      }, 0);
      return { ...i, variantCounts, receivedQty: total > 0 ? String(total) : "" };
    }));
  };

  const handleReasonChange = (id: string, reason: string) => {
    setItems(items.map(i => i.id === id ? { ...i, discrepancyReason: reason } : i));
  };

  const handleReceiveSingle = async (item: any, isUnexpected: boolean = false) => {
    const toReceive = [];
    const toReceiveUnexpected = [];

    if (isUnexpected && !isManagement) {
      return toast({ variant: 'destructive', title: 'Not recorded as bought yet', description: 'Message the owners on Facebook to scan the receipt or encode the purchase. Keep it aside.' });
    }

    if (isUnexpected) {
        if (hasInvalidVariantEntry(item)) {
            return toast({ variant: 'destructive', title: 'Invalid Quantity', description: `Enter whole numbers (0 or more) for: ${item.productName}` });
        }
        if (!isValidPositiveWholeQty(item.receivedQty)) {
            return toast({ variant: 'destructive', title: 'Invalid Quantity', description: 'Please enter a whole number of at least 1.' });
        }
        toReceiveUnexpected.push({
            productId: item.id,
            receivedQty: Number(item.receivedQty),
            unitCost: item.sellingPrice ? item.sellingPrice * 0.8 : 0
        });
    } else {
        if (hasInvalidVariantEntry(item)) {
            return toast({ variant: 'destructive', title: 'Invalid Quantity', description: `Enter whole numbers (0 or more) for: ${item.productName}` });
        }
        if (!isValidPositiveWholeQty(item.receivedQty)) {
            return toast({ variant: 'destructive', title: 'Invalid Quantity', description: 'Please enter a whole number of at least 1.' });
        }
        if (Number(item.receivedQty) < Number(item.remainingQty) && (!item.discrepancyReason || item.discrepancyReason.trim() === '')) {
            return toast({ variant: 'destructive', title: 'Reason Required', description: `Please provide a discrepancy reason for: ${item.productName}` });
        }
        if (!confirmOverExpected([item])) return;
        toReceive.push({
            itemId: item.id,
            receivedQty: Number(item.receivedQty),
            variantCounts: variantCountsOf(item),
            discrepancyReason: Number(item.receivedQty) < Number(item.remainingQty) ? item.discrepancyReason : undefined,
            // What this screen showed as left: the server refuses it if someone received some since.
            seenRemainingQty: Number(item.remainingQty)
        });
    }

    // Admins can receive unrecorded goods (urgent orders) with a reason.
    let overrideReason: string | undefined;
    if (isUnexpected) {
      const reason = askOverrideReason();
      if (!reason) return;
      overrideReason = reason;
    }

    setSubmittingId(item.id);
    try {
      const res = await fetch("/api/inventory/receive/pending-pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receives: toReceive, unexpectedItems: toReceiveUnexpected, targetWarehouseId, overrideReason })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const savedIds: string[] = Array.isArray(data.receivedItemIds) ? data.receivedItemIds : [];
        if (res.status === 409 || savedIds.length > 0) fetchPending(savedIds);
        if (savedIds.length > 0) onReceiveComplete();
        throw new Error(data.error || 'Failed to receive');
      }

      toast({ title: 'Item Saved!', description: `Successfully received ${item.productName || item.name}.` });
      
      if (isUnexpected) {
          setUnexpectedItems(unexpectedItems.filter(i => i.id !== item.id));
      } else {
          fetchPending([item.id]);
      }
      onReceiveComplete();
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSubmittingId(null);
    }
  };

  const handleCancel = async (item: any) => {
      if (!confirm(`Are you sure you want to cancel the request for ${item.productName}?`)) return;
      
      setSubmittingId(item.id);
      try {
        const res = await fetch("/api/inventory/receive/pending-pos/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemId: item.id })
        });
        
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          if (res.status === 409) fetchPending();
          throw new Error(data.error || 'Could not cancel item');
        }
        
        toast({ title: 'Request Cancelled', description: `Successfully removed ${item.productName} from the pending list.` });
        fetchPending([item.id]);
        onReceiveComplete();
      } catch (e: any) {
        toast({ variant: 'destructive', title: 'Error', description: e.message });
      } finally {
        setSubmittingId(null);
      }
  };

  const handleCloseShort = async (item: any) => {
      const dropped = Number(item.remainingQty) || 0;
      if (!confirm(`Close short for ${item.productName}? ${dropped} ${dropped === 1 ? "pc" : "pcs"} not delivered will be dropped from the purchase (NOT added to stock). Only do this if they are not coming.`)) return;
      
      setSubmittingId(item.id);
      try {
        const res = await fetch("/api/inventory/receive/pending-pos/close-short", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemId: item.id, seenRemainingQty: dropped })
        });
        
        if (!res.ok) {
          if (res.status === 409) fetchPending();
          throw new Error((await res.json().catch(() => ({}))).error || 'Could not close short');
        }
        
        toast({ title: 'Short Delivery Closed', description: `Successfully closed remainder for ${item.productName}.` });
        fetchPending([item.id]);
        onReceiveComplete();
      } catch (e: any) {
        toast({ variant: 'destructive', title: 'Error', description: e.message });
      } finally {
        setSubmittingId(null);
      }
  };

  const handleReceive = async () => {
    // Items not on the list have no recorded purchase: staff wait for the
    // receipt; admins can receive them with a reason.
    const allowed = items;
    const allowedUnexpected = isManagement ? unexpectedItems : [];

    const enteredItems = allowed.filter((i) => String(i.receivedQty || '').trim() !== '' || hasInvalidVariantEntry(i));
    const badVariant = enteredItems.find((i) => hasInvalidVariantEntry(i));
    if (badVariant) {
      return toast({ variant: 'destructive', title: 'Invalid Quantity', description: `Enter whole numbers (0 or more) for: ${badVariant.productName}` });
    }
    const badQty = enteredItems.find((i) => !isValidPositiveWholeQty(i.receivedQty));
    if (badQty) {
      return toast({ variant: 'destructive', title: 'Invalid Quantity', description: `Enter a whole number of at least 1 for: ${badQty.productName}` });
    }
    const enteredUnexpected = allowedUnexpected.filter((i) => String(i.receivedQty || '').trim() !== '');
    if (enteredUnexpected.some((i) => !isValidPositiveWholeQty(i.receivedQty))) {
      return toast({ variant: 'destructive', title: 'Invalid Quantity', description: 'Unexpected item quantities must be whole numbers of at least 1.' });
    }

    const toReceive = enteredItems.map(i => ({
      itemId: i.id,
      receivedQty: Number(i.receivedQty),
      variantCounts: variantCountsOf(i),
      discrepancyReason: Number(i.receivedQty) < Number(i.remainingQty) ? i.discrepancyReason : undefined,
      seenRemainingQty: Number(i.remainingQty)
    }));

    const toReceiveUnexpected = enteredUnexpected.map(i => ({
      productId: i.id,
      receivedQty: Number(i.receivedQty),
      unitCost: i.sellingPrice ? i.sellingPrice * 0.8 : 0 
    }));

    const invalidDiscrepancies = enteredItems.filter(i => Number(i.receivedQty) < Number(i.remainingQty) && (!i.discrepancyReason || i.discrepancyReason.trim() === ''));
    if (invalidDiscrepancies.length > 0) {
        return toast({ variant: 'destructive', title: 'Reason Required', description: `Please provide a discrepancy reason for: ${invalidDiscrepancies.map(i => i.productName).join(', ')}` });
    }

    if (toReceive.length === 0 && toReceiveUnexpected.length === 0) {
      return toast({ variant: 'destructive', title: 'No Items', description: "Please enter the received quantity for at least one item." });
    }
    if (!confirmOverExpected(enteredItems)) return;

    let overrideReason: string | undefined;
    if (toReceiveUnexpected.length > 0) {
      const reason = askOverrideReason();
      if (!reason) return;
      overrideReason = reason;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/inventory/receive/pending-pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receives: toReceive, unexpectedItems: toReceiveUnexpected, targetWarehouseId, overrideReason })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const savedIds: string[] = Array.isArray(data.receivedItemIds) ? data.receivedItemIds : [];
        if (res.status === 409 || savedIds.length > 0) fetchPending(savedIds);
        if (savedIds.length > 0) onReceiveComplete();
        throw new Error(data.error || 'Failed to receive');
      }

      toast({ title: 'Success', description: "Successfully received purchases!" });
      setUnexpectedItems(isManagement ? [] : unexpectedItems);
      fetchPending(toReceive.map((r) => r.itemId));
      onReceiveComplete();
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  const closeBatch = async (batchName: string) => {
    if (!confirm(`Are you sure you want to close ${batchName.replace(/_/g, ' ')}? Any unbought items will roll over to pending requests.`)) return;
    try {
        const res = await fetch('/api/inventory/procurement-batch/close', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ batchName })
        });
        if (!res.ok) throw new Error(await res.text());
        toast({ title: 'Batch Closed', description: `Unbought items rolled over.` });
        fetchPending();
    } catch (e: any) {
        toast({ variant: 'destructive', title: 'Error', description: e.message });
    }
  };

  return {
    items,
    setItems,
    unexpectedItems,
    setUnexpectedItems,
    warehouses,
    targetWarehouseId,
    setTargetWarehouseId,
    loading,
    isSubmitting,
    submittingId,
    handleQtyChange,
    handleVariantQtyChange,
    handleReasonChange,
    handleReceiveSingle,
    handleCancel,
    handleCloseShort,
    handleReceive,
    closeBatch,
    isManagement
  };
}
