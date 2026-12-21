'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Check, Link2, Loader2, PhilippinePeso, RefreshCw, Tag, X } from 'lucide-react';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { useToast } from '@/hooks/use-toast';
import { usePddPriceReviews } from '@/hooks/usePddPriceReviews';
import { PddUnmatchedProductCard } from '@/components/dashboard/pdd/PddUnmatchedProductCard';
import { PddMissingOrderCard } from '@/components/dashboard/pdd/PddMissingOrderCard';
import { PddSampleOrderCard } from '@/components/dashboard/pdd/PddSampleOrderCard';
import { PlatformBadge, PlatformFilterPills, type PlatformFilterValue } from '@/components/dashboard/pdd/PlatformFilterPills';
import type { PddPriceReviewRow } from '@/types';

function PriceDiffCard({
  row,
  busy,
  onApply,
  onDismiss,
}: {
  row: PddPriceReviewRow;
  busy: boolean;
  onApply: (reviewId: string, customPhpPrice?: number | null) => Promise<unknown>;
  onDismiss: (reviewId: string) => Promise<unknown>;
}) {
  const [phpOverride, setPhpOverride] = useState(row.unitPricePhp ? String(row.unitPricePhp) : '');
  const cur = Number(row.currentCrmPricePhp || 0);
  const next = Number(phpOverride || row.unitPricePhp || 0);
  const diff = Math.round((next - cur) * 100) / 100;

  const isShopee = row.platform === 'Shopee';

  return (
    <Card className="border-slate-200">
      <CardContent className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {(row.productImageUrl || row.pddThumbUrl) && (
            <ZoomableImage
              useStandardImg
              src={row.productImageUrl || row.pddThumbUrl || ''}
              alt={row.productName || row.pddGoodsName || 'Item'}
              className="w-12 h-12 rounded-md object-cover border shrink-0 hover:opacity-90 transition-opacity"
            />
          )}
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-1.5">
              <PlatformBadge platform={row.platform} />
              <p className="text-sm font-bold text-slate-900 truncate">
                {row.productName || row.pddGoodsName || 'Matched Product'}
                {row.variantName ? ` [${row.variantName}]` : ''}
              </p>
            </div>
            <p className="text-xs text-muted-foreground truncate">
              Order {row.platformOrderNo} · {isShopee ? 'Shopee' : 'PDD'}: {row.pddGoodsName || '—'}
              {!isShopee && row.unitPriceCny ? ` · ¥${row.unitPriceCny} × ${row.fxRate}` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="outline">CRM: ₱{cur.toFixed(2)}</Badge>
              <span>→</span>
              <Badge className={diff > 0 ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'}>
                {isShopee ? 'Shopee' : 'PDD'}: ₱{next.toFixed(2)} ({diff > 0 ? '+' : ''}₱{diff.toFixed(2)})
              </Badge>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">₱</span>
            <Input
              type="number"
              step="0.01"
              value={phpOverride}
              onChange={(e) => setPhpOverride(e.target.value)}
              className="w-24 h-9 text-xs font-semibold"
            />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={busy || !(next > 0)}
            onClick={() => onApply(row.id, next)}
            className="h-9 bg-emerald-600 hover:bg-emerald-700 font-semibold text-xs"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Check className="w-3.5 h-3.5 mr-1" />}
            Apply Price
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={busy}
            onClick={() => onDismiss(row.id)}
            className="h-9 w-9 text-muted-foreground"
            title="Keep CRM price & dismiss"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function PddPricesPage() {
  const { toast } = useToast();
  const {
    overview,
    loading,
    isBusy,
    error,
    reload,
    saveFxRate,
    applyPrice,
    linkProduct,
    encodeMissingOrder,
    linkMissingOrderToPo,
    markSampleOrder,
    undoSampleOrder,
    dismissReview,
    searchProducts,
  } = usePddPriceReviews();

  const withFeedback = <TArgs extends unknown[], TRes = unknown>(
    fn: (...args: TArgs) => Promise<TRes>,
    successMsg: string | ((res: TRes) => { title: string; description?: string }),
    rethrow = false
  ) => async (...args: TArgs) => {
    try {
      const res = await fn(...args);
      if (res === null) return res;
      const msg = typeof successMsg === 'function' ? successMsg(res) : { title: successMsg };
      toast(msg);
      return res;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Action failed';
      toast({ variant: 'destructive', title: 'Action failed', description: msg });
      if (rethrow) throw e;
      return undefined;
    }
  };

  type EncodeRes = { alreadyExists?: boolean; itemAdded?: boolean; syncWarning?: string } | null | undefined;
  const handleSaveFxRate = withFeedback(saveFxRate, 'Exchange rate saved');
  const handleEncodeOrder = withFeedback(
    encodeMissingOrder as (input: Parameters<typeof encodeMissingOrder>[0]) => Promise<EncodeRes>,
    (res) => {
      const title = res?.alreadyExists
        ? res.itemAdded
          ? 'Added item to existing PO'
          : 'Already on PO — review closed'
        : 'PO encoded into CRM';
      return res?.syncWarning
        ? { title, description: 'PO saved, but tracking sync had a warning — click Sync Now later.' }
        : { title };
    },
    true
  );
  const handleLinkToPo = withFeedback(linkMissingOrderToPo, 'Linked to open PO', true);
  const handleMarkSample = withFeedback(markSampleOrder, 'Moved to Live Samples', true);
  const handleDismissMissing = withFeedback(dismissReview, 'Dismissed', true);
  const handleUndoSample = withFeedback(undoSampleOrder, 'Moved back to Missed Orders');
  const handleApplyPrice = withFeedback(applyPrice, 'Price updated');
  const handleLinkProduct = withFeedback(linkProduct, 'Product linked');
  const handleDismiss = withFeedback(dismissReview, 'Dismissed');

  const [fxInput, setFxInput] = useState('8.20');
  const [activeTab, setActiveTab] = useState<'missing' | 'samples' | 'prices' | 'unmatched'>('prices');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilterValue>('all');

  const filterRow = (r: PddPriceReviewRow) =>
    platformFilter === 'all' || (r.platform || 'Pinduoduo') === platformFilter;
  const allRows = [
    ...(overview?.missingOrders || []),
    ...(overview?.sampleOrders || []),
    ...(overview?.priceDiffs || []),
    ...(overview?.unmatchedProducts || []),
  ];
  const platformCounts = {
    all: allRows.length,
    Pinduoduo: allRows.filter((r) => (r.platform || 'Pinduoduo') === 'Pinduoduo').length,
    Shopee: allRows.filter((r) => r.platform === 'Shopee').length,
  };
  const missingOrders = (overview?.missingOrders || []).filter(filterRow);
  const sampleOrders = (overview?.sampleOrders || []).filter(filterRow);
  const priceDiffs = (overview?.priceDiffs || []).filter(filterRow);
  const unmatchedProducts = (overview?.unmatchedProducts || []).filter(filterRow);

  useEffect(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'missing') {
      setActiveTab('missing');
    } else if ((overview?.missingOrders.length ?? 0) > 0 && (overview?.priceDiffs.length ?? 0) === 0) {
      setActiveTab('missing');
    }
  }, [overview?.missingOrders.length, overview?.priceDiffs.length]);

  useEffect(() => {
    if (overview?.fxRate) setFxInput(String(overview.fxRate));
  }, [overview?.fxRate]);

  return (
    <div className="max-w-4xl mx-auto space-y-4 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold font-headline flex items-center gap-2">
            <Tag className="w-5 h-5 text-indigo-600" />
            Online Prices &amp; Product Match
          </h1>
          <p className="text-xs text-muted-foreground">
            Review Pinduoduo &amp; Shopee price differences, missed orders, and permanent product links.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={reload} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <PlatformFilterPills value={platformFilter} onChange={setPlatformFilter} counts={platformCounts} />

      {platformFilter !== 'Shopee' && (
      <Card className="border-indigo-200 bg-indigo-50/40">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <PhilippinePeso className="w-4 h-4 text-indigo-600" />
              RMB → PHP Conversion Rate
            </span>
            <Badge variant="secondary" className="text-xs">
              <Link2 className="w-3 h-3 mr-1" />
              {overview?.learnedLinksCount ?? 0} PDD Products Memorized
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3 sm:p-4 pt-0 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-700">¥1 RMB = ₱</span>
          <Input
            type="number"
            step="0.01"
            min="0.1"
            max="50"
            value={fxInput}
            onChange={(e) => setFxInput(e.target.value)}
            className="w-24 h-9 bg-white text-sm font-bold"
          />
          <Button
            type="button"
            size="sm"
            disabled={isBusy('fx') || !(Number(fxInput) > 0)}
            onClick={() => handleSaveFxRate(Number(fxInput))}
            className="h-9 bg-indigo-600 hover:bg-indigo-700"
          >
            {isBusy('fx') ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
            Save Rate
          </Button>
          <span className="text-[11px] text-muted-foreground">
            Missing (₱0) prices auto-fill on sync; changed prices appear below for review.
          </span>
        </CardContent>
      </Card>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'missing' | 'samples' | 'prices' | 'unmatched')}>
        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 h-auto">
          <TabsTrigger value="missing" className={missingOrders.length > 0 ? 'text-amber-800 font-semibold' : ''}>
            Missed Orders ({missingOrders.length})
          </TabsTrigger>
          <TabsTrigger value="samples" className={sampleOrders.length > 0 ? 'text-violet-800 font-semibold' : ''}>
            Live Samples ({sampleOrders.length})
          </TabsTrigger>
          <TabsTrigger value="prices">
            Price Changes ({priceDiffs.length})
          </TabsTrigger>
          <TabsTrigger value="unmatched">
            Match Products ({unmatchedProducts.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="missing" className="space-y-3 mt-3">
          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : missingOrders.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No missed orders! Every synced order is encoded in the CRM.
              </CardContent>
            </Card>
          ) : (
            missingOrders.map((row) => (
              <PddMissingOrderCard
                key={row.id}
                row={row}
                busy={isBusy(row.id)}
                onSearchProducts={searchProducts}
                onEncodeOrder={handleEncodeOrder}
                onLinkToPo={handleLinkToPo}
                onMarkSample={handleMarkSample}
                onDismiss={handleDismissMissing}
              />
            ))
          )}
        </TabsContent>

        <TabsContent value="samples" className="space-y-3 mt-3">
          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : sampleOrders.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No active live-test samples. Tap &ldquo;Test / Live Sample&rdquo; on any Missed Order to track it in Scan-to-Unbox without creating a PO.
              </CardContent>
            </Card>
          ) : (
            sampleOrders.map((row) => (
              <PddSampleOrderCard
                key={row.id}
                row={row}
                busy={isBusy(row.id)}
                onUndoSample={handleUndoSample}
                onDismiss={handleDismiss}
              />
            ))
          )}
        </TabsContent>

        <TabsContent value="prices" className="space-y-3 mt-3">
          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : priceDiffs.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No pending price differences. Sync from Pinduoduo or Shopee to check latest prices.
              </CardContent>
            </Card>
          ) : (
            priceDiffs.map((row) => (
              <PriceDiffCard
                key={row.id}
                row={row}
                busy={isBusy(row.id)}
                onApply={handleApplyPrice}
                onDismiss={handleDismiss}
              />
            ))
          )}
        </TabsContent>

        <TabsContent value="unmatched" className="space-y-3 mt-3">
          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : unmatchedProducts.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                All synced products are matched! Brand-new items will appear here for 1-tap linking.
              </CardContent>
            </Card>
          ) : (
            unmatchedProducts.map((row) => (
              <PddUnmatchedProductCard
                key={row.id}
                row={row}
                busy={isBusy(row.id)}
                onSearchProducts={searchProducts}
                onLinkProduct={handleLinkProduct}
                onDismiss={handleDismiss}
              />
            ))
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
