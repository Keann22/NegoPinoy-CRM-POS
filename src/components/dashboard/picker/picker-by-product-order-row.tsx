'use client';

import { Loader2, Zap, ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { PickByProductOrder } from '@/types/picker-by-product.types';

function Tags({ order }: { order: PickByProductOrder }) {
  const t = order.tags;
  return (
    <div className="flex flex-wrap gap-1">
      {t.sendToday && <Badge className="bg-red-600 text-[10px] hover:bg-red-600">Send today · by 2 PM</Badge>}
      {t.okToShip && <Badge className="bg-green-600 text-[10px] hover:bg-green-600">OK to ship</Badge>}
      {t.urgent && <Badge variant="destructive" className="text-[10px]">Urgent</Badge>}
      {t.paidPercent != null && !t.paid
        ? <Badge variant="outline" className="text-[10px]">Lay-away {t.paidPercent}%</Badge>
        : t.paid && <Badge variant="outline" className="border-green-300 text-[10px] text-green-700">Paid</Badge>}
      {t.holdLabel && <Badge variant="outline" className="border-amber-300 text-[10px] text-amber-800">On hold: {t.holdLabel}</Badge>}
      {order.status === 'Picked (with issue)' && <Badge variant="outline" className="text-[10px]">Missing item</Badge>}
      {!t.printed && <Badge variant="outline" className="border-slate-300 text-[10px] text-slate-600">Not printed</Badge>}
    </div>
  );
}

interface Props {
  order: PickByProductOrder;
  finishing: boolean;
  disabled: boolean;
  onFinish: (o: PickByProductOrder) => void;
  onOpen: (orderId: string) => void;
}

/** One order on Find by product: Finish (one tap), Open in Picker, or why it isn't ready. */
export function PickerByProductOrderRow({ order, finishing, disabled, onFinish, onOpen }: Props) {
  return (
    <div className="flex items-start justify-between gap-2 border-b py-2.5 last:border-0">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold">#{order.orderNo}</span>
          <span className="truncate text-sm text-muted-foreground">{order.customerName}</span>
        </div>
        <p className="text-xs text-slate-600">
          Needs <strong>{order.need}</strong>
          {order.kind === 'finish_now' && (order.status === 'Processing' ? ' · only item on the order' : ' · last missing item')}
          {order.reason && <> · {order.reason}</>}
        </p>
        {order.kind !== 'not_ready' && <Tags order={order} />}
      </div>
      {order.kind === 'finish_now' && (
        <Button size="sm" className="shrink-0 bg-green-600 hover:bg-green-700" disabled={disabled} onClick={() => onFinish(order)}>
          {finishing ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Zap className="mr-1 h-4 w-4" />}Finish
        </Button>
      )}
      {order.kind === 'open_in_picker' && (
        <Button size="sm" variant="outline" className="shrink-0" disabled={disabled} onClick={() => onOpen(order.orderId)}>
          <ExternalLink className="mr-1 h-4 w-4" />Open
        </Button>
      )}
    </div>
  );
}
