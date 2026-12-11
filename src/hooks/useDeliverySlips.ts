import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useSupabase } from '@/lib/supabase/hooks';
import type {
  DeliverySlipDaysOption,
  DeliverySlipItem,
  PendingPosReceivePayloadItem,
  ReceiveLinesResult,
  Warehouse,
} from '@/types';

export function useDeliverySlips(refreshKey = 0) {
  const supabase = useSupabase();
  const { toast } = useToast();
  const loadSeqRef = useRef(0);

  const [days, setDays] = useState<DeliverySlipDaysOption>('7');
  const [slips, setSlips] = useState<DeliverySlipItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [targetWarehouseId, setTargetWarehouseId] = useState<string>('');

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/receive/delivery-slips?days=${encodeURIComponent(days)}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load delivery slips');
      if (seq === loadSeqRef.current) setSlips(data.slips || []);
    } catch (e: unknown) {
      if (seq === loadSeqRef.current) {
        setError(e instanceof Error ? e.message : 'Could not load delivery slips');
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    supabase
      .from('warehouses')
      .select('*')
      .eq('is_active', true)
      .order('is_fulfillment_hub', { ascending: false })
      .then(({ data }: { data: Warehouse[] | null }) => {
        if (cancelled || !data || data.length === 0) return;
        setWarehouses(data);
        const u1 = data.find((w) => w.code === 'UNIT1');
        setTargetWarehouseId((prev) => prev || (u1 ? u1.id : data[0].id));
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const receiveLines = useCallback(
    async (
      receives: PendingPosReceivePayloadItem[],
      warehouseId?: string,
      label?: string,
    ): Promise<ReceiveLinesResult> => {
      let receivedItemIds: string[] = [];
      try {
        const res = await fetch('/api/inventory/receive/pending-pos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            receives,
            unexpectedItems: [],
            targetWarehouseId: warehouseId || targetWarehouseId || undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        receivedItemIds = Array.isArray(data.receivedItemIds) ? data.receivedItemIds : [];
        if (!res.ok) throw new Error(data.error || 'Failed to receive items');
        toast({
          title: label ? `Received ${label}` : 'Items received!',
          description:
            receives.length === 1
              ? 'Stock updated and added to Received Today.'
              : `${receives.length} items added to stock.`,
        });
        await load();
        return { ok: true, receivedItemIds: receives.map((r) => r.itemId) };
      } catch (e: unknown) {
        toast({
          variant: 'destructive',
          title: 'Could not receive',
          description: e instanceof Error ? e.message : 'Failed to receive items',
        });
        // Someone may have received some of it meanwhile: show what is left now
        // (counts for unsaved lines stay; already-saved partial lines are cleared).
        await load();
        return { ok: false, receivedItemIds };
      }
    },
    [load, targetWarehouseId, toast],
  );

  const closeShortLine = useCallback(
    async (poItemId: string, label?: string, seenRemainingQty?: number): Promise<boolean> => {
      try {
        const res = await fetch('/api/inventory/receive/pending-pos/close-short', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemId: poItemId, seenRemainingQty }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Failed to close short delivery');
        toast({
          title: 'Short delivery closed',
          description: label ? `Closed remaining qty for ${label}.` : 'Remaining qty closed.',
        });
        await load();
        return true;
      } catch (e: unknown) {
        toast({
          variant: 'destructive',
          title: 'Could not close short',
          description: e instanceof Error ? e.message : 'Failed to close short delivery',
        });
        load();
        return false;
      }
    },
    [load, toast],
  );

  return {
    days,
    setDays,
    slips,
    loading,
    error,
    reload: load,
    warehouses,
    targetWarehouseId,
    setTargetWarehouseId,
    receiveLines,
    closeShortLine,
  };
}
