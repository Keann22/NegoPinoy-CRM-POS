'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Link2,
  Loader2,
  PackageCheck,
  PackageOpen,
  ScanBarcode,
  ShieldAlert,
} from 'lucide-react';
import { usePddUnbox } from '@/hooks/usePddUnbox';
import { PddBarcodeScannerModal } from '@/components/dashboard/pdd/PddBarcodeScannerModal';
import { PddPhotoCaptureButton } from '@/components/dashboard/pdd/PddPhotoCaptureButton';
import { PddUnboxItemCard } from '@/components/dashboard/pdd/PddUnboxItemCard';
import { PddBindParcelDialog } from '@/components/dashboard/pdd/PddBindParcelDialog';
import { PddHandoffQueueCard } from '@/components/dashboard/pdd/PddHandoffQueueCard';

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
    openBag,
    bindParcel,
    reconcileItem,
    completeBag,
    transferBagTo3c,
    saveOuterPhoto,
    searchPos,
  } = usePddUnbox();

  const [waybillInput, setWaybillInput] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [bindOpen, setBindOpen] = useState(false);
  const [completionMsg, setCompletionMsg] = useState<string | null>(null);

  const handleOpen = async (code: string) => {
    setCompletionMsg(null);
    const clean = code.trim();
    if (!clean) return;
    await openBag(clean);
    setWaybillInput('');
  };

  const handleComplete = async () => {
    const res = await completeBag();
    if (res.missing_parcels_count > 0) {
      setCompletionMsg(
        `Bag closed with ${res.missing_parcels_count} missing parcel(s) flagged to Refund Guard (7-day deadline started).`
      );
    } else {
      setCompletionMsg('Bag unboxing completed cleanly.');
    }
  };

  const pendingParcelsCount = (manifest?.parcels || []).filter((p) =>
    p.items.some((i) => i.condition === 'pending')
  ).length;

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
            <h1 className="text-xl font-bold font-headline">PDD Scan-to-Unbox</h1>
            <p className="text-xs text-muted-foreground">Scan PH consolidated bag or China box label</p>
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
                placeholder="PH waybill (e.g. 910661361587) or China #..."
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
            onClick={() => setScannerOpen(true)}
            className="w-full h-12 text-base font-bold bg-slate-900 hover:bg-slate-800"
          >
            <ScanBarcode className="w-5 h-5 mr-2" />
            Scan Barcode with Phone Camera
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
        <div className="space-y-4">
          <Card className="border-indigo-200 bg-indigo-50/40">
            <CardContent className="p-3 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <PackageOpen className="w-5 h-5 text-indigo-600" />
                    <span className="font-bold text-base">{manifest.package.phTrackingNo}</span>
                    <Badge variant="outline">{manifest.package.courier}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {manifest.parcels.length} China parcel{manifest.parcels.length === 1 ? '' : 's'} linked
                    {manifest.package.unboxedByName ? ` · Unboxed by ${manifest.package.unboxedByName}` : ''}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setBindOpen(true)} className="h-10">
                    <Link2 className="w-4 h-4 mr-1" /> Link Box / PO
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setManifest(null)} className="h-10">
                    Switch Bag
                  </Button>
                </div>
              </div>

              <PddPhotoCaptureButton
                folder={`bag-${manifest.package.id}`}
                photos={
                  manifest.package.outerPhotoPath
                    ? [{ path: manifest.package.outerPhotoPath, url: manifest.package.outerPhotoUrl || '' }]
                    : []
                }
                onUploaded={(p) => saveOuterPhoto(p.path)}
                label={manifest.package.outerPhotoPath ? 'Retake Outer Bag Photo' : 'Snap Outer Waybill Photo'}
                compact
              />
            </CardContent>
          </Card>

          {manifest.parcels.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center space-y-3">
                <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
                <p className="text-sm font-semibold">No China parcels linked to this PH bag yet.</p>
                <p className="text-xs text-muted-foreground">
                  Tap below to scan a China box label inside the bag or pick an open China order.
                </p>
                <Button type="button" onClick={() => setBindOpen(true)} className="h-11 bg-indigo-600 hover:bg-indigo-700">
                  <Link2 className="w-4 h-4 mr-2" /> Link China Box / Open PO
                </Button>
              </CardContent>
            </Card>
          ) : (
            manifest.parcels.map((parcel, idx) => (
              <div key={parcel.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <Badge variant="secondary">Box {idx + 1}</Badge>
                    <span>{parcel.chinaTrackingNo ? `CN: ${parcel.chinaTrackingNo}` : 'Unnumbered China Box'}</span>
                    {isManagement && parcel.platformOrderNo && (
                      <span className="text-muted-foreground">· Order {parcel.platformOrderNo}</span>
                    )}
                    {isManagement && parcel.supplierName && (
                      <span className="text-muted-foreground">· {parcel.supplierName}</span>
                    )}
                  </div>
                  <Badge variant="outline" className="text-[11px] capitalize">
                    {parcel.status.replace(/_/g, ' ')}
                  </Badge>
                </div>

                {parcel.items.map((item) => (
                  <PddUnboxItemCard
                    key={item.id}
                    item={item}
                    isManagement={isManagement}
                    busy={busy}
                    onSave={reconcileItem}
                  />
                ))}
              </div>
            ))
          )}

          {manifest.parcels.length > 0 && (
            <Card className="border-slate-300">
              <CardContent className="p-3 sm:p-4 space-y-2">
                {pendingParcelsCount > 0 && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                    <strong>{pendingParcelsCount} parcel(s)</strong> still have unverified items. Completing now will flag any completely unverified parcel as <strong>Missing from Bag</strong> for the 7-day Refund Guard.
                  </p>
                )}
                <Button
                  type="button"
                  disabled={busy}
                  onClick={handleComplete}
                  className="w-full h-12 text-base font-bold bg-emerald-600 hover:bg-emerald-700"
                >
                  <PackageCheck className="w-5 h-5 mr-2" />
                  Complete Bag Unbox
                </Button>
                {manifest.package.handoffStatus === 'ready_for_3c' && (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => transferBagTo3c(manifest.package.id)}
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
        </div>
      ) : (
        <div className="space-y-4">
          <PddHandoffQueueCard packages={packages} busy={busy} onTransfer={transferBagTo3c} />
          <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Recent &amp; Pending PH Bags</CardTitle>
          </CardHeader>
          <CardContent className="p-3 sm:p-4 space-y-2">
            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : packages.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">
                No consolidated PH bags tracked yet. Scan a waybill above to start.
              </p>
            ) : (
              packages.map((pkg) => (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => handleOpen(pkg.phTrackingNo)}
                  className="w-full text-left p-3 rounded-lg border hover:bg-slate-50 flex items-center justify-between gap-2 transition"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm">{pkg.phTrackingNo}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {pkg.courier}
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
        title="Scan PH Waybill or China Box"
        onDetected={handleOpen}
      />

      <PddBindParcelDialog
        open={bindOpen}
        onOpenChange={setBindOpen}
        bindablePos={bindablePos}
        busy={busy}
        onSearchPos={searchPos}
        onBind={bindParcel}
      />
    </div>
  );
}
