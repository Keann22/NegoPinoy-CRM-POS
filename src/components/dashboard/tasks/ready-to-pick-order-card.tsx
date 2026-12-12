'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';
import { BadgeCheck, ClipboardList, ExternalLink, Flame, Lock, PauseCircle, Printer, Truck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ReprintOrderButton } from '@/components/dashboard/orders/reprint-order-button';
import { ReadyToPickNoteSection } from '@/components/dashboard/tasks/ready-to-pick-note-section';
import {
  ReadyToPickPriorityActions,
  type ReadyToPickPriorityAction,
} from '@/components/dashboard/tasks/ready-to-pick-priority-actions';
import { ProductPhotoTrigger } from '@/components/dashboard/picker/product-photo-trigger';
import type { ProductPhotoTarget } from '@/components/dashboard/product-photo-dialog';
import { shortPhtDate } from '@/lib/shipping/ship-hold-rules';
import { cn } from '@/lib/utils';
import type { ReadyToPickOrder } from '@/types/ready-to-pick.types';

function formatPhtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: '2-digit' });
}

function paymentLabel(o: ReadyToPickOrder): string {
  if (o.paymentMethod === 'Lay-away' && o.isPaid) return 'Lay-away (Paid)';
  if (o.paymentMethod === 'Lay-away') return `Lay-away (${o.paidPercent}%)`;
  if (o.isPaid) return `${o.paymentMethod || 'Order'} (Paid)`;
  return o.paymentMethod || 'COD';
}

interface Props {
  order: ReadyToPickOrder;
  index: number;
  selected: boolean;
  onToggle: () => void;
  onSkip: () => void;
  staff: ComponentProps<typeof ReadyToPickNoteSection>['staff'];
  onReload: () => void;
  onViewPhoto: (target: ProductPhotoTarget) => void;
  canMark?: boolean;
  onPriorityAction?: (order: ReadyToPickOrder, action: ReadyToPickPriorityAction) => void;
}

