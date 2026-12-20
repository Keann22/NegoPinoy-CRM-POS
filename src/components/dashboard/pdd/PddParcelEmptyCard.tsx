'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { PddSampleParcelCard } from './PddSampleParcelCard';
import type { UnboxParcel } from '@/types';

export function PddParcelEmptyCard({
  parcel,
  isManagement,
  busy,
  onMarkSampleChecked,
  onOpenBindForTracking,
}: {
  parcel: UnboxParcel;
  isManagement?: boolean;
  busy?: boolean;
  onMarkSampleChecked?: (parcelId: string) => Promise<unknown>;
  onOpenBindForTracking: (chinaTrackingNo: string) => void;
}) {
  if (parcel.sampleInfo) {
    return (
      <PddSampleParcelCard
        parcel={parcel}
        isManagement={isManagement}
        busy={busy}
        onMarkSampleChecked={onMarkSampleChecked}
        onOpenBindForTracking={onOpenBindForTracking}
      />
    );
  }
  if (parcel.isExtraUnlinked) {
    return (
      <Card className="border-amber-300 bg-amber-50/50">
        <CardContent className="p-3 flex items-start justify-between gap-3">
          <div className="space-y-1.5 text-xs">
            <p className="font-semibold text-amber-950">
              Unexpected / Extra Inner Box ({parcel.chinaTrackingNo || 'No tracking'})
            </p>
            {parcel.extraNotes && <p className="text-amber-900">{parcel.extraNotes}</p>}
            <p className="text-[11px] text-amber-800">
              Logged as discrepancy. Stock was NOT added automatically — you can receive a product into this box below or match it to a PO later.
            </p>
            <Button
              type="button"
              size="sm"
              onClick={() => onOpenBindForTracking(parcel.chinaTrackingNo || '')}
              className="h-8 bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold"
            >
              Receive Product in This Box
            </Button>
          </div>
          {parcel.labelPhotoUrl && (
            <img
              src={parcel.labelPhotoUrl}
              alt="Extra box label"
              className="w-16 h-16 rounded-md object-cover border border-amber-200 shrink-0"
            />
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-emerald-200 bg-emerald-50/40">
      <CardContent className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="space-y-0.5">
          <p className="font-semibold text-emerald-950">
            All items on this PO were already received earlier
          </p>
          <p className="text-[11px] text-emerald-800">
            0 pcs left to count on this tracking number. If there is another item inside this box, tap below.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onOpenBindForTracking(parcel.chinaTrackingNo || '')}
          className="h-8 text-xs shrink-0"
        >
          Receive Product in This Box
        </Button>
      </CardContent>
    </Card>
  );
}
