'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Link2,
  Loader2,
  PackageCheck,
  PackageOpen,
  ScanBarcode,
  X,
} from 'lucide-react';
import type { UnboxManifest } from '@/types';
import type { InnerScanBanner } from '@/hooks/usePddUnbox';
import { PddPhotoCaptureButton } from './PddPhotoCaptureButton';
import { PddParcelEmptyCard } from './PddParcelEmptyCard';
import { PddStickerScanButton } from './PddStickerScanButton';
import { PddUnboxItemCard } from './PddUnboxItemCard';
import { PlatformBadge } from './PlatformFilterPills';

interface PddBagManifestViewProps {
  manifest: UnboxManifest;
  isManagement: boolean;
  busy: boolean;
  focusedParcelId: string | null;
  lastInnerScanBanner: InnerScanBanner | null;
  onDismissBanner: () => void;
  onSwitchBag: () => void;
  onOpenBind: () => void;
  onOpenBindForTracking: (chinaTrackingNo: string) => void;
  onOpenInnerScanner: () => void;
  onSubmitInnerCode: (code: string) => Promise<unknown>;
  onSaveOuterPhoto: (path: string) => Promise<unknown>;
  onScanOuterSticker: (imageBase64: string) => Promise<unknown>;
  onReconcileItem: Parameters<typeof PddUnboxItemCard>[0]['onSave'];
  onCompleteBag: () => Promise<void>;
  onTransferTo3c: (packageId: string) => Promise<unknown>;
}

