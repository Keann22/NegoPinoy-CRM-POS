'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Link2, Loader2, Package, Search, X } from 'lucide-react';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { PlatformBadge } from './PlatformFilterPills';
import type { PddPriceReviewRow, UnboxSearchProduct } from '@/types';

interface PddUnmatchedProductCardProps {
  row: PddPriceReviewRow;
  busy: boolean;
  onSearchProducts: (q: string) => Promise<UnboxSearchProduct[]>;
  onLinkProduct: (input: {
    reviewId: string;
    productId: string;
    applyPrice?: boolean;
    customPhpPrice?: number | null;
    poId?: string | null;
  }) => Promise<unknown>;
  onDismiss: (reviewId: string) => Promise<unknown>;
}

export function PddUnmatchedProductCard({
  row,
  busy,
  onSearchProducts,
  onLinkProduct,
  onDismiss,
}: PddUnmatchedProductCardProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnboxSearchProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<UnboxSearchProduct | null>(null);
  // Set when a suggested PO was picked: linking also puts this PDD order # on that PO.
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);
  const [applyPrice, setApplyPrice] = useState(Boolean(row.unitPricePhp && row.unitPricePhp > 0));
  const [phpInput, setPhpInput] = useState(row.unitPricePhp ? String(row.unitPricePhp) : '');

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
    <Card className="border-slate-200">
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
              <div className="w-14 h-14 rounded-lg bg-slate-100 border flex items-center justify-center shrink-0">
                <Package className="w-6 h-6 text-slate-400" />
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-slate-900 line-clamp-2">
                {row.pddGoodsName || (row.platform === 'Shopee' ? 'Untitled Shopee Item' : 'Untitled PDD Item')}
              </p>
              <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                <PlatformBadge platform={row.platform} />
                <Badge variant="outline" className="text-[10px]">
                  Order: {row.platformOrderNo}
                </Badge>
                {row.pddSpec && <Badge variant="secondary" className="text-[10px]">{row.pddSpec}</Badge>}
                <Badge variant="outline" className="text-[10px]">Qty ×{row.qty}</Badge>
                {row.unitPriceCny ? (
                  <Badge className="bg-indigo-50 text-indigo-800 border-indigo-200 text-[10px]">
                    ¥{row.unitPriceCny} → ₱{row.unitPricePhp}
                  </Badge>
                ) : row.unitPricePhp ? (
                  <Badge className="bg-orange-50 text-orange-800 border-orange-200 text-[10px]">
                    ₱{row.unitPricePhp}
                  </Badge>
                ) : null}
              </div>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={busy}
            onClick={() => onDismiss(row.id)}
            className="h-8 w-8 shrink-0 text-muted-foreground"
            title="Dismiss"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {row.candidates && row.candidates.length > 0 && !selected && (
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-indigo-700">
              Suggested open {row.platform === 'Shopee' ? 'Shopee' : 'PDD'} POs (same qty / close price):
            </p>
            <div className="flex flex-wrap gap-1.5">
              {row.candidates.map((c) => (
                <button
                  key={`${c.poId}-${c.productId}`}
                  type="button"
                  onClick={() => {
                    setSelected({
                      id: c.productId,
                      name: c.productName,
                      variantName: c.variantName,
                      sku: null,
                      imageUrl: null,
                    });
                    setSelectedPoId(c.poId);
                  }}
                  className="text-left text-[11px] px-2.5 py-1 rounded-md border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-indigo-950"
                >
                  {c.productName}
                  {c.variantName ? ` [${c.variantName}]` : ''} · ×{c.expectedQty} · ₱{c.unitCostPhp}
                </button>
              ))}
            </div>
          </div>
        )}

        {selected ? (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50/60 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 text-xs font-semibold text-emerald-950">
                {selected.imageUrl && (
                  <ZoomableImage
                    useStandardImg
                    src={selected.imageUrl}
                    alt={selected.name}
                    className="w-9 h-9 rounded-md object-cover border shrink-0 hover:opacity-90 transition-opacity"
                  />
                )}
                <span>
                  {selected.name}
                  {selected.variantName ? ` [${selected.variantName}]` : ''}
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => {
                  setSelected(null);
                  setSelectedPoId(null);
                }}
              >
                Change
              </Button>
            </div>
            {selectedPoId && (
              <p className="text-[11px] text-emerald-900">
                Also links PDD order {row.platformOrderNo} to that PO, so its tracking syncs from now on.
              </p>
            )}

            {row.unitPricePhp && row.unitPricePhp > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <Checkbox checked={applyPrice} onCheckedChange={(v) => setApplyPrice(Boolean(v))} />
                  <span>Also save {row.platform === 'Shopee' ? 'Shopee' : 'Pindoudou'} price in Procurement Sheet: ₱</span>
                </label>
                <Input
                  type="number"
                  step="0.01"
                  value={phpInput}
                  onChange={(e) => setPhpInput(e.target.value)}
                  className="w-24 h-8 text-xs bg-white"
                  disabled={!applyPrice}
                />
              </div>
            )}

            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() =>
                onLinkProduct({
                  reviewId: row.id,
                  productId: selected.id,
                  applyPrice,
                  customPhpPrice: applyPrice && Number(phpInput) > 0 ? Number(phpInput) : null,
                  poId: selectedPoId,
                })
              }
              className="h-9 bg-emerald-600 hover:bg-emerald-700 font-semibold text-xs"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : <Link2 className="w-3.5 h-3.5 mr-1.5" />}
              Link &amp; Memorize Forever
            </Button>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Search className="w-4 h-4 text-muted-foreground shrink-0" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search CRM product to permanently link this PDD item..."
                className="h-9 text-xs"
              />
            </div>
            {searching && <p className="text-[11px] text-muted-foreground">Searching...</p>}
            {results.length > 0 && (
              <div className="max-h-40 overflow-y-auto space-y-1 border rounded-md p-1.5 bg-slate-50">
                {results.map((p) => (
                  <div
                    key={p.id}
                    className="w-full text-xs px-2 py-1.5 rounded hover:bg-white flex items-center gap-2"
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
                      onClick={() => {
                        setSelected(p);
                        setSelectedPoId(null);
                      }}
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
      </CardContent>
    </Card>
  );
}
