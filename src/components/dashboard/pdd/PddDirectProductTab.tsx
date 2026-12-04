'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Check,
  Loader2,
  Minus,
  Package,
  Plus,
  Search,
} from 'lucide-react';
import type { UnboxOpenPoMatch, UnboxParcel, UnboxSearchProduct } from '@/types';
import { PddPhotoCaptureButton } from './PddPhotoCaptureButton';
import { PddSmartMatchBanner, type InBagMatch } from './PddSmartMatchBanner';
import { PddExtraBoxFallback } from './PddExtraBoxFallback';

interface PddDirectProductTabProps {
  trackingNo: string;
  packageId?: string;
  bagParcels: UnboxParcel[];
  busy: boolean;
  labelPhoto: { path: string; url: string } | null;
  onLabelPhotoChange: (p: { path: string; url: string }) => void;
  onSearchProducts: (q: string) => Promise<UnboxSearchProduct[]>;
  onMatchOpenPos: (productId: string, excludePoItemIds: string[]) => Promise<UnboxOpenPoMatch[]>;
  onReceiveSplitBagItem: (input: {
    parcelItemId: string;
    chinaTrackingNo?: string | null;
    qty: number;
    labelPhotoPath?: string | null;
    notes?: string | null;
  }) => Promise<unknown>;
  onReceiveOntoOpenPo: (input: {
    poItemId: string;
    chinaTrackingNo?: string | null;
    qty: number;
    labelPhotoPath?: string | null;
    notes?: string | null;
  }) => Promise<unknown>;
  onReceiveProduct: (input: {
    chinaTrackingNo?: string | null;
    productId: string;
    qty: number;
    labelPhotoPath?: string | null;
    notes?: string | null;
  }) => Promise<unknown>;
  onLogExtra?: (input: {
    chinaTrackingNo: string;
    labelPhotoPath?: string | null;
    notes?: string | null;
  }) => Promise<unknown>;
  onGoToBagItem?: (parcelId: string) => void;
}

