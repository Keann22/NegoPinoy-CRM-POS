'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { CheckCircle2, Link2, Loader2, Package, PlusCircle, Search, Sparkles, X } from 'lucide-react';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { PlatformBadge } from './PlatformFilterPills';
import type { PddPriceReviewRow, UnboxSearchProduct } from '@/types';

interface PddMissingOrderCardProps {
  row: PddPriceReviewRow;
  busy: boolean;
  onSearchProducts: (q: string) => Promise<UnboxSearchProduct[]>;
  onEncodeOrder: (input: {
    reviewId: string;
    productId: string;
    qty: number;
    unitCostPhp: number;
    updateSupplierPrice?: boolean;
  }) => Promise<unknown>;
  /** The order is an open PO already encoded without the PDD order #: link, don't duplicate. */
  onLinkToPo: (input: { reviewId: string; poId: string; productId: string }) => Promise<unknown>;
  onMarkSample: (reviewId: string) => Promise<unknown>;
  onDismiss: (reviewId: string) => Promise<unknown>;
}

export function PddMissingOrderCard({
  row,
  busy,
  onSearchProducts,
  onEncodeOrder,
  onLinkToPo,
  onMarkSample,
  onDismiss,
}: PddMissingOrderCardProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnboxSearchProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<UnboxSearchProduct | null>(
    row.productId && row.productName
      ? {
          id: row.productId,
          name: row.productName,
          variantName: row.variantName,
          sku: null,
          imageUrl: row.productImageUrl,
        }
      : null
  );
  const [qtyInput, setQtyInput] = useState(String(row.qty || 1));
  const [costInput, setCostInput] = useState(row.unitPricePhp ? String(row.unitPricePhp) : '0');
  const [updateSupplierPrice, setUpdateSupplierPrice] = useState(
    Boolean(row.unitPricePhp && row.unitPricePhp > 0)
  );
  const [cardError, setCardError] = useState<string | null>(null);

  const runAction = async (fn: () => Promise<unknown>) => {
    setCardError(null);
    try {
      await fn();
    } catch (e: unknown) {
      setCardError(e instanceof Error ? e.message : 'Action failed');
    }
  };

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    let active = true;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const list = await onSearchProducts(query);
        if (active) setResults(list);
      } finally {
        if (active) setSearching(false);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query, onSearchProducts]);

  return (
    <Card className="border-amber-300 bg-amber-50/30">
      <CardContent className="p-3 sm:p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            {row.pddThumbUrl ? (
              <ZoomableImage
                useStandardImg
                src={row.pddThumbUrl}
                alt={row.pddGoodsName || 'PDD item'}
                className="w-14 h-14 rounded-lg object-cover border shrink-0 hover:opacity-90 transition-opacity"
              />
            ) : (
              <div className="w-14 h-14 rounded-lg bg-white border flex items-center justify-center shrink-0">
                <Package className="w-6 h-6 text-slate-400" />
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-bold text-slate-900 line-clamp-2">
                {row.pddGoodsName || (row.platform === 'Shopee' ? 'Missed Shopee Order' : 'Missed PDD Order')}
              </p>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <PlatformBadge platform={row.platform} />
                <Badge variant="outline" className="bg-white">Order: {row.platformOrderNo}</Badge>
                {row.statusText && <Badge variant="secondary">{row.statusText}</Badge>}
                {row.pddSpec && <Badge variant="outline">{row.pddSpec}</Badge>}
                {row.unitPriceCny ? (
                  <Badge className="bg-indigo-50 text-indigo-800 border-indigo-200">
                    ¥{row.unitPriceCny} → ₱{row.unitPricePhp}
                  </Badge>
                ) : row.unitPricePhp ? (
                  <Badge className="bg-orange-50 text-orange-800 border-orange-200">
                    ₱{row.unitPricePhp}
                  </Badge>
                ) : null}
              </div>
              {(row.chinaTrackingNos?.length || row.phTrackingNos?.length) ? (
                <p className="text-[11px] text-muted-foreground">
                  {row.chinaTrackingNos?.length ? `CN: ${row.chinaTrackingNos.join(', ')}` : ''}
                  {row.chinaTrackingNos?.length && row.phTrackingNos?.length ? ' · ' : ''}
                  {row.phTrackingNos?.length ? `PH Bag: ${row.phTrackingNos.join(', ')}` : ''}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => runAction(() => onMarkSample(row.id))}
              className="h-8 text-xs border-violet-300 text-violet-800 bg-white hover:bg-violet-50"
              title="Track for live selling without creating a PO or adding CRM stock"
            >
              <Sparkles className="w-3.5 h-3.5 mr-1" /> Test / Live Sample
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => runAction(() => onDismiss(row.id))}
              className="h-8 text-xs text-muted-foreground"
            >
              <X className="w-3.5 h-3.5 mr-1" /> Personal / Ignore
            </Button>
          </div>
        </div>

        {row.candidates && row.candidates.length > 0 && (
          <div className="space-y-1.5 rounded-lg border border-indigo-200 bg-white p-2.5">
            <p className="text-[11px] font-medium text-indigo-800">
              Already encoded? These open {row.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo'} POs have no order # yet. If one of them is this
              order, link it instead of encoding a second PO.
            </p>
            <div className="space-y-1">
              {row.candidates.map((c) => (
                <div
                  key={`${c.poId}-${c.productId}`}
                  className="flex items-center justify-between gap-2 text-[11px] px-2 py-1.5 rounded-md border border-slate-200"
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium">
                      {c.productName}
                      {c.variantName ? ` [${c.variantName}]` : ''}
                    </span>
                    <span className="text-muted-foreground">
                      {' '}· PO #{c.poId.slice(0, 8).toUpperCase()} · {c.expectedQty} pcs
                      {c.unitCostPhp > 0 ? ` · ₱${c.unitCostPhp}` : ''}
                    </span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    className="h-7 text-[11px] shrink-0 border-indigo-300 text-indigo-800"
                    onClick={() => runAction(() => onLinkToPo({ reviewId: row.id, poId: c.poId, productId: c.productId }))}
                  >
                    <Link2 className="w-3.5 h-3.5 mr-1" /> Link to this PO
                  </Button>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-muted-foreground">
              Not one of these? Search the product below and encode a new PO.
            </p>
          </div>
        )}

        {selected ? (
          <div className="rounded-lg border border-emerald-300 bg-white p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 text-xs font-bold text-emerald-900">
                {selected.imageUrl ? (
                  <ZoomableImage
                    useStandardImg
                    src={selected.imageUrl}
                    alt={selected.name}
                    className="w-9 h-9 rounded-md object-cover border shrink-0 hover:opacity-90 transition-opacity"
                  />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                )}
                <span>
                  {selected.name}
                  {selected.variantName ? ` [${selected.variantName}]` : ''}
                </span>
                {row.productId === selected.id && (
                  <Badge className="bg-emerald-100 text-emerald-800 text-[10px]">Memorized</Badge>
                )}
              </div>
              <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSelected(null)}>
                Change
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="flex items-center gap-1.5">
                <span className="font-medium">Qty:</span>
                <Input
                  type="number"
                  min={1}
                  value={qtyInput}
                  onChange={(e) => setQtyInput(e.target.value)}
                  className="w-16 h-8 text-xs font-bold"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="font-medium">Unit Cost ₱:</span>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  value={costInput}
                  onChange={(e) => setCostInput(e.target.value)}
                  className="w-24 h-8 text-xs font-bold"
                />
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <Checkbox
                  checked={updateSupplierPrice}
                  onCheckedChange={(v) => setUpdateSupplierPrice(Boolean(v))}
                />
                <span>Update {row.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo'} price in Sheet</span>
              </label>
            </div>

            <Button
              type="button"
              size="sm"
              disabled={busy || !(Number(qtyInput) > 0)}
              onClick={() =>
                runAction(() =>
                  onEncodeOrder({
                    reviewId: row.id,
                    productId: selected.id,
                    qty: Math.max(1, Math.round(Number(qtyInput) || 1)),
                    unitCostPhp: Math.max(0, Number(costInput) || 0),
                    updateSupplierPrice,
                  })
                )
              }
              className="h-9 bg-emerald-600 hover:bg-emerald-700 font-bold text-xs"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
              ) : (
                <PlusCircle className="w-3.5 h-3.5 mr-1.5" />
              )}
              Encode PO into CRM
            </Button>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Search className="w-4 h-4 text-muted-foreground shrink-0" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search CRM product to encode this missed PDD order..."
                className="h-9 text-xs bg-white"
              />
            </div>
            {searching && <p className="text-[11px] text-muted-foreground">Searching...</p>}
            {results.length > 0 && (
              <div className="max-h-40 overflow-y-auto space-y-1 border rounded-md p-1.5 bg-white">
                {results.map((p) => (
                  <div
                    key={p.id}
                    className="w-full text-xs px-2 py-1.5 rounded hover:bg-slate-100 flex items-center gap-2"
                  >
                    {p.imageUrl && (
                      <ZoomableImage
                        useStandardImg
                        src={p.imageUrl}
                        alt={p.name}
                        className="w-8 h-8 rounded object-cover border shrink-0 hover:opacity-90 transition-opacity"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setSelected(p)}
                      className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
                    >
                      <span className="truncate font-medium">
                        {p.name}
                        {p.variantName ? ` [${p.variantName}]` : ''}
                      </span>
                      <span className="text-[10px] text-indigo-600 shrink-0">Select</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {cardError && (
          <p className="text-xs font-medium text-red-600 bg-red-50 border border-red-200 rounded-md px-2.5 py-1.5">
            {cardError}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
