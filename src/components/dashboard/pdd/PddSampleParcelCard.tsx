'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, Package, Sparkles } from 'lucide-react';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { PlatformBadge } from './PlatformFilterPills';
import type { UnboxParcel } from '@/types';

interface PddSampleParcelCardProps {
  parcel: UnboxParcel;
  isManagement?: boolean;
  busy?: boolean;
  onMarkSampleChecked?: (parcelId: string) => Promise<unknown>;
  onOpenBindForTracking: (chinaTrackingNo: string) => void;
}

export function PddSampleParcelCard({
  parcel,
  isManagement = false,
  busy = false,
  onMarkSampleChecked,
  onOpenBindForTracking,
}: PddSampleParcelCardProps) {
  const info = parcel.sampleInfo;
  if (!info) return null;
  const isChecked = parcel.status === 'unboxed';

  return (
    <Card className="border-violet-300 bg-violet-50/40">
      <CardContent className="p-3 sm:p-4 flex items-start gap-3">
        {info.thumbUrl ? (
          <ZoomableImage
            useStandardImg
            src={info.thumbUrl}
            alt={info.title}
            className="w-16 h-16 rounded-lg object-cover border border-violet-200 shrink-0 hover:opacity-90 transition-opacity"
          />
        ) : (
          <div className="w-16 h-16 rounded-lg bg-white border border-violet-200 flex items-center justify-center shrink-0">
            <Package className="w-7 h-7 text-violet-400" />
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <PlatformBadge platform={info.platform} />
              <Badge className="bg-violet-100 text-violet-900 border-violet-300">
                <Sparkles className="w-3 h-3 mr-1" /> Live Test Sample · No PO
              </Badge>
              <Badge variant="outline" className="bg-white font-semibold">
                Qty ×{info.qty}
              </Badge>
            </div>
            <p className="text-sm font-bold text-slate-900 leading-snug">{info.title}</p>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {info.spec && <Badge variant="secondary">{info.spec}</Badge>}
              {isManagement && info.platformOrderNo && (
                <Badge variant="outline" className="bg-white">Order: {info.platformOrderNo}</Badge>
              )}
              {isManagement && info.unitPriceCny ? (
                <Badge className="bg-indigo-50 text-indigo-800 border-indigo-200">
                  ¥{info.unitPriceCny} → ₱{info.unitPricePhp}
                </Badge>
              ) : isManagement && info.unitPricePhp ? (
                <Badge className="bg-orange-50 text-orange-800 border-orange-200">
                  ₱{info.unitPricePhp}
                </Badge>
              ) : null}
            </div>
          </div>

          <p className="text-[11px] text-violet-900">
            For live selling test — no PO and no CRM stock added. Set aside for live testing.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {isChecked ? (
              <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-xs py-1 px-2.5">
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Sample Checked ✓
              </Badge>
            ) : (
              onMarkSampleChecked && (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => onMarkSampleChecked(parcel.id)}
                  className="h-8 bg-violet-600 hover:bg-violet-700 text-xs font-semibold"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Mark Sample Checked ✓
                </Button>
              )
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenBindForTracking(parcel.chinaTrackingNo || '')}
              className="h-8 text-xs bg-white"
            >
              Receive into Stock Anyway
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
