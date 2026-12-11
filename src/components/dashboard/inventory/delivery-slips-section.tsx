'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Loader2, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { useDeliverySlips } from '@/hooks/useDeliverySlips';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';
import type {
  DeliverySlipDaysOption,
  DeliverySlipItem,
  DeliverySlipSuggestion,
  PendingPosReceivePayloadItem,
  ReceiveLinesResult,
} from '@/types';
import { DeliverySlipDialog } from './delivery-slip-dialog';

const timeOf = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function SlipStatusBadge({ slip }: { slip: DeliverySlipItem }) {
  if (slip.unmatchedCount > 0) {
    return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">{slip.unmatchedCount} to match</Badge>;
  }
  if (slip.shortCount > 0) {
    return <Badge className="bg-red-100 text-red-800 hover:bg-red-100">{slip.shortCount} short</Badge>;
  }
  if (slip.pendingCount > 0) {
    return <Badge variant="secondary">{slip.totalReceivedQty}/{slip.totalQty} pcs</Badge>;
  }
  if (slip.notInListCount > 0) {
    return <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100">{slip.notInListCount} not in list</Badge>;
  }
  if (slip.totalReceivedQty >= slip.totalQty && slip.totalQty > 0) {
    return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">All received ✓</Badge>;
  }
  return <Badge variant="secondary">{slip.totalReceivedQty}/{slip.totalQty} pcs</Badge>;
}

/**
 * Staff-safe Delivery Slips generated from snapped receipts, with inline
 * matching for any unclear lines (replaces the standalone match-these card).
 */
