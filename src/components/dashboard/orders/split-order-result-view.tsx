'use client';

import { ExternalLink, Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { useReprintOrders } from '@/hooks/useReprintOrders';
import type { OrderChangeNotice } from '@/types/order-changes';
import type { SplitOrderResult } from '@/types/order-split.types';

const peso = (n: number) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface SplitOrderResultViewProps {
  result: SplitOrderResult;
  onOpenNewOrder: () => void;
  onDone: () => void;
}

/**
 * After a split: the warehouse needs both forms. The new order was never printed, and
 * the original's updated form marks the moved pieces "moved to #new: keep with that order"
 * (they stay picked; putting them back on the shelf would leave the new order empty).
 */
export function SplitOrderResultView({ result, onOpenNewOrder, onDone }: SplitOrderResultViewProps) {
  const { reprint, busy, printView } = useReprintOrders();
  const srcId = result.sourceOrderId;
  const newId = result.newOrderId;

  const printBoth = async () => {
    const res = await fetch('/api/orders/changes', { cache: 'no-store' }).catch(() => null);
    const json = res?.ok ? await res.json() : { notices: [] };
    const notice = ((json.notices || []) as OrderChangeNotice[]).find((n) => n.orderId === srcId);
    await reprint([srcId, newId], notice ? { [srcId]: notice.changes } : {}, {
      confirmClear: {
        count: 2,
        title: 'Did both forms print?',
        description: `Mark #${result.sourceShortCode} and #${result.newShortCode} as printed? If printing failed or you cancelled, choose "Keep in list".`,
        confirmLabel: 'Yes, both printed',
        cancelLabel: 'Keep in list',
        onConfirm: async () => {
          const r = await fetch('/api/orders/changes', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderIds: [srcId, newId], how: 'reprinted' }),
          });
          if (!r.ok) throw new Error('Could not mark the orders as printed');
        },
      },
    });
  };

  const picked = result.stage === 'picked';

  return (
    <>
      {printView}
      <div className="space-y-3 py-2 text-sm">
        <div className="space-y-1.5 rounded-lg border bg-emerald-50/60 p-3 dark:bg-emerald-950/20">
          <div className="flex justify-between gap-2">
            <span>New order <span className="font-mono font-bold">#{result.newShortCode}</span> ({result.newStatus})</span>
            <span className="font-semibold">{peso(result.newOrderTotal)} · Bal {peso(result.newOrderBalanceDue)}</span>
          </div>
          <div className="flex justify-between gap-2 text-muted-foreground">
            <span>#{result.sourceShortCode} now ({result.sourceStatus})</span>
            <span>{peso(result.sourceOrderTotal)} · Bal {peso(result.sourceOrderBalanceDue)}</span>
          </div>
          {result.storeCreditAdded > 0.009 && (
            <p className="text-xs font-medium text-amber-700">{peso(result.storeCreditAdded)} went to the customer&apos;s store credit.</p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {picked
            ? `The moved pieces are still picked: they go with #${result.newShortCode}, not back on the shelf. Print both forms so the warehouse keeps them together.`
            : `Print both forms so the warehouse works from the new ones.`}
          {result.revertedFromPacked ? ' Both orders went back to Photo and must be boxed again.' : ''}
        </p>
      </div>
      <DialogFooter className="gap-2 sm:gap-0">
        <Button variant="ghost" onClick={onDone}>Done</Button>
        <Button variant="outline" onClick={onOpenNewOrder}>
          <ExternalLink className="mr-2 h-4 w-4" /> Open #{result.newShortCode}
        </Button>
        <Button onClick={printBoth} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
          Print both forms
        </Button>
      </DialogFooter>
    </>
  );
}
