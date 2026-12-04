'use client';

import { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AlertCircle, CheckCircle2, Clock, PackageCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOrderItemsStatus, type EnrichedOrderItem } from '@/hooks/useOrderItemsStatus';
import { useOrderPriorityStatus } from '@/hooks/useOrderPriorityStatus';
import { OrderItemPriorityBadges } from '@/components/dashboard/orders/order-item-priority-badges';
import { OrderItemIssueDialog } from '@/components/dashboard/orders/order-item-issue-dialog';
import { OsDecisionDialog } from '@/components/dashboard/priority/os-decision-dialog';
import { OS_DECISIONS, OWNER_LABELS, STEP_LABELS } from '@/lib/priority/priority-rules';
import {
  MISSING_STATE_BADGE_STYLE,
  PRIORITY_OWNER_STYLE,
  formatMissingStateDetail,
  formatPriorityDueBadge,
  matchMissingForOrderItem,
} from '@/lib/priority/priority-item-display';
import { PRICE_TYPE_LABELS } from '@/lib/pricing';
import type { OrderItem, OrderMissingItemStatus, OrderStatus } from '@/types';

interface OrderItemsCardProps {
  orderId: string;
  orderStatus: OrderStatus | undefined;
  items: OrderItem[];
  customerName?: string | null;
  onEditOrder?: () => void;
  onOrderChanged?: () => void;
}

