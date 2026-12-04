'use client';

import Link from 'next/link';
import { MessageSquare, PackageCheck, PackageX } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { OS_DECISIONS } from '@/lib/priority/priority-rules';
import {
  MISSING_STATE_BADGE_STYLE,
  formatMissingStateDetail,
  shortPhtMonthDay,
} from '@/lib/priority/priority-item-display';
import type { EnrichedOrderItem } from '@/hooks/useOrderItemsStatus';
import type { OrderMissingItemStatus } from '@/types';

interface OrderItemPriorityBadgesProps {
  item: EnrichedOrderItem;
  missingEntries: OrderMissingItemStatus[];
  canDecide: boolean;
  eventsReady: boolean;
  onDecide: (missing: OrderMissingItemStatus) => void;
  onEditOrder?: () => void;
  onViewIssue: () => void;
}

/**
 * Renders the Priority List status, live shelf stock ("already has stock"),
 * sales decision/comment, latest issue message, and Decide/Change actions
 * inside an Order Items table row.
 */
export function OrderItemPriorityBadges({
  item,
  missingEntries,
  canDecide,
  eventsReady,
  onDecide,
  onEditOrder,
  onViewIssue,
}: OrderItemPriorityBadgesProps) {
  const allMessages = item.issues
    .flatMap((iss) => iss.messages || [])
    .slice()
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  const latestMessage = allMessages.length > 0 ? allMessages[allMessages.length - 1] : null;

  return (
    <div className="space-y-1.5 py-0.5">
      {missingEntries.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="destructive" className="flex items-center gap-1">
            <PackageX className="h-3 w-3" />
            {item.hasComponentIssue ? 'Missing component' : 'Issue reported'}
          </Badge>
          {item.issues.length > 0 && (
            <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onViewIssue}>
              View issue
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          {missingEntries.map((m) => (
            <div key={m.productId} className="space-y-1">
              {(item.hasComponentIssue || m.productId !== item.productId) && (
                <p className="text-[11px] font-medium text-destructive">
                  Missing part: {m.name} ({m.qty}×)
                </p>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  variant="outline"
                  className={cn('text-[11px] font-semibold border', MISSING_STATE_BADGE_STYLE[m.state])}
                >
                  {formatMissingStateDetail(m)}
                </Badge>

                <Badge
                  variant="outline"
                  className={cn(
                    'text-[11px] font-medium gap-1',
                    m.hasEnoughShelfStock
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                      : m.hasPartialShelfStock
                      ? 'border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-800 dark:bg-teal-950 dark:text-teal-200'
                      : 'text-muted-foreground'
                  )}
                >
                  <PackageCheck className="h-3 w-3" />
                  {m.hasEnoughShelfStock
                    ? `Has stock (${m.shelfStock} on shelf)`
                    : m.hasPartialShelfStock
                    ? `${m.shelfStock} of ${m.qty} on shelf`
                    : '0 on shelf'}
                </Badge>

                {m.qty > 0 && (
                  <span className="text-[11px] text-muted-foreground">{m.qty}× short</span>
                )}
              </div>

              {m.borrowedFor && (
                <p className="text-xs font-medium text-violet-700 dark:text-violet-300">
                  Borrowed for{' '}
                  <Link href={`/dashboard/orders/${m.borrowedFor.toOrderId}`} className="underline">
                    #{m.borrowedFor.toOrderId.slice(0, 7).toUpperCase()}
                  </Link>
                  {m.borrowedFor.byName ? ` by ${m.borrowedFor.byName}` : ''},{' '}
                  {shortPhtMonthDay(m.borrowedFor.at)}
                </p>
              )}

              {m.decision && (
                <div className="rounded bg-muted/60 px-2 py-1 text-xs text-foreground">
                  <span className="font-medium">{OS_DECISIONS[m.decision.kind]}</span>
                  {m.decision.byName && (
                    <span className="text-muted-foreground"> · {m.decision.byName}</span>
                  )}
                  {m.decision.note && (
                    <span className="text-muted-foreground">: “{m.decision.note}”</span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                {canDecide && eventsReady && (m.state === 'decide' || m.decision) && (
                  <Button
                    type="button"
                    size="sm"
                    variant={m.state === 'decide' ? 'default' : 'outline'}
                    className="h-6 px-2 text-xs"
                    onClick={() => onDecide(m)}
                  >
                    {m.state === 'decide' ? 'Decide' : 'Change'}
                  </Button>
                )}
                {m.state === 'remove_item' && onEditOrder && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-6 px-2 text-xs"
                    onClick={onEditOrder}
                  >
                    Edit order
                  </Button>
                )}
                {item.issues.length > 0 && (
                  <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onViewIssue}>
                    View issue
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {latestMessage && (
        <div className="flex items-start gap-1.5 rounded border bg-background/80 px-2 py-1 text-[11px] text-muted-foreground">
          <MessageSquare className="mt-0.5 h-3 w-3 shrink-0" />
          <p className="line-clamp-2 break-words">
            <span className="font-medium text-foreground">
              {latestMessage.sender_name || (latestMessage.sender_role === 'sales' ? 'Sales' : 'Picker')}:
            </span>{' '}
            “{latestMessage.message}”
            {allMessages.length > 1 && ` (+${allMessages.length - 1} more)`}
          </p>
        </div>
      )}
    </div>
  );
}
