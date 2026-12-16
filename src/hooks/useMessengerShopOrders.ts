'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MessengerShopOrder } from '@/types';

export function useMessengerShopOrders(opts: {
  customerId?: string | null;
  psid?: string | null;
  status?: string;
  search?: string;
  enabled?: boolean;
}) {
  const [orders, setOrders] = useState<MessengerShopOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const enabled = opts.enabled !== false && Boolean(opts.customerId || opts.psid || opts.status);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setOrders([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (opts.status) params.set('status', opts.status);
      if (opts.customerId) params.set('customerId', opts.customerId);
      if (opts.psid) params.set('psid', opts.psid);
      if (opts.search?.trim()) params.set('search', opts.search.trim());
      const res = await fetch(`/api/shop/orders?${params.toString()}`);
      const json = (await res.json().catch(() => ({}))) as {
        orders?: MessengerShopOrder[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'Failed to load web orders');
      setOrders(json.orders ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load web orders');
    } finally {
      setLoading(false);
    }
  }, [enabled, opts.customerId, opts.psid, opts.status, opts.search]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const approveOrder = useCallback(
    async (
      shopOrderId: string,
      params: { ackSupplierFlags?: boolean; ackPriceChange?: boolean; sendMessengerConfirmation?: boolean } = {}
    ) => {
      setBusyId(shopOrderId);
      try {
        const res = await fetch(`/api/shop/orders/${encodeURIComponent(shopOrderId)}/approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          orderId?: string;
          shortId?: string;
          messengerSent?: boolean;
          messengerError?: string;
          error?: string;
        };
        if (!res.ok) {
          const err = new Error(json.error || 'Approval failed') as Error & { status?: number };
          err.status = res.status;
          throw err;
        }
        await refresh();
        return json;
      } finally {
        setBusyId(null);
      }
    },
    [refresh]
  );

  const cancelOrder = useCallback(
    async (shopOrderId: string, reason?: string) => {
      setBusyId(shopOrderId);
      try {
        const res = await fetch(`/api/shop/orders/${encodeURIComponent(shopOrderId)}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(json.error || 'Cancel failed');
        await refresh();
      } finally {
        setBusyId(null);
      }
    },
    [refresh]
  );

  return {
    orders,
    loading,
    error,
    busyId,
    refresh,
    approveOrder,
    cancelOrder,
  };
}