export function OrderItemsCard({
  orderId,
  orderStatus,
  items,
  customerName,
  onEditOrder,
  onOrderChanged,
}: OrderItemsCardProps) {
  const {
    enrichedItems,
    problemCount,
    reportedCount,
    refetch: refetchItems,
  } = useOrderItemsStatus(orderId, orderStatus, items);
  const { priorityStatus, refetchPriority } = useOrderPriorityStatus(
    orderId,
    orderStatus === 'Picked (with issue)' || reportedCount > 0
  );

  const [activeItem, setActiveItem] = useState<EnrichedOrderItem | null>(null);
  const [decideItem, setDecideItem] = useState<OrderMissingItemStatus | null>(null);

  const missingByItemId = useMemo(() => {
    const missing = priorityStatus?.missing || [];
    const map = new Map<string, OrderMissingItemStatus[]>();
    const matchedIds = new Set<string>();
    for (const item of enrichedItems) {
      const matched = matchMissingForOrderItem(item, missing);
      if (matched.length > 0) {
        map.set(item.id, matched);
        matched.forEach((m) => matchedIds.add(m.productId));
      }
    }
    const unmatched = missing.filter((m) => !matchedIds.has(m.productId));
    return { map, unmatched };
  }, [enrichedItems, priorityStatus?.missing]);

  const activeMissing = activeItem ? missingByItemId.map.get(activeItem.id) || [] : [];
  const hasAnyIssueBanner =
    problemCount > 0 ||
    orderStatus === 'Picked (with issue)' ||
    (priorityStatus?.missing.length ?? 0) > 0;
  const dueBadge = priorityStatus
    ? formatPriorityDueBadge(priorityStatus.dueAt, priorityStatus.daysLate)
    : null;
  const canDecide = Boolean(priorityStatus?.canDecide);
  const eventsReady = Boolean(priorityStatus?.eventsReady);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Order Items</CardTitle>
          {items.length > 0 &&
            (hasAnyIssueBanner ? (
              <Badge variant="destructive" className="flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5" />
                {problemCount > 0
                  ? `${problemCount} item${problemCount > 1 ? 's' : ''} need${problemCount > 1 ? '' : 's'} attention`
                  : 'Order has reported issue'}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="flex items-center gap-1.5 border-emerald-300 text-emerald-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                All items in stock
              </Badge>
            ))}
        </div>
      </CardHeader>
      <CardContent>
        {hasAnyIssueBanner && (
          <div className="mb-4 space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
            {priorityStatus?.step && priorityStatus?.owner && (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    'rounded px-2 py-0.5 text-xs font-semibold',
                    PRIORITY_OWNER_STYLE[priorityStatus.owner]
                  )}
                >
                  {OWNER_LABELS[priorityStatus.owner]}
                </span>
                <span className="font-semibold">{STEP_LABELS[priorityStatus.step]}</span>
                {dueBadge && (
                  <Badge
                    variant={dueBadge.tone === 'late' ? 'destructive' : 'outline'}
                    className={cn(
                      'gap-1 text-xs',
                      dueBadge.tone === 'today' &&
                        'border-amber-500 text-amber-700 dark:text-amber-300'
                    )}
                  >
                    <Clock className="h-3 w-3" />
                    {dueBadge.text}
                  </Badge>
                )}
              </div>
            )}

            <div className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <p>
                {problemCount > 0
                  ? `This order is being held on ${problemCount} item${problemCount > 1 ? 's' : ''}.`
                  : priorityStatus?.step === 'recheck'
                  ? 'Order status says Picked (with issue), but all item issue reports are closed. Warehouse should re-pick to confirm.'
                  : 'This order was flagged with an issue during picking.'}
                {reportedCount > 0 &&
                  ` ${reportedCount} ${reportedCount > 1 ? 'have' : 'has'} a reported inventory issue — see status and comments below.`}
              </p>
            </div>

            {missingByItemId.unmatched.length > 0 && (
              <div className="space-y-1.5 border-t border-amber-200/80 pt-2 dark:border-amber-800/80">
                <p className="text-xs font-semibold">Other flagged OS items on this order:</p>
                <ul className="space-y-1.5">
                  {missingByItemId.unmatched.map((m) => (
                    <li
                      key={m.productId}
                      className="flex flex-wrap items-center gap-1.5 rounded bg-background/80 px-2 py-1.5 text-xs text-foreground"
                    >
                      <span className="font-medium">
                        {m.qty}× {m.name}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[11px] font-semibold border',
                          MISSING_STATE_BADGE_STYLE[m.state]
                        )}
                      >
                        {formatMissingStateDetail(m)}
                      </Badge>
                      <Badge variant="outline" className="gap-1 text-[11px]">
                        <PackageCheck className="h-3 w-3" />
                        {m.hasEnoughShelfStock
                          ? `Has stock (${m.shelfStock} on shelf)`
                          : m.hasPartialShelfStock
                          ? `${m.shelfStock} of ${m.qty} on shelf`
                          : '0 on shelf'}
                      </Badge>
                      {m.decision && (
                        <span className="text-muted-foreground">
                          · {OS_DECISIONS[m.decision.kind]}
                          {m.decision.byName ? ` (${m.decision.byName}` : ''}
                          {m.decision.note ? `: “${m.decision.note}”` : ''}
                          {m.decision.byName ? ')' : ''}
                        </span>
                      )}
                      {canDecide && eventsReady && (m.state === 'decide' || m.decision) && (
                        <Button
                          type="button"
                          size="sm"
                          variant={m.state === 'decide' ? 'default' : 'outline'}
                          className="h-6 px-2 text-xs"
                          onClick={() => setDecideItem(m)}
                        >
                          {m.state === 'decide' ? 'Decide' : 'Change'}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-center">Qty</TableHead>
              <TableHead className="text-right">Price</TableHead>
              <TableHead className="text-right">Discount</TableHead>
              <TableHead className="text-right">Line Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {enrichedItems.length > 0 ? (
              enrichedItems.map((item) => {
                const itemMissing = missingByItemId.map.get(item.id) || [];
                const isIssueRow = item.severity === 2 || itemMissing.length > 0;
                return (
                  <TableRow
                    key={item.id}
                    className={
                      isIssueRow
                        ? 'bg-red-50/60 hover:bg-red-50 dark:bg-red-950/20 dark:hover:bg-red-950/30'
                        : item.severity === 1
                        ? 'bg-amber-50/60 hover:bg-amber-50 dark:bg-amber-950/20 dark:hover:bg-amber-950/30'
                        : undefined
                    }
                  >
                    <TableCell className="font-medium align-top">{item.productName}</TableCell>
                    <TableCell className="align-top">
                      {isIssueRow ? (
                        <OrderItemPriorityBadges
                          item={item}
                          missingEntries={itemMissing}
                          canDecide={canDecide}
                          eventsReady={eventsReady}
                          onDecide={(m) => setDecideItem(m)}
                          onEditOrder={onEditOrder}
                          onViewIssue={() => setActiveItem(item)}
                        />
                      ) : item.severity === 1 ? (
                        <Badge
                          variant="outline"
                          className="flex w-fit items-center gap-1 border-amber-300 bg-amber-100 text-amber-800"
                        >
                          <AlertCircle className="h-3 w-3" /> Out of stock
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="flex w-fit items-center gap-1 border-emerald-200 text-emerald-700"
                        >
                          <CheckCircle2 className="h-3 w-3" /> In stock
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-center align-top">{item.quantity}</TableCell>
                    <TableCell className="text-right align-top">
                      ₱{(item.sellingPriceAtSale || 0).toFixed(2)}
                      {item.priceType && (
                        <p
                          className={`text-[11px] ${
                            item.priceType === 'custom' ? 'text-amber-600' : 'text-muted-foreground'
                          }`}
                          title={
                            item.priceType === 'custom'
                              ? `${item.priceOverrideReason || 'No reason given'}${
                                  item.priceOverrideBy ? ` — set by ${item.priceOverrideBy}` : ''
                                }`
                              : undefined
                          }
                        >
                          {PRICE_TYPE_LABELS[item.priceType]} price
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-destructive align-top">
                      - ₱{(item.discount || 0).toFixed(2)}
                    </TableCell>
                    <TableCell className="text-right font-medium align-top">
                      ₱
                      {(
                        ((item.sellingPriceAtSale || 0) - (item.discount || 0)) *
                        (item.quantity || 1)
                      ).toFixed(2)}
                    </TableCell>
                  </TableRow>
                );
              })
            ) : (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center">
                  No items found for this order.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>

      <OrderItemIssueDialog
        item={activeItem}
        missingEntries={activeMissing}
        canDecide={canDecide}
        eventsReady={eventsReady}
        onDecide={(m) => setDecideItem(m)}
        onEditOrder={onEditOrder}
        onClose={() => setActiveItem(null)}
      />

      <OsDecisionDialog
        row={decideItem ? { id: orderId, customerName: customerName ?? null } : null}
        item={decideItem}
        onClose={() => setDecideItem(null)}
        onSaved={() => {
          refetchPriority();
          refetchItems();
          onOrderChanged?.();
        }}
        onOpenEdit={onEditOrder}
      />
    </Card>
  );
}
