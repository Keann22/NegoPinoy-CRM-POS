'use client';

import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';
import type {
  DeliverySlipItem,
  DeliverySlipSuggestion,
  PendingPosReceivePayloadItem,
  ReceiveLinesResult,
  Warehouse,
} from '@/types';
import { DeliverySlipPaper } from './delivery-slip-paper';

export function DeliverySlipDialog({
  open,
  slip,
  loading = false,
  suggestionsByLine = {},
  loadingSuggestions = false,
  onResolveLine,
  onSplitLine,
  onUnmatchLine,
  resolvingLineId = null,
  warehouses = [],
  targetWarehouseId = '',
  onTargetWarehouseChange,
  onReceiveLines,
  onCloseShort,
  receivingKey = null,
  onClose,
}: {
  open: boolean;
  slip: DeliverySlipItem | null;
  loading?: boolean;
  suggestionsByLine?: Record<string, DeliverySlipSuggestion[]>;
  loadingSuggestions?: boolean;
  onResolveLine?: (lineId: string, action: LineAction, productId?: string) => Promise<boolean>;
  onSplitLine?: (lineId: string, splits: ReceiptLineSplitInput[]) => Promise<boolean>;
  onUnmatchLine?: (lineId: string) => Promise<boolean>;
  resolvingLineId?: string | null;
  warehouses?: Warehouse[];
  targetWarehouseId?: string;
  onTargetWarehouseChange?: (id: string) => void;
  onReceiveLines?: (receives: PendingPosReceivePayloadItem[], label?: string, key?: string) => Promise<ReceiveLinesResult>;
  onCloseShort?: (poItemId: string, productLabel: string, seenRemainingQty: number, key?: string) => Promise<boolean>;
  receivingKey?: string | null;
  onClose: () => void;
}) {
  const interactive = !!(onResolveLine || onReceiveLines);
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className={interactive ? 'sm:max-w-[560px]' : 'sm:max-w-[440px]'}>
        <DialogHeader>
          <DialogTitle>{slip ? `Delivery ${slip.slipLabel}` : 'Delivery Slip'}</DialogTitle>
          <DialogDescription>
            {interactive
              ? 'Match unclear lines and receive counted items right here. No supplier or price info is shown.'
              : 'Clean item-and-quantity slip generated from the receipt. No supplier or price info is shown.'}
          </DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex items-center justify-center py-12 text-sm text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Generating slip…
          </div>
        ) : slip ? (
          <DeliverySlipPaper
            key={slip.id}
            slip={slip}
            suggestionsByLine={suggestionsByLine}
            loadingSuggestions={loadingSuggestions}
            onResolveLine={onResolveLine}
            onSplitLine={onSplitLine}
            onUnmatchLine={onUnmatchLine}
            resolvingLineId={resolvingLineId}
            warehouses={warehouses}
            targetWarehouseId={targetWarehouseId}
            onTargetWarehouseChange={onTargetWarehouseChange}
            onReceiveLines={onReceiveLines}
            onCloseShort={onCloseShort}
            receivingKey={receivingKey}
          />
        ) : (
          <p className="py-6 text-center text-sm text-slate-500">No items found on this slip.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
