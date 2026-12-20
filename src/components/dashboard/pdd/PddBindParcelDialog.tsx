'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Link2, Loader2, Package, PackagePlus, ScanBarcode, Search, Sparkles } from 'lucide-react';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import type {
  UnboxBindablePo,
  UnboxOpenPoMatch,
  UnboxParcel,
  UnboxSampleInfo,
  UnboxSearchProduct,
} from '@/types';
import { PddBarcodeScannerModal } from './PddBarcodeScannerModal';
import { PddDirectProductTab } from './PddDirectProductTab';
import { PddLikelyOrdersList } from './PddLikelyOrdersList';

interface PddBindParcelDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bindablePos: UnboxBindablePo[];
  bagParcels: UnboxParcel[];
  busy: boolean;
  isManagement?: boolean;
  initialTrackingNo?: string;
  packageId?: string;
  unencodedMatch?: (UnboxSampleInfo & { chinaTrackingNo: string }) | null;
  onAttachSampleInBag?: (input: { reviewId: string; chinaTrackingNo?: string | null }) => Promise<unknown>;
  onSearchPos: (q: string) => Promise<UnboxBindablePo[]>;
  onSearchProducts: (q: string) => Promise<UnboxSearchProduct[]>;
  onMatchOpenPos: (productId: string, excludePoItemIds: string[]) => Promise<UnboxOpenPoMatch[]>;
  onBind: (input: { trackingOrOrder?: string | null; poId?: string | null; labelPhotoPath?: string | null }) => Promise<unknown>;
  onAddUnlinkedProduct: (input: {
    chinaTrackingNo?: string | null;
    productId: string;
    qty: number;
    labelPhotoPath?: string | null;
    notes?: string | null;
  }) => Promise<unknown>;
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
  onLogExtra?: (input: { chinaTrackingNo: string; labelPhotoPath?: string | null; notes?: string | null }) => Promise<unknown>;
  onGoToBagItem?: (parcelId: string) => void;
}

