'use client';

import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { AlertTriangle, CheckCircle2, Loader2, Minus, Package, Plus, Split } from 'lucide-react';
import type { UnboxParcelItem } from '@/types';
import { PddPhotoCaptureButton, type UploadedProofPhoto } from './PddPhotoCaptureButton';

interface PddUnboxItemCardProps {
  item: UnboxParcelItem;
  isManagement: boolean;
  busy: boolean;
  onSave: (payload: {
    parcelItemId: string;
    receivedQty: number;
    damagedQty?: number;
    wrongItemQty?: number;
    isSplitWaiting?: boolean;
    photoPaths?: string[] | null;
    notes?: string | null;
    variantCounts?: { productId: string; qty: number }[];
  }) => Promise<unknown>;
}

const CONDITION_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pending Count', cls: 'bg-slate-100 text-slate-700' },
  exact_match: { label: 'Exact Match', cls: 'bg-emerald-100 text-emerald-800' },
  over: { label: 'Over', cls: 'bg-sky-100 text-sky-800' },
  short: { label: 'Short', cls: 'bg-red-100 text-red-800' },
  damaged: { label: 'Damaged', cls: 'bg-red-100 text-red-800' },
  wrong_item: { label: 'Wrong Item', cls: 'bg-orange-100 text-orange-800' },
  split_waiting: { label: 'Split Box Waiting', cls: 'bg-amber-100 text-amber-800' },
};

