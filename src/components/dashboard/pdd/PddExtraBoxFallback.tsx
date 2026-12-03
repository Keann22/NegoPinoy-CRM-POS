'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AlertTriangle } from 'lucide-react';
import { PddPhotoCaptureButton } from './PddPhotoCaptureButton';

interface PddExtraBoxFallbackProps {
  trackingNo: string;
  packageId?: string;
  busy: boolean;
  notes: string;
  onNotesChange: (v: string) => void;
  labelPhoto: { path: string; url: string } | null;
  onLabelPhotoChange: (p: { path: string; url: string }) => void;
  onLogExtra: () => Promise<void>;
}

export function PddExtraBoxFallback({
  trackingNo,
  packageId,
  busy,
  notes,
  onNotesChange,
  labelPhoto,
  onLabelPhotoChange,
  onLogExtra,
}: PddExtraBoxFallbackProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="pt-2 border-t">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-[11px] text-amber-800 hover:underline flex items-center gap-1"
        >
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
          Can&apos;t identify the product yet? Log as Extra / Unexpected Box (no stock added)
        </button>
      ) : (
        <div className="space-y-2 rounded-lg bg-amber-50/70 border border-amber-200 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-amber-900">
              Log Extra / Unexpected Box (no stock added)
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[11px] text-amber-800 hover:underline"
            >
              Hide
            </button>
          </div>
          <Input
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            placeholder="Note (e.g. unknown item, check with buyer)"
            className="h-9 text-xs bg-white"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <PddPhotoCaptureButton
              folder={packageId ? `bag-${packageId}-extra` : 'extra-box'}
              photos={labelPhoto ? [labelPhoto] : []}
              onUploaded={onLabelPhotoChange}
              label={labelPhoto ? 'Retake Label Photo' : 'Snap Box Label Photo'}
              compact
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !trackingNo.trim()}
              onClick={onLogExtra}
              className="h-9 border-amber-400 bg-amber-100 text-amber-950 hover:bg-amber-200 font-semibold"
            >
              Log as Extra / Unexpected Box
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
