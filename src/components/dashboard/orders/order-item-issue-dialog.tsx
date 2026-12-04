'use client';

import Link from 'next/link';
import { format } from 'date-fns';
import { Info, PackageCheck, PackageX } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { OS_DECISIONS } from '@/lib/priority/priority-rules';
import {
  MISSING_STATE_BADGE_STYLE,
  formatMissingStateDetail,
  shortPhtMonthDay,
} from '@/lib/priority/priority-item-display';
import type { EnrichedOrderItem } from '@/hooks/useOrderItemsStatus';
import type { OrderMissingItemStatus } from '@/types';

interface OrderItemIssueDialogProps {
  item: EnrichedOrderItem | null;
  missingEntries: OrderMissingItemStatus[];
  canDecide: boolean;
  eventsReady: boolean;
  onDecide: (missing: OrderMissingItemStatus) => void;
  onEditOrder?: () => void;
  onClose: () => void;
}

export function OrderItemIssueDialog({
  item,
  missingEntries,
  canDecide,
  eventsReady,
  onDecide,
  onEditOrder,
  onClose,
}: OrderItemIssueDialogProps) {
  const issues =
    item?.issues && item.issues.length > 0 ? item.issues : item?.issue ? [item.issue] : [];

  return (
    <Dialog open={!!item} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackageX className="h-5 w-5 text-red-600" />
            Inventory Issue
          </DialogTitle>
        </DialogHeader>
        {item && (
          <div className="space-y-4">
            <div>
              <p className="text-sm font-semibold">{item.productName}</p>
              <p className="text-xs text-muted-foreground">Ordered quantity: {item.quantity}</p>
            </div>

            {missingEntries.length > 0 && (
              <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Priority &amp; Stock Status
                </p>
                {missingEntries.map((m) => (
                  <div key={m.productId} className="space-y-1.5 rounded border bg-background p-2.5 text-xs">
                    {(item.hasComponentIssue || m.productId !== item.productId) && (
                      <p className="font-semibold text-destructive">
                        Missing Part: {m.name} ({m.qty}×)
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
                    </div>
                    {m.borrowedFor && (
                      <p className="font-medium text-violet-700 dark:text-violet-300">
                        Borrowed for{' '}
                        <Link href={`/dashboard/orders/${m.borrowedFor.toOrderId}`} className="underline">
                          #{m.borrowedFor.toOrderId.slice(0, 7).toUpperCase()}
                        </Link>
                        {m.borrowedFor.byName ? ` by ${m.borrowedFor.byName}` : ''},{' '}
                        {shortPhtMonthDay(m.borrowedFor.at)}
                      </p>
                    )}
                    {m.decision && (
                      <p className="text-muted-foreground">
                        <span className="font-medium text-foreground">{OS_DECISIONS[m.decision.kind]}</span>
                        {m.decision.byName ? ` (${m.decision.byName}` : ''}
                        {m.decision.note ? `: “${m.decision.note}”` : ''}
                        {m.decision.byName ? ')' : ''}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      {canDecide && eventsReady && (m.state === 'decide' || m.decision) && (
                        <Button
                          type="button"
                          size="sm"
                          variant={m.state === 'decide' ? 'default' : 'outline'}
                          className="h-7 px-2.5 text-xs"
                          onClick={() => {
                            onClose();
                            onDecide(m);
                          }}
                        >
                          {m.state === 'decide' ? 'Decide' : 'Change decision'}
                        </Button>
                      )}
                      {m.state === 'remove_item' && onEditOrder && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => {
                            onClose();
                            onEditOrder();
                          }}
                        >
                          Edit order
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {issues.length > 0 ? (
              issues.map((issue, idx) => (
                <div key={issue.id || idx} className="space-y-3 rounded-lg border p-3">
                  {issue.isComponentIssue && (
                    <div className="flex items-center gap-2 text-xs font-semibold text-destructive">
                      <PackageX className="h-3.5 w-3.5" />
                      <span>Missing Component: {issue.componentName || issue.product_name}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 rounded-md border bg-muted/30 p-2.5 text-xs">
                    {issue.out_of_stock_qty != null && (
                      <div>
                        <p className="text-muted-foreground">Reported short</p>
                        <p className="font-semibold text-red-600">
                          {issue.out_of_stock_qty} unit{issue.out_of_stock_qty > 1 ? 's' : ''}
                        </p>
                      </div>
                    )}
                    <div>
                      <p className="text-muted-foreground">Reported by</p>
                      <p className="font-medium">{issue.reported_by_name || 'System'}</p>
                    </div>
                    <div className="col-span-2">
                      <p className="text-muted-foreground">Reported on</p>
                      <p className="font-medium">{format(new Date(issue.created_at), 'MMM d, h:mm a')}</p>
                    </div>
                  </div>

                  {issue.messages && issue.messages.length > 0 ? (
                    <div>
                      <p className="mb-2 text-xs font-semibold text-muted-foreground">Issue discussion</p>
                      <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border p-2.5">
                        {issue.messages.map((msg) => {
                          const isSales = msg.sender_role === 'sales';
                          return (
                            <div key={msg.id} className={`flex flex-col ${isSales ? 'items-end' : 'items-start'}`}>
                              <span className="mb-0.5 text-[10px] text-muted-foreground">
                                {msg.sender_name || (isSales ? 'Sales' : 'Picker')}
                              </span>
                              <div
                                className={`max-w-[90%] whitespace-pre-wrap rounded-lg p-2 text-xs shadow-sm ${
                                  isSales
                                    ? 'rounded-tr-none bg-indigo-600 text-white'
                                    : 'rounded-tl-none border bg-white text-slate-800'
                                }`}
                              >
                                {msg.message}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">No discussion has been added to this issue yet.</p>
                  )}
                </div>
              ))
            ) : (
              <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <p>This item is currently out of stock, but no one has filed an inventory issue for it yet.</p>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
