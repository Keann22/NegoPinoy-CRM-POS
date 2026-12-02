import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { OrderBoxConfig } from '@/types/order.types';

interface OrderBoxesSummaryProps {
  boxesConfig: unknown;
  trackingNumber?: string | null;
}

export function OrderBoxesSummary({ boxesConfig, trackingNumber }: OrderBoxesSummaryProps) {
  if (!Array.isArray(boxesConfig) || boxesConfig.length === 0) return null;
  const boxes = boxesConfig as OrderBoxConfig[];
  const hasAnyRts = boxes.some((b) => b.remittance_status === 'rts');
  if (boxes.length < 2 && !hasAnyRts) return null;

  const fallbackTrackings = (trackingNumber || '')
    .split(/[\s,\/]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Parcel Boxes ({boxes.length})</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 md:grid-cols-2">
        {boxes.map((box, idx) => {
          const boxTracking = box.tracking_number || fallbackTrackings[idx] || '—';
          const status = box.remittance_status || 'pending';
          return (
            <div key={box.id || idx} className="rounded-md border p-3 text-sm space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{box.name || `Box ${idx + 1}`}</span>
                {status === 'rts' ? (
                  <Badge variant="destructive">
                    RTS{box.sf_refunded ? ` (Refund ₱${Number(box.sf_refunded).toFixed(2)})` : ''}
                  </Badge>
                ) : status === 'remitted' ? (
                  <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
                    Remitted{box.cod_remitted ? ` ₱${Number(box.cod_remitted).toFixed(2)}` : ''}
                  </Badge>
                ) : (
                  <Badge variant="outline">Pending</Badge>
                )}
              </div>
              <div className="text-xs text-muted-foreground font-mono">Tracking: {boxTracking}</div>
              {box.cod_amount !== undefined && box.cod_amount !== null && (
                <div className="text-xs text-muted-foreground">Planned COD: ₱{Number(box.cod_amount).toFixed(2)}</div>
              )}
              {Array.isArray(box.items) && box.items.length > 0 && (
                <ul className="text-xs text-muted-foreground list-disc pl-4 pt-1">
                  {box.items.map((it, itemIdx) => (
                    <li key={itemIdx}>
                      {it.quantity || 1}x {it.product_name || 'Item'}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
