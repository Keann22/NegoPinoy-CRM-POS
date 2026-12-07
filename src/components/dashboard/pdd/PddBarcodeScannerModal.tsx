'use client';

import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Camera, Loader2, ScanBarcode, X } from 'lucide-react';
import { probeCameraAccess, type CameraError } from '@/lib/camera-error';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';

interface PddBarcodeScannerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  onDetected: (code: string) => void;
}

export function PddBarcodeScannerModal({
  open,
  onOpenChange,
  title = 'Scan Waybill or Tracking Barcode',
  onDetected,
}: PddBarcodeScannerModalProps) {
  const [manualCode, setManualCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState<CameraError | null>(null);
  const [scanHint, setScanHint] = useState<string | null>(null);
  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);
  const readerId = 'pdd-barcode-reader';

  const stopCamera = async () => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    if (inst) {
      try {
        await inst.stop();
      } catch {
        // ignore if already stopped
      }
      try {
        inst.clear();
      } catch {
        // ignore
      }
    }
    setScanning(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setCameraError(null);
      return;
    }

    let cancelled = false;
    const startCamera = async () => {
      const probe = await probeCameraAccess();
      if (cancelled) return;
      if (probe) {
        setCameraError(probe);
        return;
      }
      setCameraError(null);
      setScanning(true);
      setScanHint(null);

      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
      const { isValidTrackingBarcode } = await import('@/lib/pdd-tracking-classifier');
      if (cancelled) return;

      // Wait a tick for dialog DOM element to mount
      await new Promise((r) => setTimeout(r, 150));
      if (cancelled || !document.getElementById(readerId)) return;

      const html5Qr = new Html5Qrcode(readerId, {
        formatsToSupport: [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.CODE_93,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.ITF,
          Html5QrcodeSupportedFormats.CODABAR,
        ],
        // Phone's built-in barcode reader when the browser has one (Android Chrome): much faster on long 1D labels.
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      scannerRef.current = html5Qr;
      try {
        await html5Qr.start(
          { facingMode: 'environment' },
          // Wide, short box: China box barcodes are long, and a 260px box cut them off.
          { fps: 15, qrbox: (w: number, h: number) => ({ width: Math.max(200, Math.floor(w * 0.9)), height: Math.max(80, Math.floor(Math.min(h * 0.45, 170))) }) },
          (decodedText) => {
            const clean = decodedText.trim();
            if (!clean) return;
            if (!isValidTrackingBarcode(clean)) {
              setScanHint('Ignored 2D/non-tracking code — aim at the 1D barcode under the tracking number.');
              return;
            }
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(80); // read! (Android; iPhone has no vibrate)
            stopCamera();
            onOpenChange(false);
            onDetected(clean);
          },
          () => {
            // ignore frame decode misses
          }
        );
      } catch (err: unknown) {
        if (!cancelled) {
          setScanning(false);
          setCameraError({
            title: 'Could not start rear camera',
            steps: [
              err instanceof Error ? err.message : 'Camera permission or hardware error.',
              'Allow camera access in your browser settings, or type/paste the tracking number below.',
            ],
          });
        }
      }
    };

    startCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, onDetected, onOpenChange]);

  const cls = classifyTrackingCode(manualCode);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = manualCode.trim();
    if (!val) return;
    stopCamera();
    onOpenChange(false);
    setManualCode('');
    onDetected(val);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md w-[95vw] p-4 rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ScanBarcode className="w-5 h-5 text-indigo-600" />
            {title}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="relative rounded-lg overflow-hidden bg-slate-950 min-h-[220px] flex items-center justify-center">
            <div id={readerId} className="w-full" />
            {!scanning && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-white gap-2">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span className="text-xs">Starting rear camera...</span>
              </div>
            )}
            {cameraError && (
              <div className="p-4 text-center text-white space-y-2">
                <Camera className="w-8 h-8 mx-auto text-amber-400" />
                <p className="text-sm font-semibold">{cameraError.title}</p>
                <p className="text-xs text-slate-300">{cameraError.steps[0]}</p>
              </div>
            )}
          </div>

          {scanHint && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
              {scanHint}
            </p>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Or type / paste tracking #</span>
              {manualCode.trim() && (
                <Badge variant="outline" className="text-[11px]">
                  {cls.label}
                </Badge>
              )}
            </div>
            <div className="flex gap-2">
              <Input
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="e.g. 910661361587 or JT..."
                className="h-11 text-base"
              />
              <Button type="submit" className="h-11 px-4 bg-indigo-600 hover:bg-indigo-700" disabled={!manualCode.trim()}>
                Open
              </Button>
            </div>
          </form>

          <Button
            type="button"
            variant="ghost"
            className="w-full h-10 text-muted-foreground"
            onClick={() => onOpenChange(false)}
          >
            <X className="w-4 h-4 mr-1" /> Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