export function PddDirectProductTab({
  trackingNo,
  packageId,
  bagParcels,
  busy,
  labelPhoto,
  onLabelPhotoChange,
  onSearchProducts,
  onMatchOpenPos,
  onReceiveSplitBagItem,
  onReceiveOntoOpenPo,
  onReceiveProduct,
  onLogExtra,
  onGoToBagItem,
}: PddDirectProductTabProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnboxSearchProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<UnboxSearchProduct | null>(null);
  const [openPoMatches, setOpenPoMatches] = useState<UnboxOpenPoMatch[]>([]);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  // Same product already on this bag's list. Pending (nobody counted it yet, and staff
  // can't see its expected qty under blind count): count every box on that line.
  // Counted but short: this box is the rest of it (split box).
  const inBagMatch = useMemo(() => {
    if (!selected) return null;
    let shortMatch: InBagMatch | null = null;
    for (const parcel of bagParcels) {
      for (const it of parcel.items) {
        if (it.productId !== selected.id) continue;
        if (it.condition === 'pending') {
          return { parcelItem: it, chinaTrackingNo: parcel.chinaTrackingNo, kind: 'pending' } as InBagMatch;
        }
        if (!shortMatch && it.expectedQty !== null && it.receivedQty < it.expectedQty) {
          shortMatch = { parcelItem: it, chinaTrackingNo: parcel.chinaTrackingNo, kind: 'short' };
        }
      }
    }
    return shortMatch;
  }, [selected, bagParcels]);
  const inBagMatchId = inBagMatch?.parcelItem.id || null;

  useEffect(() => {
    if (!selected || inBagMatchId) {
      setOpenPoMatches([]);
      setLoadingMatches(false);
      return;
    }
    let active = true;
    setLoadingMatches(true);
    const bagPoItemIds = bagParcels
      .flatMap((p) => p.items.map((i) => i.poItemId))
      .filter((id): id is string => Boolean(id));
    onMatchOpenPos(selected.id, bagPoItemIds)
      .then((list) => {
        if (active) setOpenPoMatches(list);
      })
      .catch(() => {
        if (active) setOpenPoMatches([]);
      })
      .finally(() => {
        if (active) setLoadingMatches(false);
      });
    return () => {
      active = false;
    };
  }, [selected, inBagMatchId, bagParcels, onMatchOpenPos]);

  useEffect(() => {
    let active = true;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const list = await onSearchProducts(query);
        if (active) setResults(list);
      } finally {
        if (active) setSearching(false);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, onSearchProducts]);

  const handleReceive = async () => {
    if (!selected) return;
    setLocalError(null);
    try {
      await onReceiveProduct({
        chinaTrackingNo: trackingNo.trim() || null,
        productId: selected.id,
        qty,
        labelPhotoPath: labelPhoto?.path || null,
        notes: notes.trim() || null,
      });
    } catch (e: unknown) {
      setLocalError(e instanceof Error ? e.message : 'Failed to receive product');
    }
  };

  const handleLogExtra = async () => {
    if (!onLogExtra) return;
    const code = trackingNo.trim();
    if (!code) {
      setLocalError('Enter or scan the China tracking # first to log an unexpected box.');
      return;
    }
    setLocalError(null);
    try {
      await onLogExtra({
        chinaTrackingNo: code,
        labelPhotoPath: labelPhoto?.path || null,
        notes: notes.trim() || null,
      });
    } catch (e: unknown) {
      setLocalError(e instanceof Error ? e.message : 'Failed to log extra box');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Search className="w-4 h-4 text-muted-foreground shrink-0" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search product or variant (e.g. washing machine base)..."
          className="h-10 text-sm"
        />
      </div>

      {localError && <p className="text-xs font-medium text-red-600">{localError}</p>}

      {selected && (
        <div className="rounded-xl border-2 border-emerald-500 bg-emerald-50/50 p-3 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {selected.imageUrl ? (
                <img
                  src={selected.imageUrl}
                  alt={selected.name}
                  className="w-11 h-11 rounded-md object-cover border shrink-0"
                />
              ) : (
                <div className="w-11 h-11 rounded-md bg-white border flex items-center justify-center shrink-0">
                  <Package className="w-5 h-5 text-slate-400" />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 line-clamp-2">{selected.name}</p>
                <div className="flex flex-wrap gap-1 mt-0.5">
                  {selected.variantName && (
                    <Badge variant="secondary" className="text-[10px]">
                      {selected.variantName}
                    </Badge>
                  )}
                  {selected.sku && (
                    <span className="text-[10px] text-muted-foreground">SKU: {selected.sku}</span>
                  )}
                </div>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => setSelected(null)}
            >
              Change
            </Button>
          </div>

          <div className="flex items-center justify-between gap-2 bg-white rounded-lg border p-2">
            <span className="text-xs font-semibold text-slate-700">Quantity received</span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-9 w-9"
                disabled={qty <= 1 || busy}
                onClick={() => setQty((q) => Math.max(1, q - 1))}
              >
                <Minus className="w-4 h-4" />
              </Button>
              <Input
                type="number"
                min={1}
                max={10000}
                value={qty}
                onChange={(e) => setQty(Math.max(1, Math.min(10000, Number(e.target.value) || 1)))}
                className="w-16 h-9 text-center font-bold"
              />
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-9 w-9"
                disabled={busy}
                onClick={() => setQty((q) => Math.min(10000, q + 1))}
              >
                <Plus className="w-4 h-4" />
              </Button>
            </div>
          </div>

          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional note (e.g. 2nd box from bag)"
            className="h-9 text-xs bg-white"
          />

          <PddSmartMatchBanner
            qty={qty}
            busy={busy}
            loadingMatches={loadingMatches}
            inBagMatch={inBagMatch}
            openPoMatch={openPoMatches[0] || null}
            onGoToBagItem={onGoToBagItem}
            onReceiveSplitBagItem={async (parcelItemId) => {
              setLocalError(null);
              try {
                await onReceiveSplitBagItem({
                  parcelItemId,
                  chinaTrackingNo: trackingNo.trim() || null,
                  qty,
                  labelPhotoPath: labelPhoto?.path || null,
                  notes: notes.trim() || null,
                });
              } catch (e: unknown) {
                setLocalError(e instanceof Error ? e.message : 'Failed to add split box');
              }
            }}
            onReceiveOntoOpenPo={async (poItemId) => {
              setLocalError(null);
              try {
                await onReceiveOntoOpenPo({
                  poItemId,
                  chinaTrackingNo: trackingNo.trim() || null,
                  qty,
                  labelPhotoPath: labelPhoto?.path || null,
                  notes: notes.trim() || null,
                });
              } catch (e: unknown) {
                setLocalError(e instanceof Error ? e.message : 'Failed to receive onto open PO');
              }
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <PddPhotoCaptureButton
              folder={packageId ? `bag-${packageId}-direct` : 'direct-box'}
              photos={labelPhoto ? [labelPhoto] : []}
              onUploaded={onLabelPhotoChange}
              label={labelPhoto ? 'Retake Label Photo' : 'Snap Box Label Photo'}
              compact
            />
            {inBagMatch?.kind !== 'pending' && (
              <Button
                type="button"
                variant={inBagMatch || openPoMatches[0] ? 'outline' : 'default'}
                disabled={busy || qty < 1}
                onClick={handleReceive}
                className={
                  inBagMatch || openPoMatches[0]
                    ? 'h-9 px-3 text-xs font-medium'
                    : 'h-10 px-4 bg-emerald-600 hover:bg-emerald-700 font-bold text-xs sm:text-sm'
                }
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Check className="w-4 h-4 mr-1.5" />
                )}
                {inBagMatch || openPoMatches[0]
                  ? `Or Receive +${qty} as Direct Entry (No PO)`
                  : `Receive +${qty} into Bag & Stock`}
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
        {searching ? (
          <div className="flex justify-center py-6">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : results.length === 0 ? (
          <p className="text-xs text-muted-foreground text-center py-6">
            No matching products found.
          </p>
        ) : (
          results.map((p) => {
            const isSel = selected?.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelected(p);
                  setQty(1);
                }}
                className={`w-full text-left flex items-center gap-2.5 p-2 rounded-lg border transition ${
                  isSel
                    ? 'border-emerald-500 bg-emerald-50'
                    : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                }`}
              >
                {p.imageUrl ? (
                  <img
                    src={p.imageUrl}
                    alt={p.name}
                    className="w-9 h-9 rounded object-cover border shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded bg-white border flex items-center justify-center shrink-0">
                    <Package className="w-4 h-4 text-slate-400" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 truncate">{p.name}</p>
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    {p.variantName && <span className="font-medium text-slate-700">[{p.variantName}]</span>}
                    {p.sku && <span>{p.sku}</span>}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {onLogExtra && (
        <PddExtraBoxFallback
          trackingNo={trackingNo}
          packageId={packageId}
          busy={busy}
          notes={notes}
          onNotesChange={setNotes}
          labelPhoto={labelPhoto}
          onLabelPhotoChange={onLabelPhotoChange}
          onLogExtra={handleLogExtra}
        />
      )}
    </div>
  );
}
