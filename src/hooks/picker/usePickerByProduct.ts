'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import type { ShelfPrompt, CountOutcome } from '@/hooks/picker/useShelfGuard';
import type {
  PickByProductOrder, PickByProductOverview, PickByProductResponse, PickFinishResult, PickProductSearchResult,
} from '@/types/picker-by-product.types';

/*
 * Picker → Find by product (owner, 2026-12-12). The Finish tap finishes a whole order;
 * when the shelf number is short it asks for the blind 3C count first (the same dialog
 * as the Picker), and reserved pieces need an owner. Then the form is printed if it never was.
 */

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Could not load');
  return json as T;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Could not save');
  return json as T;
}

export interface FinishedOrder {
  orderId: string;
  orderNo: string;
  customerName: string;
  needsPrint: boolean;
}

export function usePickerByProduct() {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PickProductSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [overview, setOverview] = useState<PickByProductOverview | null>(null);
  const [productId, setProductId] = useState<string | null>(null);
  const [breakdown, setBreakdown] = useState<PickByProductResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [finishingId, setFinishingId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<ShelfPrompt | null>(null);
  const [finished, setFinished] = useState<FinishedOrder | null>(null);
  // The order a count / reserved prompt is about.
  const pendingRef = useRef<PickByProductOrder | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await getJson<PickByProductOverview>('/api/picker/product-orders'));
    } catch (e) {
      console.error('Find by product: overview failed', e);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    getJson<PickByProductOverview>('/api/picker/product-orders')
      .then((o) => { if (alive) setOverview(o); })
      .catch((e) => console.error('Find by product: overview failed', e));
    return () => { alive = false; };
  }, []);

  // Search as they type (short pause so every letter isn't a request). Under 2 letters the
  // results aren't shown (the panel checks the query), so they needn't be cleared here.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const t = window.setTimeout(async () => {
      setSearching(true);
      setResults(null);
      try {
        setResults((await getJson<{ results: PickProductSearchResult[] }>(`/api/picker/product-orders?q=${encodeURIComponent(q)}`)).results);
      } catch (e) {
        toast({ title: 'Search failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [query, toast]);

  const loadBreakdown = useCallback(async (id: string) => {
    setLoading(true);
    try {
      setBreakdown(await getJson<PickByProductResponse>(`/api/picker/product-orders?productId=${encodeURIComponent(id)}`));
    } catch (e) {
      toast({ title: 'Could not load the orders', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const selectProduct = useCallback((id: string | null) => {
    setProductId(id);
    setBreakdown(null);
    setFinished(null);
    if (id) loadBreakdown(id);
    else loadOverview();
  }, [loadBreakdown, loadOverview]);

  const refresh = useCallback(() => {
    if (productId) loadBreakdown(productId);
    loadOverview();
  }, [productId, loadBreakdown, loadOverview]);

  /** Runs the Finish call and turns its answer into the next step. Returns the outcome for the count dialog. */
  const runFinish = useCallback(async (order: PickByProductOrder, extra: { afterCount?: boolean; reservedReleased?: boolean } = {}): Promise<CountOutcome | undefined> => {
    if (!productId || !order.expected || !breakdown) return;
    setFinishingId(order.orderId);
    try {
      const r = await postJson<PickFinishResult>('/api/picker/finish-order', {
        orderId: order.orderId, productId, expected: order.expected, ...extra,
      });
      const productName = breakdown.product.label;
      // After a count the count dialog says what happened; no second message here.
      const say = (t: Parameters<typeof toast>[0]) => { if (!extra.afterCount) toast(t); };
      if (r.kind === 'done') {
        pendingRef.current = null;
        setPrompt(null);
        setFinished({ orderId: r.orderId, orderNo: r.orderNo, customerName: order.customerName, needsPrint: r.needsPrint });
        say({ title: `#${r.orderNo} picked`, description: r.needsPrint ? 'Print its form now: the packer scans its QR.' : 'Pull its form from the pile and take it with the item to packing.' });
        refresh();
        return 'found';
      }
      if (r.kind === 'needs_count') {
        pendingRef.current = order;
        setPrompt({ kind: 'count', rowKey: order.orderId, productId, productName, needed: r.needed, unit2: r.unit2, deliveryWaiting: r.deliveryWaiting });
        return;
      }
      if (r.kind === 'reserved') {
        pendingRef.current = order;
        setPrompt({ kind: 'reserved', rowKey: order.orderId, productId, productName, needed: r.needed, free: r.free, orders: r.orders });
        return 'reserved';
      }
      pendingRef.current = null;
      setPrompt(null);
      refresh();
      if (r.kind === 'short') return 'os';
      toast({ title: 'Not saved', description: r.message, variant: 'destructive' });
      // 'reserved' tells the count dialog another message took over (it shows none of its own).
      return extra.afterCount ? 'reserved' : undefined;
    } catch (e) {
      toast({ title: 'Could not finish', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setFinishingId(null);
    }
  }, [productId, breakdown, toast, refresh]);

  const finish = useCallback((order: PickByProductOrder) => {
    if (order.need > 1 && !window.confirm(`#${order.orderNo} needs ${order.need} pieces. Do you have all ${order.need}?\n\nFewer? Tap Cancel, then Open in Picker.`)) return;
    void runFinish(order);
  }, [runFinish]);

  /** Blind 3C count saved like the Picker's, then the Finish is tried again. */
  const submitCount = useCallback(async (unit1Count: number): Promise<CountOutcome | undefined> => {
    const order = pendingRef.current;
    if (!order || !productId) return;
    await postJson('/api/picker/shelf', { productId, unit1Count, orderId: order.orderId });
    return runFinish(order, { afterCount: true });
  }, [productId, runFinish]);

  /** Owners only: give the reserved pieces to this order (logged), then finish. */
  const overrideReserved = useCallback(async (reason: string) => {
    const order = pendingRef.current;
    if (!order || !productId) return;
    await postJson('/api/picker/shelf', { productId, orderId: order.orderId, reserveOverride: true, reason });
    await runFinish(order, { reservedReleased: true });
  }, [productId, runFinish]);

  const closePrompt = useCallback(() => {
    pendingRef.current = null;
    setPrompt(null);
  }, []);

  const markPrinted = useCallback(async (orderIds: string[]) => {
    await postJson('/api/picker/finish-order', { action: 'mark_printed', orderIds });
    setFinished((f) => (f && orderIds.includes(f.orderId) ? { ...f, needsPrint: false } : f));
    loadOverview();
  }, [loadOverview]);

  return {
    query, setQuery, results, searching, overview,
    productId, breakdown, loading, selectProduct, refresh,
    finish, finishingId, finished, setFinished,
    prompt, submitCount, overrideReserved, closePrompt, markPrinted,
  };
}
