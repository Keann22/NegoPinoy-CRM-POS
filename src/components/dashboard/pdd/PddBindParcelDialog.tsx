'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { AlertTriangle, Link2, Loader2, ScanBarcode, Search } from 'lucide-react';
import type { UnboxBindablePo } from '@/types';
import { PddBarcodeScannerModal } from './PddBarcodeScannerModal';
import { PddPhotoCaptureButton } from './PddPhotoCaptureButton';

interface PddBindParcelDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bindablePos: UnboxBindablePo[];
  busy: boolean;
  initialTrackingNo?: string;
  packageId?: string;
  onSearchPos: (q: string) => Promise<UnboxBindablePo[]>;
  onBind: (input: { trackingOrOrder?: string | null; poId?: string | null; labelPhotoPath?: string | null }) => Promise<unknown>;
  onLogExtra?: (input: { chinaTrackingNo: string; labelPhotoPath?: string | null; notes?: string | null }) => Promise<unknown>;
}

export function PddBindParcelDialog({
  open,
  onOpenChange,
  bindablePos,
  busy,
  initialTrackingNo = '',
  packageId,
  onSearchPos,
  onBind,
  onLogExtra,
}: PddBindParcelDialogProps) {
  const [trackingInput, setTrackingInput] = useState(initialTrackingNo);
  const [poQuery, setPoQuery] = useState('');
  const [extraNotes, setExtraNotes] = useState('');
  const [labelPhoto, setLabelPhoto] = useState<{ path: string; url: string } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      if (initialTrackingNo) setTrackingInput(initialTrackingNo);
      setError(null);
    } else {
      setExtraNotes('');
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

  const handleLogExtra = async () => {
    if (!onLogExtra) return;
    const code = trackingInput.trim();
    if (!code) {
      setError('Enter or scan the China tracking # on the extra box first.');
      return;
    }
    setError(null);
    try {
      await onLogExtra({
        chinaTrackingNo: code,
        labelPhotoPath: labelPhoto?.path || null,
        notes: extraNotes.trim() || null,
      });
      setTrackingInput('');
      onOpenChange(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to log extra box.');
    }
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

            <div className="pt-2 border-t space-y-2">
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

            {onLogExtra && (
              <div className="pt-3 border-t space-y-2 rounded-lg bg-amber-50/70 border border-amber-200 p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  Not matching any open PO? Log as Extra / Unexpected Box
                </div>
                <Input
                  value={extraNotes}
                  onChange={(e) => setExtraNotes(e.target.value)}
                  placeholder="Note (e.g. 2nd Washing Machine Base box — extra)"
                  className="h-9 text-xs bg-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PddPhotoCaptureButton
                    folder={packageId ? `bag-${packageId}-extra` : 'extra-box'}
                    photos={labelPhoto ? [labelPhoto] : []}
                    onUploaded={(p) => setLabelPhoto(p)}
                    label={labelPhoto ? 'Retake Label Photo' : 'Snap Box Label Photo'}
                    compact
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || !trackingInput.trim()}
                    onClick={handleLogExtra}
                    className="h-9 border-amber-400 bg-amber-100 text-amber-950 hover:bg-amber-200 font-semibold"
                  >
                    Log as Extra / Unexpected Box
                  </Button>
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