export function DeliverySlipsSection({
  refreshKey = 0,
  onMatched,
  onReceived,
}: {
  refreshKey?: number;
  onMatched?: () => void;
  onReceived?: () => void;
}) {
  const { toast } = useToast();
  const {
    days,
    setDays,
    slips,
    loading,
    error,
    reload,
    warehouses,
    targetWarehouseId,
    setTargetWarehouseId,
    receiveLines,
    closeShortLine,
  } = useDeliverySlips(refreshKey);
  const [open, setOpen] = useState(true);
  const [activeSlipId, setActiveSlipId] = useState<string | null>(null);
  const [resolvingLineId, setResolvingLineId] = useState<string | null>(null);
  const [receivingKey, setReceivingKey] = useState<string | null>(null);
  const [suggestionsBySlip, setSuggestionsBySlip] = useState<Record<string, Record<string, DeliverySlipSuggestion[]>>>({});
  const [loadingSuggestionsId, setLoadingSuggestionsId] = useState<string | null>(null);

  const activeSlip = slips.find((s) => s.id === activeSlipId) || null;
  const totalToMatch = slips.reduce((sum, s) => sum + s.unmatchedCount, 0);

  useEffect(() => {
    if (!activeSlip || activeSlip.unmatchedCount === 0) return;
    if (suggestionsBySlip[activeSlip.id]) return;
    let cancelled = false;
    setLoadingSuggestionsId(activeSlip.id);
    fetch(`/api/inventory/receive/delivery-slips?suggestionsFor=${encodeURIComponent(activeSlip.id)}`, {
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data?.suggestionsByLine) {
          setSuggestionsBySlip((prev) => ({ ...prev, [activeSlip.id]: data.suggestionsByLine }));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingSuggestionsId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSlip, suggestionsBySlip]);

  const resolveLine = async (lineId: string, action: LineAction, productId?: string): Promise<boolean> => {
    setResolvingLineId(lineId);
    try {
      const res = await fetch('/api/inventory/receipt-lines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineId, action, productId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save');
      toast({
        title:
          action === 'product'
            ? 'Matched — enter qty below to receive'
            : action === 'not_product'
              ? 'Marked as not a product'
              : 'Marked as not in our list',
      });
      await reload();
      onMatched?.();
      return true;
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'Could not save',
        description: e instanceof Error ? e.message : 'Failed to update line',
      });
      return false;
    } finally {
      setResolvingLineId(null);
    }
  };

  const splitLine = async (lineId: string, splits: ReceiptLineSplitInput[]): Promise<boolean> => {
    setResolvingLineId(lineId);
    try {
      const res = await fetch('/api/inventory/receipt-lines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineId, action: 'split', splits }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not split line');
      toast({ title: 'Split — enter qty below to receive' });
      await reload();
      onMatched?.();
      return true;
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'Could not split',
        description: e instanceof Error ? e.message : 'Failed to split line',
      });
      return false;
    } finally {
      setResolvingLineId(null);
    }
  };

  const unmatchLine = async (lineId: string): Promise<boolean> => {
    setResolvingLineId(lineId);
    try {
      const res = await fetch('/api/inventory/receipt-lines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineId, action: 'unmatch' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not reopen line');
      if (activeSlipId) {
        setSuggestionsBySlip((prev) => {
          const next = { ...prev };
          delete next[activeSlipId];
          return next;
        });
      }
      toast({ title: 'Line reopened — pick the right product' });
      await reload();
      onMatched?.();
      return true;
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'Could not reopen',
        description: e instanceof Error ? e.message : 'Failed to reopen line',
      });
      return false;
    } finally {
      setResolvingLineId(null);
    }
  };

  const handleReceiveLines = async (
    receives: PendingPosReceivePayloadItem[],
    label?: string,
    key = 'all',
  ): Promise<ReceiveLinesResult> => {
    setReceivingKey(key);
    try {
      const result = await receiveLines(receives, targetWarehouseId, label);
      if (result.ok || result.receivedItemIds.length > 0) onReceived?.();
      return result;
    } finally {
      setReceivingKey(null);
    }
  };

  const handleCloseShort = async (
    poItemId: string,
    productLabel: string,
    seenRemainingQty: number,
    key?: string,
  ): Promise<boolean> => {
    setReceivingKey(key || poItemId);
    try {
      const ok = await closeShortLine(poItemId, productLabel, seenRemainingQty);
      if (ok) onReceived?.();
      return ok;
    } finally {
      setReceivingKey(null);
    }
  };

  return (
    <Card className={totalToMatch > 0 ? 'border-amber-300' : 'border-indigo-200'}>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-start gap-2 text-left">
            {open ? (
              <ChevronDown className="mt-0.5 h-5 w-5 text-indigo-600" />
            ) : (
              <ChevronRight className="mt-0.5 h-5 w-5 text-indigo-600" />
            )}
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
                <FileText className="h-5 w-5 text-indigo-600" />
                Delivery Slips
                {!loading && (
                  <span className="text-sm font-normal text-muted-foreground">
                    ({slips.length} {slips.length === 1 ? 'slip' : 'slips'})
                  </span>
                )}
                {totalToMatch > 0 && (
                  <Badge className="bg-amber-500 text-white hover:bg-amber-500">
                    {totalToMatch} to match
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                Clean item-and-quantity slips from uploaded receipts. Tap a slip to match unclear lines and receive counted items directly.
              </CardDescription>
            </div>
          </button>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <select
              className="h-8 rounded-md border bg-white px-2 text-xs"
              value={days}
              onChange={(e) => setDays(e.target.value as DeliverySlipDaysOption)}
            >
              <option value="3">Last 3 days</option>
              <option value="7">Last 7 days</option>
              <option value="14">Last 14 days</option>
              <option value="30">Last 30 days</option>
            </select>
            <Button type="button" size="sm" variant="outline" className="h-8 px-2" onClick={reload} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>
      </CardHeader>

      {open && (
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading delivery slips…
            </div>
          ) : error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : slips.length === 0 ? (
            <p className="text-sm text-muted-foreground">No delivery slips in the last {days} days.</p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {slips.map((slip) => (
                <button
                  key={slip.id}
                  type="button"
                  onClick={() => setActiveSlipId(slip.id)}
                  className={`flex flex-col justify-between rounded-lg border p-3 text-left transition-colors ${
                    slip.unmatchedCount > 0
                      ? 'border-amber-300 bg-amber-50/40 hover:bg-amber-50'
                      : 'bg-white hover:border-indigo-300 hover:bg-indigo-50/40'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{slip.slipLabel}</span>
                    <SlipStatusBadge slip={slip} />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{timeOf(slip.createdAt)}</p>
                  <p className="mt-2 text-xs font-medium text-slate-700">
                    {slip.totalItems} {slip.totalItems === 1 ? 'item' : 'items'} · {slip.totalQty} pcs expected
                    {slip.notInListCount > 0 && slip.unmatchedCount > 0 && (
                      <span className="text-orange-700"> · {slip.notInListCount} not in list</span>
                    )}
                  </p>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      )}

      <DeliverySlipDialog
        open={!!activeSlip}
        slip={activeSlip}
        suggestionsByLine={activeSlip ? suggestionsBySlip[activeSlip.id] || {} : {}}
        loadingSuggestions={!!activeSlip && loadingSuggestionsId === activeSlip.id}
        onResolveLine={resolveLine}
        onSplitLine={splitLine}
        onUnmatchLine={unmatchLine}
        resolvingLineId={resolvingLineId}
        warehouses={warehouses}
        targetWarehouseId={targetWarehouseId}
        onTargetWarehouseChange={setTargetWarehouseId}
        onReceiveLines={handleReceiveLines}
        onCloseShort={handleCloseShort}
        receivingKey={receivingKey}
        onClose={() => setActiveSlipId(null)}
      />
    </Card>
  );
}