export function PddBindParcelDialog({
  open,
  onOpenChange,
  bindablePos,
  bagParcels,
  busy,
  isManagement = false,
  initialTrackingNo = '',
  packageId,
  unencodedMatch,
  onAttachSampleInBag,
  onSearchPos,
  onSearchProducts,
  onMatchOpenPos,
  onBind,
  onAddUnlinkedProduct,
  onReceiveSplitBagItem,
  onReceiveOntoOpenPo,
  onLogExtra,
  onGoToBagItem,
}: PddBindParcelDialogProps) {
  const [tab, setTab] = useState<'product' | 'po'>(initialTrackingNo ? 'product' : 'po');
  const [trackingInput, setTrackingInput] = useState(initialTrackingNo);
  const [poQuery, setPoQuery] = useState('');
  const [labelPhoto, setLabelPhoto] = useState<{ path: string; url: string } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      if (initialTrackingNo) {
        setTrackingInput(initialTrackingNo);
        setTab('product');
      } else {
        setTab('po');
      }
      setError(null);
    } else {
      setLabelPhoto(null);
    }
  }, [open, initialTrackingNo]);

  const handleBindCode = async (code: string) => {
    setError(null);
    try {
      await onBind({ trackingOrOrder: code, labelPhotoPath: labelPhoto?.path || null });
      setTrackingInput('');
      onOpenChange(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No matching open PO or parcel found.');
    }
  };

  const handleBindPo = async (poId: string) => {
    setError(null);
    try {
      await onBind({
        poId,
        trackingOrOrder: trackingInput.trim() || null,
        labelPhotoPath: labelPhoto?.path || null,
      });
      setTrackingInput('');
      onOpenChange(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to bind PO to bag.');
    }
  };

  const handleReceiveProduct = async (input: {
    chinaTrackingNo?: string | null;
    productId: string;
    qty: number;
    labelPhotoPath?: string | null;
    notes?: string | null;
  }) => {
    await onAddUnlinkedProduct(input);
    setTrackingInput('');
    onOpenChange(false);
  };

  const handleLogExtraFromTab = async (input: {
    chinaTrackingNo: string;
    labelPhotoPath?: string | null;
    notes?: string | null;
  }) => {
    if (!onLogExtra) return;
    await onLogExtra(input);
    setTrackingInput('');
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg w-[95vw] p-4 rounded-xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Link2 className="w-5 h-5 text-indigo-600" />
              Link China Box / Open PO to Bag
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-3 overflow-y-auto pr-1">
            <div className="flex gap-2">
              <Input
                value={trackingInput}
                onChange={(e) => setTrackingInput(e.target.value)}
                placeholder="Scan or paste China tracking #..."
                className="h-11"
              />
              <Button
                type="button"
                variant="outline"
                className="h-11 px-3 shrink-0"
                onClick={() => setScannerOpen(true)}
              >
                <ScanBarcode className="w-5 h-5" />
              </Button>
              <Button
                type="button"
                disabled={busy || !trackingInput.trim()}
                className="h-11 px-4 bg-indigo-600 hover:bg-indigo-700 shrink-0"
                onClick={() => handleBindCode(trackingInput.trim())}
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Bind'}
              </Button>
            </div>

            {error && <p className="text-xs font-medium text-red-600">{error}</p>}

            {unencodedMatch && onAttachSampleInBag && (
              <div className="rounded-lg border border-violet-300 bg-violet-50/60 p-3 space-y-2">
                <div className="flex items-start gap-2.5">
                  {unencodedMatch.thumbUrl ? (
                    <ZoomableImage
                      useStandardImg
                      src={unencodedMatch.thumbUrl}
                      alt={unencodedMatch.title}
                      className="w-12 h-12 rounded-md object-cover border border-violet-200 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-md bg-white border border-violet-200 flex items-center justify-center shrink-0">
                      <Package className="w-5 h-5 text-violet-400" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge className="bg-violet-100 text-violet-900 border-violet-300 text-[10px]">
                        <Sparkles className="w-3 h-3 mr-1" /> Found in PDD Sync (No PO yet)
                      </Badge>
                      <Badge variant="outline" className="bg-white text-[10px]">Qty ×{unencodedMatch.qty}</Badge>
                    </div>
                    <p className="font-semibold text-slate-900 line-clamp-2">{unencodedMatch.title}</p>
                    {unencodedMatch.spec && (
                      <p className="text-[11px] text-slate-600">{unencodedMatch.spec}</p>
                    )}
                    {isManagement && (unencodedMatch.platformOrderNo || unencodedMatch.unitPricePhp) && (
                      <p className="text-[11px] text-violet-800">
                        {unencodedMatch.platformOrderNo ? `Order ${unencodedMatch.platformOrderNo}` : ''}
                        {unencodedMatch.platformOrderNo && unencodedMatch.unitPricePhp ? ' · ' : ''}
                        {unencodedMatch.unitPricePhp ? `₱${unencodedMatch.unitPricePhp}` : ''}
                      </p>
                    )}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setError(null);
                    try {
                      await onAttachSampleInBag({
                        reviewId: unencodedMatch.reviewId,
                        chinaTrackingNo: unencodedMatch.chinaTrackingNo,
                      });
                      setTrackingInput('');
                      onOpenChange(false);
                    } catch (e: unknown) {
                      setError(e instanceof Error ? e.message : 'Failed to add live test sample');
                    }
                  }}
                  className="w-full h-9 bg-violet-600 hover:bg-violet-700 text-xs font-semibold"
                >
                  <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                  Add to Bag as Live Test Sample (No Stock)
                </Button>
              </div>
            )}

            {trackingInput.trim().length >= 8 && (
              <PddLikelyOrdersList
                boxNo={trackingInput.trim()}
                packageId={packageId}
                busy={busy}
                onPick={handleBindPo}
                onGoToBagItem={
                  onGoToBagItem
                    ? (parcelId) => {
                        setTrackingInput('');
                        onOpenChange(false);
                        onGoToBagItem(parcelId);
                      }
                    : undefined
                }
              />
            )}

            <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setTab('product')}
                className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition ${
                  tab === 'product' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <PackagePlus className="w-3.5 h-3.5" /> Receive Product
              </button>
              <button
                type="button"
                onClick={() => setTab('po')}
                className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition ${
                  tab === 'po' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" /> Link Open PO
              </button>
            </div>

            {tab === 'product' ? (
              <PddDirectProductTab
                trackingNo={trackingInput}
                packageId={packageId}
                bagParcels={bagParcels}
                busy={busy}
                labelPhoto={labelPhoto}
                onLabelPhotoChange={setLabelPhoto}
                onSearchProducts={onSearchProducts}
                onMatchOpenPos={onMatchOpenPos}
                onGoToBagItem={
                  onGoToBagItem
                    ? (parcelId) => {
                        setTrackingInput('');
                        onOpenChange(false);
                        onGoToBagItem(parcelId);
                      }
                    : undefined
                }
                onReceiveSplitBagItem={async (input) => {
                  await onReceiveSplitBagItem(input);
                  setTrackingInput('');
                  onOpenChange(false);
                }}
                onReceiveOntoOpenPo={async (input) => {
                  await onReceiveOntoOpenPo(input);
                  setTrackingInput('');
                  onOpenChange(false);
                }}
                onReceiveProduct={handleReceiveProduct}
                onLogExtra={onLogExtra ? handleLogExtraFromTab : undefined}
              />
            ) : (
              <div className="pt-1 space-y-2">
                <div className="flex items-center gap-2">
                  <Search className="w-4 h-4 text-muted-foreground" />
                  <Input
                    value={poQuery}
                    onChange={(e) => {
                      setPoQuery(e.target.value);
                      onSearchPos(e.target.value);
                    }}
                    placeholder="Or search open China orders by product / tracking..."
                    className="h-10 text-sm"
                  />
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {bindablePos.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-6">
                      No open China import orders match.
                    </p>
                  ) : (
                    bindablePos.map((po) => (
                      <div
                        key={po.poId}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-lg border bg-slate-50"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-xs font-semibold truncate">{po.itemsSummary}</p>
                          <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                            <Badge variant="outline" className="text-[10px]">
                              {po.openQty} pcs open
                            </Badge>
                            {po.trackingNo && <span>Track: {po.trackingNo}</span>}
                            {po.platformOrderNo && <span>Order: {po.platformOrderNo}</span>}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => handleBindPo(po.poId)}
                          className="h-9 shrink-0 bg-emerald-600 hover:bg-emerald-700"
                        >
                          Add to Bag
                        </Button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <PddBarcodeScannerModal
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Scan China Box Label"
        onDetected={(code) => {
          setTrackingInput(code);
          handleBindCode(code);
        }}
      />
    </>
  );
}
