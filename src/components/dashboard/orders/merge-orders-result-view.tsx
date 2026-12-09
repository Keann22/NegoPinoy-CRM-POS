'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { ExternalLink, Loader2, Printer } from 'lucide-react';
import { formatPeso, shortCodeOf } from '@/lib/services/orders/order-merge-rules';
import type { MergeOrdersResponse } from '@/types/order-merge.types';

interface MergeOrdersResultViewProps {
  result: MergeOrdersResponse;
  printBusy: boolean;
  onPrintCombined: () => void;
  onOpenOrder: () => void;
  onDone: () => void;
}

export function MergeOrdersResultView({
  result,
  printBusy,
  onPrintCombined,
  onOpenOrder,
  onDone,
}: MergeOrdersResultViewProps) {
  return (
    <>
      <div className="space-y-4 py-2 text-sm">
        <div className="rounded-lg border bg-emerald-50/60 p-4 space-y-2 dark:bg-emerald-950/20">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Surviving Order</span>
            <span className="font-mono font-bold">#{result.targetShortId}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Absorbed Orders (Cancelled)</span>
            <span className="font-mono text-xs">
              {result.sourceOrderIds.map((id) => `#${shortCodeOf(id)}`).join(', ')}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">New Status</span>
            <Badge variant="outline">{result.newStatus}</Badge>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Payment Type</span>
            <span className="font-medium">{result.paymentMethod}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Combined Total / Paid / Balance</span>
            <span className="font-semibold">
              {formatPeso(result.totalAmount)} / {formatPeso(result.amountPaid)} / {formatPeso(result.balanceDue)}
            </span>
          </div>
          <p className="text-xs text-muted-foreground pt-1 border-t">
            Moved {result.movedItems} item line(s) and {result.movedPayments} payment record(s) directly.
            {result.revertedFromPacked
              ? ' Reverted from Packed to Photo so the warehouse can re-box onto one waybill.'
              : ''}
          </p>
        </div>
      </div>

      <DialogFooter className="gap-2 sm:gap-2">
        <Button variant="outline" onClick={onOpenOrder}>
          <ExternalLink className="mr-2 h-4 w-4" /> Open Order
        </Button>
        <Button variant="outline" onClick={onDone}>
          Done
        </Button>
        <Button onClick={onPrintCombined} disabled={printBusy}>
          {printBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
          Print Combined Form
        </Button>
      </DialogFooter>
    </>
  );
}