/** One order on Ready to Pick: the items and shelf numbers, Pick Now, or "Hindi pa ipi-pick". */
export function ReadyToPickOrderCard({
  order,
  index,
  selected,
  onToggle,
  onSkip,
  staff,
  onReload,
  onViewPhoto,
  canMark = false,
  onPriorityAction,
}: Props) {
  const stillMissing = order.stillMissing ?? [];
  const pickNowCount = Math.max(0, (order.osItemCount ?? 0) - stillMissing.length);
  const borderClass = order.sendToday
    ? 'border-red-400 bg-red-50/30 dark:border-red-800 dark:bg-red-950/20'
    : order.urgent
      ? 'border-orange-400 dark:border-orange-700'
      : order.okToShip
        ? 'border-emerald-400 dark:border-emerald-700'
        : order.isPaid
          ? 'border-emerald-300 dark:border-emerald-800'
          : undefined;
  return (
    <Card className={cn(borderClass, selected && 'ring-2 ring-primary')}>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <Checkbox checked={selected} onCheckedChange={onToggle} aria-label={`Select order #${order.orderNo}`} className="mt-1" />
            <div className="space-y-1">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <span className="text-muted-foreground">#{index + 1}</span>
                <Link href={`/dashboard/orders/${order.id}`} target="_blank" className="font-mono font-bold text-primary underline-offset-4 hover:underline">
                  #{order.orderNo}
                </Link>
                <span>{order.customerName}</span>
                {order.sendToday && (
                  <Badge className="bg-red-600 text-white hover:bg-red-600">
                    <Truck className="mr-1 h-3 w-3" />Send today
                  </Badge>
                )}
                {order.sendTomorrow && (
                  <Badge variant="outline" className="border-red-300 text-red-700 dark:border-red-800 dark:text-red-300">
                    <Truck className="mr-1 h-3 w-3" />Send {shortPhtDate(order.sendTomorrow.date)}
                  </Badge>
                )}
                {order.urgent && (
                  <Badge className="bg-orange-600 text-white hover:bg-orange-600">
                    <Flame className="mr-1 h-3 w-3" />Urgent
                  </Badge>
                )}
                {order.reserved && (
                  <Badge className="bg-violet-600 text-white hover:bg-violet-600">
                    <Lock className="mr-1 h-3 w-3" />Reserved for replacement
                  </Badge>
                )}
                {order.okToShip && (
                  <Badge variant="outline" className="border-emerald-500 text-emerald-700 dark:text-emerald-300">
                    <BadgeCheck className="mr-1 h-3 w-3" />OK to ship
                  </Badge>
                )}
                {order.followUps > 0 && (
                  <Badge variant="outline" className="border-amber-400 text-amber-700 dark:text-amber-300">
                    Followed up {order.followUps}×
                  </Badge>
                )}
                <Badge variant={order.isPaid ? 'default' : 'secondary'} className={cn(order.isPaid && 'bg-emerald-600 hover:bg-emerald-600')}>
                  {paymentLabel(order)}
                </Badge>
                <Badge
                  variant="outline"
                  className={cn(
                    order.isPrinted
                      ? 'border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400'
                      : 'text-muted-foreground'
                  )}
                >
                  <Printer className="mr-1 h-3 w-3" />{order.isPrinted ? 'Printed' : 'Not printed'}
                </Badge>
                {order.noOpenIssue && (
                  <Badge variant="outline" className="text-amber-700 dark:text-amber-400">Re-pick to clear status</Badge>
                )}
                {stillMissing.length > 0 && (
                  <Badge variant="outline" className="border-sky-300 text-sky-800 dark:border-sky-800 dark:text-sky-300">
                    Pick {pickNowCount} of {order.osItemCount ?? pickNowCount + stillMissing.length} missing items now
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                Ordered {formatPhtDate(order.orderDate)}
                {order.salesPersonName ? ` · Sales: ${order.salesPersonName}` : ''}
              </CardDescription>
              {order.sendToday?.note && (
                <p className="text-xs font-medium text-red-700 dark:text-red-300">
                  Send today: &ldquo;{order.sendToday.note}&rdquo;{order.sendToday.byName ? ` — ${order.sendToday.byName}` : ''}
                </p>
              )}
              {order.sendTomorrow?.note && (
                <p className="text-xs font-medium text-red-700 dark:text-red-300">
                  Send {shortPhtDate(order.sendTomorrow.date)}: &ldquo;{order.sendTomorrow.note}&rdquo;{order.sendTomorrow.byName ? ` — ${order.sendTomorrow.byName}` : ''}
                </p>
              )}
              {order.urgent?.note && (
                <p className="text-xs font-medium text-orange-700 dark:text-orange-300">
                  Urgent: &ldquo;{order.urgent.note}&rdquo;{order.urgent.byName ? ` — ${order.urgent.byName}` : ''}
                </p>
              )}
              {order.reserved && (
                <p className="text-xs font-medium text-violet-700 dark:text-violet-300">
                  Reserved{order.reserved.note ? `: “${order.reserved.note}”` : ''}{order.reserved.byName ? ` — ${order.reserved.byName}` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/orders/${order.id}`} target="_blank">
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />Order Form
              </Link>
            </Button>
            <ReprintOrderButton orderId={order.id} />
            <Button variant="outline" size="sm" onClick={onSkip}>
              <PauseCircle className="mr-1.5 h-3.5 w-3.5" />Don&apos;t pick yet
            </Button>
            <Button asChild size="sm">
              <Link href={`/dashboard/pick?order=${order.id}`}>
                <ClipboardList className="mr-1.5 h-3.5 w-3.5" />Pick Now
              </Link>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-0">
        <ul className="divide-y rounded-md border bg-muted/30 text-sm">
          {order.items.map((item) => (
            <li key={item.productId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <ProductPhotoTrigger
                name={item.name}
                images={item.images}
                onClick={() => onViewPhoto({ product_name: item.name, images: item.images })}
              />
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="secondary" className="font-mono">Need {item.neededQty}</Badge>
                <span className="font-medium text-emerald-700 dark:text-emerald-400">Shelf: {item.shelfStock}</span>
                {item.shelfLocation && <span className="rounded bg-muted px-1.5 py-0.5">{item.shelfLocation}</span>}
              </span>
            </li>
          ))}
        </ul>
        {stillMissing.length > 0 && (
          <div className="mt-2 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Still missing (not on the shelf yet, leave for later):</span>{' '}
            {stillMissing.map((m, idx) => (
              <span key={m.productId}>
                {idx > 0 && ' · '}
                <ProductPhotoTrigger
                  prefix={`${m.qty}× `}
                  name={m.name}
                  images={m.images}
                  onClick={() => onViewPhoto({ product_name: m.name, images: m.images })}
                  className="text-xs font-normal text-muted-foreground"
                />
              </span>
            ))}
          </div>
        )}
        {order.shipHold && (
          <div className="mt-2 rounded-md border border-amber-300 bg-amber-50/70 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            <span className="font-semibold">
              {order.shipHold.kindLabel || (order.shipHold.bus ? 'Bus shipping' : 'On hold')}
              {order.shipHold.checkOn ? ` · check ${shortPhtDate(order.shipHold.checkOn)}` : ''}
            </span>
            {order.shipHold.reason ? ` — ${order.shipHold.reason}` : ''}
          </div>
        )}
        <ReadyToPickPriorityActions
          order={order}
          canMark={canMark}
          onAction={onPriorityAction}
          onTaskCreated={onReload}
        />
        <ReadyToPickNoteSection orderId={order.id} notes={order.notes} staff={staff} onSaved={onReload} />
      </CardContent>
    </Card>
  );
}
