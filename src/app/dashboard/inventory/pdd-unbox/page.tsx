'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  ScanBarcode,
  ShieldAlert,
} from 'lucide-react';
import { usePddUnbox } from '@/hooks/usePddUnbox';
import { PddBarcodeScannerModal } from '@/components/dashboard/pdd/PddBarcodeScannerModal';
import { PddBindParcelDialog } from '@/components/dashboard/pdd/PddBindParcelDialog';
import { PddHandoffQueueCard } from '@/components/dashboard/pdd/PddHandoffQueueCard';
import { PddBagManifestView } from '@/components/dashboard/pdd/PddBagManifestView';
import { PlatformBadge, PlatformFilterPills, type PlatformFilterValue } from '@/components/dashboard/pdd/PlatformFilterPills';

export default function PddUnboxPage() {
  const {
    packages,
    warehouses,
    selectedWarehouseId,
    setSelectedWarehouseId,
    bindablePos,
    manifest,
    setManifest,
    isManagement,
    loading,
    busy,
    error,
    focusedParcelId,
    setFocusedParcelId,
    lastInnerScanBanner,
    setLastInnerScanBanner,
    unencodedMatch,
    setUnencodedMatch,
    openBag,
    bindParcel,
    reconcileItem,
    completeBag,
    transferBagTo3c,
    saveOuterPhoto,
    scanInnerParcel,
    logExtraParcel,
    searchPos,
    searchProducts,
    matchOpenPosForProduct,
    addUnlinkedProduct,
    receiveSplitBagItem,
    receiveOntoOpenPo,
    scanOuterSticker,
    attachSampleInBag,
    markSampleChecked,
  } = usePddUnbox();

  const [waybillInput, setWaybillInput] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerMode, setScannerMode] = useState<'outer_bag' | 'inner_box'>('outer_bag');
  const [bindOpen, setBindOpen] = useState(false);
  const [bindInitialTracking, setBindInitialTracking] = useState('');
  const [completionMsg, setCompletionMsg] = useState<string | null>(null);
  const [platformFilter, setPlatformFilter] = useState<PlatformFilterValue>('all');

  const pkgCounts = {
    all: packages.length,
    Pinduoduo: packages.filter((p) => (p.platform || 'Pinduoduo') === 'Pinduoduo').length,
    Shopee: packages.filter((p) => p.platform === 'Shopee').length,
  };
  const visiblePackages = packages.filter(
    (p) => platformFilter === 'all' || (p.platform || 'Pinduoduo') === platformFilter
  );

  const handleOpen = async (code: string) => {
    setCompletionMsg(null);
    const clean = code.trim();
    if (!clean) return;
    try {
      await openBag(clean);
      setWaybillInput('');
    } catch {
      // usePddUnbox already surfaces the error message
    }
  };

  const handleInnerScan = async (code: string) => {
    setCompletionMsg(null);
    const clean = code.trim();
    if (!clean) return;
    try {
      const res = await scanInnerParcel(clean);
      if (res.outcome === 'not_found') {
        setBindInitialTracking(res.chinaTrackingNo);
        setBindOpen(true);
      }
    } catch {
      // usePddUnbox already surfaces the error message in error + lastInnerScanBanner
    }
  };

  const handleComplete = async () => {
    const res = await completeBag();
    const shortLines = Number(res.short_lines_count || 0);
    if (res.missing_parcels_count > 0 || shortLines > 0) {
      const parts = [
        res.missing_parcels_count > 0 ? `${res.missing_parcels_count} missing parcel(s)` : '',
        shortLines > 0 ? `${shortLines} uncounted line(s) marked short` : '',
      ].filter(Boolean);
      setCompletionMsg(
        `Bag closed with ${parts.join(' and ')} flagged to Refund Guard (7-day deadline started).`
      );
    } else if (res.status === 'discrepancy') {
      setCompletionMsg('Bag closed. Shortages / damage already flagged to Refund Guard.');
    } else {
      setCompletionMsg('Bag unboxing completed cleanly.');
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="icon" className="h-9 w-9">
            <Link href="/dashboard/inventory/receive">
              <ArrowLeft className="w-5 h-5" />
            </Link>
          </Button>
          <div>
            <h1 className="text-xl font-bold font-headline">Scan-to-Unbox (PDD &amp; Shopee)</h1>
            <p className="text-xs text-muted-foreground">Scan PH consolidated bag, Shopee waybill, or China box label</p>
          </div>
        </div>
        {isManagement && (
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/inventory/pdd-disputes">
                <ShieldAlert className="w-4 h-4 mr-1 text-red-600" /> Refund Guard
              </Link>
            </Button>
          </div>
        )}
      </div>

      {/* Scanner & Warehouse Bar */}
      <Card>
        <CardContent className="p-3 sm:p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="sm:w-44">
              <Select value={selectedWarehouseId} onValueChange={setSelectedWarehouseId}>
                <SelectTrigger className="h-11 font-semibold">
                  <SelectValue placeholder="Warehouse" />
                </SelectTrigger>
                <SelectContent>
                  {warehouses.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      Receive into {w.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-1 gap-2">
              <Input
                value={waybillInput}
                onChange={(e) => setWaybillInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleOpen(waybillInput);
                }}
                placeholder="Waybill (e.g. SPEPH..., 910661361587) or China #..."
                className="h-11 text-base"
              />
              <Button
                type="button"
                disabled={busy || !waybillInput.trim()}
                onClick={() => handleOpen(waybillInput)}
                className="h-11 px-4 bg-indigo-600 hover:bg-indigo-700 font-semibold"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Open'}
              </Button>
            </div>
          </div>

          <Button
            type="button"
            onClick={() => {
              setScannerMode('outer_bag');
              setScannerOpen(true);
            }}
            className="w-full h-12 text-base font-bold bg-slate-900 hover:bg-slate-800"
          >
            <ScanBarcode className="w-5 h-5 mr-2" />
            Scan Parcel / Bag Barcode with Camera
          </Button>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}
      {completionMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 font-medium">
          {completionMsg}
        </div>
      )}

      {/* Active Bag Manifest */}
      {manifest ? (
        <PddBagManifestView
          manifest={manifest}
          isManagement={isManagement}
          busy={busy}
          focusedParcelId={focusedParcelId}
          lastInnerScanBanner={lastInnerScanBanner}
          onDismissBanner={() => setLastInnerScanBanner(null)}
          onSwitchBag={() => setManifest(null)}
          onOpenBind={() => {
            setBindInitialTracking('');
            setBindOpen(true);
          }}
          onOpenBindForTracking={(code) => {
            setBindInitialTracking(code);
            setBindOpen(true);
          }}
          onOpenInnerScanner={() => {
            setScannerMode('inner_box');
            setScannerOpen(true);
          }}
          onSubmitInnerCode={handleInnerScan}
          onSaveOuterPhoto={saveOuterPhoto}
          onScanOuterSticker={scanOuterSticker}
          onReconcileItem={reconcileItem}
          onMarkSampleChecked={markSampleChecked}
          onCompleteBag={handleComplete}
          onTransferTo3c={transferBagTo3c}
        />
      ) : (
        <div className="space-y-4">
          <PddHandoffQueueCard packages={packages} busy={busy} onTransfer={transferBagTo3c} />
          <Card>
          <CardHeader className="pb-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <CardTitle className="text-base">Recent &amp; Pending Packages</CardTitle>
            <PlatformFilterPills value={platformFilter} onChange={setPlatformFilter} counts={pkgCounts} />
          </CardHeader>
          <CardContent className="p-3 sm:p-4 space-y-2">
            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : visiblePackages.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">
                No packages tracked yet. Scan a waybill above to start.
              </p>
            ) : (
              visiblePackages.map((pkg) => (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => handleOpen(pkg.phTrackingNo)}
                  className="w-full text-left p-3 rounded-lg border hover:bg-slate-50 flex items-center justify-between gap-2 transition"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PlatformBadge platform={pkg.platform} />
                      <span className="font-bold text-sm">{pkg.phTrackingNo}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {pkg.courier}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {pkg.platform === 'Shopee' ? '3C Direct' : pkg.warehouseCode === 'UNIT2' ? '4A' : '3C'}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {pkg.parcelCount} parcel{pkg.parcelCount === 1 ? '' : 's'} · {pkg.pendingCount} pending · {pkg.verifiedCount} verified
                      {pkg.discrepancyCount > 0 ? ` · ${pkg.discrepancyCount} issue` : ''}
                    </p>
                  </div>
                  <Badge
                    className={
                      pkg.status === 'completed'
                        ? 'bg-emerald-100 text-emerald-800'
                        : pkg.status === 'discrepancy'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-indigo-100 text-indigo-800'
                    }
                  >
                    {pkg.status === 'completed' && <CheckCircle2 className="w-3 h-3 mr-1" />}
                    {pkg.status.replace(/_/g, ' ')}
                  </Badge>
                </button>
              ))
            )}
          </CardContent>
        </Card>
        </div>
      )}

      <PddBarcodeScannerModal
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title={scannerMode === 'inner_box' ? 'Scan Inner China Box Barcode' : 'Scan Outer J&T / PH Bag Barcode'}
        onDetected={scannerMode === 'inner_box' ? handleInnerScan : handleOpen}
      />

      <PddBindParcelDialog
        open={bindOpen}
        onOpenChange={(v) => {
          setBindOpen(v);
          if (!v) {
            setBindInitialTracking('');
            setUnencodedMatch(null);
          }
        }}
        bindablePos={bindablePos}
        bagParcels={manifest?.parcels || []}
        busy={busy}
        isManagement={isManagement}
        initialTrackingNo={bindInitialTracking}
        packageId={manifest?.package.id}
        unencodedMatch={unencodedMatch}
        onAttachSampleInBag={attachSampleInBag}
        onSearchPos={searchPos}
        onSearchProducts={searchProducts}
        onMatchOpenPos={matchOpenPosForProduct}
        onBind={bindParcel}
        onAddUnlinkedProduct={addUnlinkedProduct}
        onReceiveSplitBagItem={receiveSplitBagItem}
        onReceiveOntoOpenPo={receiveOntoOpenPo}
        onLogExtra={logExtraParcel}
        onGoToBagItem={(parcelId) => {
          // Reset first so scrolling to the same box twice still works.
          setFocusedParcelId(null);
          setTimeout(() => setFocusedParcelId(parcelId), 50);
        }}
      />
    </div>
  );
}
