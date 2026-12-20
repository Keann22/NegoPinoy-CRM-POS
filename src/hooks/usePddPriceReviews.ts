'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PddPriceReviewOverview, UnboxSearchProduct } from '@/types';

export function usePddPriceReviews() {
  const [overview, setOverview] = useState<PddPriceReviewOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/pdd/prices', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load PDD prices');
      setOverview(data as PddPriceReviewOverview);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load PDD prices');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const postAction = useCallback(
    async (id: string, body: Record<string, unknown>) => {
      setBusyId(id);
      setError(null);
      try {
        const res = await fetch('/api/inventory/pdd/prices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Action failed');
        await load();
        return data;
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : 'Action failed');
        throw e;
      } finally {
        setBusyId(null);
      }
    },
    [load]
  );

  const saveFxRate = useCallback(
    (fxRate: number) => postAction('fx', { action: 'set_fx_rate', fxRate }),
    [postAction]
  );

  const applyPrice = useCallback(
    (reviewId: string, customPhpPrice?: number | null) =>
      postAction(reviewId, { action: 'apply_price', reviewId, customPhpPrice }),
    [postAction]
  );

  const linkProduct = useCallback(
    (input: {
      reviewId: string;
      productId: string;
      applyPrice?: boolean;
      customPhpPrice?: number | null;
      poId?: string | null;
    }) =>
      postAction(input.reviewId, { action: 'link_product', ...input }),
    [postAction]
  );

  const encodeMissingOrder = useCallback(
    (input: {
      reviewId: string;
      productId: string;
      qty: number;
      unitCostPhp: number;
      updateSupplierPrice?: boolean;
    }) => postAction(input.reviewId, { action: 'encode_missing_order', ...input }),
    [postAction]
  );

  const linkMissingOrderToPo = useCallback(
    (input: { reviewId: string; poId: string; productId: string }) =>
      postAction(input.reviewId, { action: 'link_missing_order', ...input }),
    [postAction]
  );

  const markSampleOrder = useCallback(
    (reviewId: string) => postAction(reviewId, { action: 'mark_sample', reviewId }),
    [postAction]
  );

  const undoSampleOrder = useCallback(
    (reviewId: string) => postAction(reviewId, { action: 'undo_sample', reviewId }),
    [postAction]
  );

  const dismissReview = useCallback(
    (reviewId: string) => postAction(reviewId, { action: 'dismiss_review', reviewId }),
    [postAction]
  );

  const searchProducts = useCallback(async (q: string): Promise<UnboxSearchProduct[]> => {
    const res = await fetch(`/api/inventory/pdd/prices?searchProduct=${encodeURIComponent(q)}`, {
      cache: 'no-store',
    });
    const data = await res.json();
    if (!res.ok) return [];
    return (data.products || []) as UnboxSearchProduct[];
  }, []);

  return {
    overview,
    loading,
    busyId,
    error,
    reload: load,
    saveFxRate,
    applyPrice,
    linkProduct,
    encodeMissingOrder,
    linkMissingOrderToPo,
    markSampleOrder,
    undoSampleOrder,
    dismissReview,
    searchProducts,
  };
}
