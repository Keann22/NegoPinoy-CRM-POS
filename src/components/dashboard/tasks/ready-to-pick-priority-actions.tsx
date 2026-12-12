'use client';

import { CalendarClock, Flame, Lock, MessageSquarePlus, Truck, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AssignTaskButton } from '@/components/dashboard/tasks/assign-task-button';
import type { ReadyToPickOrder } from '@/types/ready-to-pick.types';

export type ReadyToPickPriorityAction =
  | 'send_today'
  | 'unmark'
  | 'urgent'
  | 'unurgent'
  | 'reserve'
  | 'unreserve'
  | 'followup'
  | 'ship_hold';

interface Props {
  order: ReadyToPickOrder;
  canMark: boolean;
  onAction?: (order: ReadyToPickOrder, action: ReadyToPickPriorityAction) => void;
  onTaskCreated?: () => void;
}

/** Priority List actions (Send today, Urgent, Reserve, Follow-up, Ship on another date, Assign task). */
export function ReadyToPickPriorityActions({ order, canMark, onAction, onTaskCreated }: Props) {
  const showPriorityButtons = canMark && Boolean(onAction);
  const hasSendMark = Boolean(order.sendToday || order.sendTomorrow);

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
      {showPriorityButtons && onAction && (
        <>
          {!hasSendMark ? (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onAction(order, 'send_today')}>
              <Truck className="mr-1 h-3.5 w-3.5" />Send today
            </Button>
          ) : (
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => onAction(order, 'unmark')}>
              <X className="mr-1 h-3.5 w-3.5" />Remove send today
            </Button>
          )}

          {!order.urgent ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-red-300 text-xs text-red-700 dark:text-red-300"
              onClick={() => onAction(order, 'urgent')}
            >
              <Flame className="mr-1 h-3.5 w-3.5" />Urgent
            </Button>
          ) : (
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => onAction(order, 'unurgent')}>
              <X className="mr-1 h-3.5 w-3.5" />Not in a hurry
            </Button>
          )}

          {!order.reserved ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-violet-300 text-xs text-violet-700 dark:text-violet-300"
              onClick={() => onAction(order, 'reserve')}
            >
              <Lock className="mr-1 h-3.5 w-3.5" />Reserve for replacement
            </Button>
          ) : (
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => onAction(order, 'unreserve')}>
              <X className="mr-1 h-3.5 w-3.5" />Remove reservation
            </Button>
          )}

          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onAction(order, 'followup')}>
            <MessageSquarePlus className="mr-1 h-3.5 w-3.5" />Customer followed up
          </Button>

          {!order.shipHold?.bus && (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onAction(order, 'ship_hold')}>
              <CalendarClock className="mr-1 h-3.5 w-3.5" />
              {order.shipHold?.kindLabel ? 'Change hold' : 'Ship on another date'}
            </Button>
          )}
        </>
      )}

      <AssignTaskButton
        className="h-7 text-xs"
        order={{ id: order.id, label: `#${order.orderNo} · ${order.customerName}` }}
        onCreated={onTaskCreated}
      />
    </div>
  );
}