export function PddUnboxItemCard({ item, isManagement, busy, onSave }: PddUnboxItemCardProps) {
  const [mode, setMode] = useState<'count' | 'short' | 'damaged' | 'wrong'>(
    item.condition === 'damaged' ? 'damaged' : item.condition === 'wrong_item' ? 'wrong' : 'count'
  );
  const [receivedQty, setReceivedQty] = useState<number>(
    item.condition === 'pending' ? (isManagement ? Number(item.expectedQty || 0) : 0) : item.receivedQty
  );
  const [damagedQty, setDamagedQty] = useState<number>(item.damagedQty || 0);
  const [wrongQty, setWrongQty] = useState<number>(item.wrongItemQty || 0);
  const [isSplitWaiting, setIsSplitWaiting] = useState<boolean>(item.isSplitWaiting);
  const [notes, setNotes] = useState<string>(item.notes || '');
  const [photos, setPhotos] = useState<UploadedProofPhoto[]>(
    item.unboxPhotoPaths.map((path, idx) => ({ path, url: item.unboxPhotoUrls[idx] || '' }))
  );
  const [variantMap, setVariantMap] = useState<Record<string, number>>({});
  const [localError, setLocalError] = useState<string | null>(null);

  const badge = CONDITION_BADGE[item.condition] || CONDITION_BADGE.pending;
  const isDiscrepancy =
    !isSplitWaiting &&
    (mode === 'damaged' ||
      mode === 'wrong' ||
      mode === 'short' ||
      damagedQty > 0 ||
      wrongQty > 0 ||
      (item.expectedQty !== null && receivedQty < item.expectedQty));

  const submitSave = async (override?: {
    receivedQty?: number;
    damagedQty?: number;
    wrongQty?: number;
    split?: boolean;
  }) => {
    setLocalError(null);
    const rec = override?.receivedQty ?? receivedQty;
    const dmg = override?.damagedQty ?? damagedQty;
    const wrg = override?.wrongQty ?? wrongQty;
    const split = override?.split ?? isSplitWaiting;

    if (item.hasVariants && item.variants && item.variants.length > 0 && rec > 0) {
      const counts = Object.entries(variantMap)
        .map(([productId, qty]) => ({ productId, qty: Math.round(Number(qty) || 0) }))
        .filter((c) => c.qty > 0);
      if (counts.length === 0) {
        setLocalError('Enter how many arrived for each variant below.');
        return;
      }
      await onSave({
        parcelItemId: item.id,
        receivedQty: rec,
        photoPaths: photos.map((p) => p.path),
        notes: notes || null,
        variantCounts: counts,
      });
      return;
    }

    const needsPhoto = !split && (dmg > 0 || wrg > 0 || (item.expectedQty !== null && rec < item.expectedQty));
    if (needsPhoto && photos.length === 0) {
      setLocalError('Take at least 1 proof photo before saving a shortage, damage, or wrong item.');
      return;
    }

    try {
      await onSave({
        parcelItemId: item.id,
        receivedQty: rec,
        damagedQty: dmg,
        wrongItemQty: wrg,
        isSplitWaiting: split,
        photoPaths: photos.map((p) => p.path),
        notes: notes || null,
      });
    } catch (e: unknown) {
      setLocalError(e instanceof Error ? e.message : 'Save failed');
    }
  };

  return (
    <Card className="border-slate-200 shadow-sm">
      <CardContent className="p-3 sm:p-4 space-y-3">
        <div className="flex gap-3 items-start">
          <div className="w-16 h-16 rounded-lg border bg-slate-50 shrink-0 overflow-hidden flex items-center justify-center">
            {item.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.imageUrl} alt={item.productName} className="w-full h-full object-cover" />
            ) : (
              <Package className="w-6 h-6 text-slate-400" />
            )}
          </div>
          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-sm leading-tight">{item.productName}</p>
              <Badge className={`${badge.cls} shrink-0 text-[11px]`}>{badge.label}</Badge>
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
              {item.variantName && <Badge variant="outline">{item.variantName}</Badge>}
              {item.sku && <span>SKU: {item.sku}</span>}
              {item.expectedQty !== null ? (
                <span className="font-semibold text-slate-800">Expected: {item.expectedQty} pcs</span>
              ) : (
                <span className="text-indigo-700 font-medium">Blind count — count physical pieces</span>
              )}
            </div>
          </div>
        </div>

        {item.pickerCount && (
          <div className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-900 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>
              Picker {item.pickerCount.byName || 'staff'} counted shelf in the last 48h — receive only pieces not already on shelf.
            </span>
          </div>
        )}

        {item.reservedFor && (
          <div className="rounded-md bg-indigo-50 border border-indigo-200 px-2.5 py-1.5 text-xs text-indigo-900 font-medium">
            Reserved for replacement: #{item.reservedFor.orderNumber} ({item.reservedFor.customerName}) — tag and set aside.
          </div>
        )}

        {item.hasVariants && item.variants && item.variants.length > 0 ? (
          <div className="space-y-2 rounded-lg bg-slate-50 p-2.5 border">
            <p className="text-xs font-semibold text-slate-700">Split onto variants (required):</p>
            <div className="grid grid-cols-2 gap-2">
              {item.variants.map((v) => (
                <div key={v.id} className="flex items-center justify-between gap-2 bg-white p-2 rounded border">
                  <span className="text-xs font-medium truncate">{v.label}</span>
                  <Input
                    type="number"
                    min={0}
                    value={variantMap[v.id] ?? 0}
                    onChange={(e) => setVariantMap((prev) => ({ ...prev, [v.id]: Number(e.target.value) }))}
                    className="w-16 h-9 text-center"
                  />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {isManagement && item.expectedQty !== null && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => submitSave({ receivedQty: item.expectedQty || 0, damagedQty: 0, wrongQty: 0, split: false })}
                  className="h-11 bg-emerald-600 hover:bg-emerald-700 font-semibold"
                >
                  <CheckCircle2 className="w-4 h-4 mr-1.5" /> Exact ({item.expectedQty})
                </Button>
                <Button
                  type="button"
                  variant={mode === 'short' ? 'destructive' : 'outline'}
                  className="h-11 font-semibold"
                  onClick={() => {
                    setMode('short');
                    setDamagedQty(0);
                    setWrongQty(0);
                  }}
                >
                  Short
                </Button>
                <Button
                  type="button"
                  variant={mode === 'wrong' ? 'destructive' : 'outline'}
                  className="h-11 font-semibold"
                  onClick={() => {
                    setMode('wrong');
                    setWrongQty(Math.max(1, wrongQty));
                  }}
                >
                  Wrong Item
                </Button>
                <Button
                  type="button"
                  variant={mode === 'damaged' ? 'destructive' : 'outline'}
                  className="h-11 font-semibold"
                  onClick={() => {
                    setMode('damaged');
                    setDamagedQty(Math.max(1, damagedQty));
                  }}
                >
                  Damaged
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg p-2 border">
              <span className="text-xs font-semibold text-slate-700">Good Pcs:</span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-10 w-10"
                  onClick={() => setReceivedQty((q) => Math.max(0, q - 1))}
                >
                  <Minus className="w-4 h-4" />
                </Button>
                <Input
                  type="number"
                  min={0}
                  value={receivedQty}
                  onChange={(e) => setReceivedQty(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  className="w-20 h-10 text-center text-base font-bold"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-10 w-10"
                  onClick={() => setReceivedQty((q) => q + 1)}
                >
                  <Plus className="w-4 h-4" />
                </Button>
              </div>
            </div>

            {!isManagement && (
              <div className="flex flex-wrap gap-1.5">
                {[1, 2, 5, 10].map((inc) => (
                  <Button
                    key={inc}
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-9 px-3 font-semibold"
                    onClick={() => setReceivedQty((q) => q + inc)}
                  >
                    +{inc}
                  </Button>
                ))}
                <Button
                  type="button"
                  variant={mode === 'damaged' ? 'destructive' : 'outline'}
                  size="sm"
                  className="h-9 ml-auto"
                  onClick={() => setMode(mode === 'damaged' ? 'count' : 'damaged')}
                >
                  Damaged
                </Button>
                <Button
                  type="button"
                  variant={mode === 'wrong' ? 'destructive' : 'outline'}
                  size="sm"
                  className="h-9"
                  onClick={() => setMode(mode === 'wrong' ? 'count' : 'wrong')}
                >
                  Wrong Item
                </Button>
              </div>
            )}

            {(mode === 'damaged' || damagedQty > 0) && (
              <div className="flex items-center justify-between gap-2 bg-red-50 rounded-lg p-2 border border-red-200">
                <span className="text-xs font-semibold text-red-800">Damaged Pcs (not added to shelf):</span>
                <Input
                  type="number"
                  min={0}
                  value={damagedQty}
                  onChange={(e) => setDamagedQty(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  className="w-20 h-9 text-center font-bold bg-white"
                />
              </div>
            )}

            {(mode === 'wrong' || wrongQty > 0) && (
              <div className="flex items-center justify-between gap-2 bg-orange-50 rounded-lg p-2 border border-orange-200">
                <span className="text-xs font-semibold text-orange-800">Wrong Item Pcs (not added to shelf):</span>
                <Input
                  type="number"
                  min={0}
                  value={wrongQty}
                  onChange={(e) => setWrongQty(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  className="w-20 h-9 text-center font-bold bg-white"
                />
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2">
          <div className="flex items-center gap-2">
            <Split className="w-4 h-4 text-amber-700 shrink-0" />
            <Label htmlFor={`split-${item.id}`} className="text-xs font-medium text-amber-950 cursor-pointer">
              Waiting on another split box (don&apos;t open refund claim yet)
            </Label>
          </div>
          <Switch id={`split-${item.id}`} checked={isSplitWaiting} onCheckedChange={setIsSplitWaiting} />
        </div>

        {(isDiscrepancy || photos.length > 0) && (
          <div className="space-y-2">
            {item.condition === 'short' && !isSplitWaiting && photos.length === 0 && (
              <div className="rounded-md bg-red-50 border border-red-200 px-2.5 py-2 text-xs text-red-800 font-semibold">
                Short by {Math.max(0, (item.expectedQty || 0) - item.receivedQty)} pcs — take unboxing proof photo now and tap Update Count.
              </div>
            )}
            <PddPhotoCaptureButton
              folder={`parcel-${item.parcelId}`}
              photos={photos}
              onUploaded={(p) => setPhotos((prev) => [...prev, p])}
              onRemove={(path) => setPhotos((prev) => prev.filter((x) => x.path !== path))}
              label="Take Proof Photo"
              required={isDiscrepancy}
            />
          </div>
        )}

        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional note (e.g. broken lid, wrong color)..."
          className="h-10 text-sm"
        />

        {localError && <p className="text-xs font-medium text-red-600">{localError}</p>}

        <Button
          type="button"
          disabled={busy}
          onClick={() => submitSave()}
          className="w-full h-11 font-bold bg-indigo-600 hover:bg-indigo-700"
        >
          {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
          {item.condition === 'pending' ? 'Verify & Save Count' : 'Update Count'}
        </Button>
      </CardContent>
    </Card>
  );
}
