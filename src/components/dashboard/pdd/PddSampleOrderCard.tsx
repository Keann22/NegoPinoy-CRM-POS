'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, Package, RotateCcw, Sparkles, X } from 'lucide-react';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { PlatformBadge } from './PlatformFilterPills';
import type { PddPriceReviewRow } from '@/types';

interface PddSampleOrderCardProps {
  row: PddPriceReviewRow;
  busy: boolean;
  onUndoSample: (reviewId: string) => Promise<unknown>;
  onDismiss: (reviewId: string) => Promise<unknown>;
}

export function PddSampleOrderCard({
  row,
  busy,
  onUndoSample,
  onDismiss,
}: PddSampleOrderCardProps) {
  const isChecked = row.sampleParcelStatus === 'unboxed';
  const isInBag = Boolean(row.sampleScannedAt || row.sampleBagPhTrackingNo || row.sampleParcelStatus === 'in_bag');

  return (
    <Card className="border-violet-200 bg-violet-50/30">
      <CardContent className="p-3 sm:p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            {row.pddThumbUrl ? (
              <ZoomableImage
                useStandardImg
                src={row.pddThumbUrl}
                alt={row.pddGoodsName || 'Live sample item'}
                className="w-14 h-14 rounded-lg object-cover border shrink-0 hover:opacity-90 transition-opacity"
              />
            ) : (
              <div className="w-14 h-14 rounded-lg bg-white border flex items-center justify-center shrink-0">
                <Package className="w-6 h-6 text-slate-400" />
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-bold text-slate-900 line-clamp-2">
                {row.pddGoodsName || 'Live Test Sample'}
              </p>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <PlatformBadge platform={row.platform} />
                <Badge className="bg-violet-100 text-violet-900 border-violet-300">
                  <Sparkles className="w-3 h-3 mr-1" /> Live Test Sample · No PO
                </Badge>
                <Badge variant="outline" className="bg-white">Order: {row.platformOrderNo}</Badge>
                <Badge variant="outline" className="bg-white">Qty ×{row.qty}</Badge>
                {row.pddSpec && <Badge variant="outline">{row.pddSpec}</Badge>}
                {row.unitPriceCny ? (
                  <Badge className="bg-indigo-50 text-indigo-800 border-indigo-200">
                    ¥{row.unitPriceCny} → ₱{row.unitPricePhp}
                  </Badge>
                ) : row.unitPricePhp ? (
                  <Badge className="bg-orange-50 text-orange-800 border-orange-200">
                    ₱{row.unitPricePhp}
                  </Badge>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                {row.chinaTrackingNos?.length ? (
                  <span>CN: {row.chinaTrackingNos.join(', ')}</span>
                ) : (
                  <span>Waiting for China tracking # on next PDD Sync</span>
                )}
                {isChecked ? (
                  <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px]">
                    <CheckCircle2 className="w-3 h-3 mr-1" /> Sample Checked ✓
                  </Badge>
                ) : isInBag ? (
                  <Badge className="bg-blue-100 text-blue-800 border-blue-200 text-[10px]">
                    In Bag{row.sampleBagPhTrackingNo ? ` ${row.sampleBagPhTrackingNo}` : ''}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-[10px] bg-white">
                    Waiting to arrive
                  </Badge>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-1 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onUndoSample(row.id)}
              className="h-8 text-xs"
              title="Move back to Missed Orders"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1" /> Undo
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onDismiss(row.id)}
              className="h-8 text-xs text-muted-foreground"
              title="Done testing & archive"
            >
              <X className="w-3.5 h-3.5 mr-1" /> Done
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