export function PddBagManifestView({
  manifest,
  isManagement,
  busy,
  focusedParcelId,
  lastInnerScanBanner,
  onDismissBanner,
  onSwitchBag,
  onOpenBind,
  onOpenBindForTracking,
  onOpenInnerScanner,
  onSubmitInnerCode,
  onSaveOuterPhoto,
  onScanOuterSticker,
  onReconcileItem,
  onCompleteBag,
  onTransferTo3c,
}: PddBagManifestViewProps) {
  const [innerInput, setInnerInput] = useState('');

  useEffect(() => {
    if (!focusedParcelId) return;
    const el = document.getElementById(`parcel-${focusedParcelId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusedParcelId]);

  const handleInnerFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = innerInput.trim();
    if (!clean) return;
    setInnerInput('');
    await onSubmitInnerCode(clean);
  };

  const isShopee = manifest.package.platform === 'Shopee';
  const isClosed = manifest.package.status === 'completed' || manifest.package.status === 'discrepancy';
  const pendingParcelsCount = manifest.parcels.filter((p) =>
    p.items.some((i) => i.condition === 'pending')
  ).length;
  const scannedCount = manifest.parcels.filter((p) => Boolean(p.scannedAt)).length;
  const totalBoxes = manifest.parcels.length;

  return (
    <div className="space-y-4">
      <Card className={isShopee ? 'border-orange-200 bg-orange-50/40' : 'border-indigo-200 bg-indigo-50/40'}>
        <CardContent className="p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <PackageOpen className={`w-5 h-5 ${isShopee ? 'text-orange-600' : 'text-indigo-600'}`} />
                <PlatformBadge platform={manifest.package.platform} />
                <span className="font-bold text-base">{manifest.package.phTrackingNo}</span>
                <Badge variant="outline">{manifest.package.courier}</Badge>
                {isShopee && (
                  <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px]">
                    Direct to 3C
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {isShopee
                  ? `Receiving straight into 3C stock · ${totalBoxes} parcel${totalBoxes === 1 ? '' : 's'}`
                  : `${totalBoxes} China box${totalBoxes === 1 ? '' : 'es'} linked · ${scannedCount}/${totalBoxes} scanned`}
                {manifest.package.unboxedByName ? ` · Unboxed by ${manifest.package.unboxedByName}` : ''}
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onOpenBind} className="h-10">
                <Link2 className="w-4 h-4 mr-1" /> {isShopee ? 'Link PO / Product' : 'Link Box / PO'}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onSwitchBag} className="h-10">
                Switch
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isShopee ? (
              <PddPhotoCaptureButton
                folder={`bag-${manifest.package.id}`}
                photos={
                  manifest.package.outerPhotoPath
                    ? [{ path: manifest.package.outerPhotoPath, url: manifest.package.outerPhotoUrl || '' }]
                    : []
                }
                onUploaded={(p) => onSaveOuterPhoto(p.path)}
                label={manifest.package.outerPhotoPath ? 'Retake Outer Bag Photo' : 'Snap Outer Waybill Photo'}
                compact
              />
            ) : (
              // One photo of the J&T sticker: saved as the bag's proof AND read for the box numbers.
              // A plain photo button here was used instead of the sticker read (2026-12-07), so bags stayed empty.
              <>
                <PddStickerScanButton
                  onScanSticker={onScanOuterSticker}
                  size="sm"
                  label={manifest.package.outerPhotoPath ? 'Retake Sticker Photo (Load Boxes)' : 'Snap Outer Sticker (Load Boxes)'}
                  className="h-9 bg-indigo-600 hover:bg-indigo-700 text-xs font-semibold"
                />
                {manifest.package.outerPhotoUrl && (
                  <a href={manifest.package.outerPhotoUrl} target="_blank" rel="noreferrer" className="text-xs text-indigo-700 underline">
                    View sticker photo
                  </a>
                )}
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {lastInnerScanBanner && (
        <div
          className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs font-medium ${
            lastInnerScanBanner.tone === 'green'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : lastInnerScanBanner.tone === 'blue'
                ? 'bg-blue-50 border-blue-200 text-blue-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="space-y-1.5">
            <span className="flex items-center gap-1.5">
              {lastInnerScanBanner.checking && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
              {lastInnerScanBanner.message}
            </span>
            {(lastInnerScanBanner.unlinkedCodes || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {lastInnerScanBanner.unlinkedCodes!.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => onOpenBindForTracking(code)}
                    className="rounded-md border border-amber-300 bg-white px-2 py-1 font-mono text-[11px] hover:bg-amber-100"
                  >
                    {code} · Link
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onDismissBanner}
            className="opacity-70 hover:opacity-100 shrink-0"
            aria-label="Dismiss scan message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!isShopee && (
      <Card className="border-slate-200">
        <CardContent className="p-3">
          <form onSubmit={handleInnerFormSubmit} className="flex gap-2">
            <Input
              value={innerInput}
              onChange={(e) => setInnerInput(e.target.value)}
              placeholder="Stage 2: Scan or type inner China box tracking #..."
              className="h-11 text-sm"
            />
            <Button
              type="button"
              variant="outline"
              onClick={onOpenInnerScanner}
              disabled={busy}
              className="h-11 px-3 shrink-0"
              title="Scan inner China box barcode"
            >
              <ScanBarcode className="w-5 h-5" />
            </Button>
            <Button
              type="submit"
              disabled={busy || !innerInput.trim()}
              className="h-11 px-4 bg-indigo-600 hover:bg-indigo-700 shrink-0"
            >
              Check Box
            </Button>
          </form>
        </CardContent>
      </Card>
      )}

      {manifest.parcels.length === 0 ? (
        <Card>
          <CardContent className="p-6 text-center space-y-3">
            <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
            <p className="text-sm font-semibold">No China parcels linked to this PH bag yet.</p>
            <p className="text-xs text-muted-foreground">
              {isShopee
                ? 'Link the PO, or scan the parcel below.'
                : 'No order has this J&T number yet (Pinduoduo often hides it). Snap the outer J&T sticker: the box numbers printed on it load the contents. Or scan an inner box below.'}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {!isShopee && (
                <PddStickerScanButton
                  onScanSticker={onScanOuterSticker}
                  className="h-11 bg-indigo-600 hover:bg-indigo-700 font-semibold"
                />
              )}
              <Button type="button" variant={isShopee ? 'default' : 'outline'} onClick={onOpenBind} className="h-11">
                <Link2 className="w-4 h-4 mr-2" /> Link China Box / Open PO
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        manifest.parcels.map((parcel, idx) => {
          const isFocused = focusedParcelId === parcel.id;
          return (
            <div
              key={parcel.id}
              id={`parcel-${parcel.id}`}
              className={`space-y-2 rounded-xl transition ${
                isFocused ? 'ring-2 ring-indigo-500 bg-indigo-50/40 p-2' : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                  <Badge variant="secondary">Box {idx + 1}</Badge>
                  <span>{parcel.chinaTrackingNo ? `CN: ${parcel.chinaTrackingNo}` : 'Unnumbered China Box'}</span>
                  {parcel.scannedAt ? (
                    <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px]">
                      <CheckCircle2 className="w-3 h-3 mr-1" /> Scanned
                    </Badge>
                  ) : !parcel.isExtraUnlinked ? (
                    <Badge variant="outline" className="text-[10px] text-slate-500">
                      Not yet scanned
                    </Badge>
                  ) : null}
                  {parcel.isExtraUnlinked && parcel.items.length === 0 && (
                    <Badge className="bg-amber-100 text-amber-900 border-amber-300 text-[10px]">
                      Extra / Unlinked Box
                    </Badge>
                  )}
                  {parcel.isExtraUnlinked && parcel.items.length > 0 && (
                    <Badge className="bg-teal-100 text-teal-900 border-teal-300 text-[10px]">
                      Direct Entry · No PO
                    </Badge>
                  )}
                  {isManagement && parcel.platformOrderNo && (
                    <span className="text-muted-foreground">· Order {parcel.platformOrderNo}</span>
                  )}
                  {isManagement && parcel.supplierName && (
                    <span className="text-muted-foreground">· {parcel.supplierName}</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {parcel.isExtraUnlinked && parcel.items.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => onOpenBindForTracking(parcel.chinaTrackingNo || '')}
                    >
                      + Add Product
                    </Button>
                  )}
                  <Badge variant="outline" className="text-[11px] capitalize">
                    {parcel.status.replace(/_/g, ' ')}
                  </Badge>
                </div>
              </div>

              {parcel.items.length === 0 ? (
                <PddParcelEmptyCard parcel={parcel} onOpenBindForTracking={onOpenBindForTracking} />
              ) : (
                parcel.items.map((item) => (
                  <PddUnboxItemCard
                    key={item.id}
                    item={item}
                    isManagement={isManagement}
                    busy={busy}
                    onSave={onReconcileItem}
                  />
                ))
              )}
            </div>
          );
        })
      )}

      {manifest.parcels.length > 0 && (
        <Card className="border-slate-300">
          <CardContent className="p-3 sm:p-4 space-y-2">
            {pendingParcelsCount > 0 && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                <strong>{pendingParcelsCount} parcel(s)</strong> still have unverified items. Completing now will flag a box nobody opened as <strong>Missing from Bag</strong>, and lines nobody counted in an opened box as <strong>Short</strong>, for the 7-day Refund Guard.
              </p>
            )}
            {manifest.package.handoffStatus !== 'transferred_to_3c' && (
              <Button
                type="button"
                disabled={busy}
                onClick={onCompleteBag}
                variant={isClosed ? 'outline' : 'default'}
                className={
                  isClosed
                    ? 'w-full h-10 text-sm font-semibold'
                    : 'w-full h-12 text-base font-bold bg-emerald-600 hover:bg-emerald-700'
                }
              >
                <PackageCheck className="w-5 h-5 mr-2" />
                {isClosed
                  ? 'Update Status (after changes)'
                  : isShopee
                    ? 'Complete Shopee Unbox (Receive into 3C)'
                    : 'Complete Bag Unbox'}
              </Button>
            )}
            {manifest.package.handoffStatus === 'ready_for_3c' && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => onTransferTo3c(manifest.package.id)}
                className="w-full h-11 font-bold bg-indigo-600 hover:bg-indigo-700"
              >
                <ArrowRight className="w-4 h-4 mr-2" />
                Move Bag to 3C (4A → 3C)
              </Button>
            )}
            {manifest.package.handoffStatus === 'transferred_to_3c' && (
              <div className="rounded-md bg-emerald-50 border border-emerald-200 p-2 text-xs text-emerald-800 font-medium text-center">
                Transferred to 3C{manifest.package.transferredTo3cByName ? ` by ${manifest.package.transferredTo3cByName}` : ''}.
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {!isShopee && manifest.package.status !== 'completed' && (
        <div className="sticky bottom-2 z-20 bg-white/95 backdrop-blur border border-slate-200 shadow-lg rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-700 px-1">
            Scanned {scannedCount} / {totalBoxes} box{totalBoxes === 1 ? '' : 'es'}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onOpenBind} className="h-10">
              <Link2 className="w-4 h-4 mr-1" /> Link / Extra
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={onOpenInnerScanner}
              disabled={busy}
              className="h-10 bg-indigo-600 hover:bg-indigo-700 font-semibold"
            >
              {busy ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <ScanBarcode className="w-4 h-4 mr-1.5" />}
              {busy ? 'Please wait…' : 'Scan Inner China Box'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
