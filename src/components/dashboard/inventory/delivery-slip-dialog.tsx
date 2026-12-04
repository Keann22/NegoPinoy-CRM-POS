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
import type { DeliverySlipItem, DeliverySlipSuggestion } from '@/types';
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
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className={onResolveLine ? 'sm:max-w-[520px]' : 'sm:max-w-[440px]'}>
        <DialogHeader>
          <DialogTitle>{slip ? `Delivery ${slip.slipLabel}` : 'Delivery Slip'}</DialogTitle>
          <DialogDescription>
            {onResolveLine
              ? 'Item-and-quantity slip from the uploaded receipt. Match, split, or change unreceived items right here.'
              : 'Clean item-and-quantity slip generated from the receipt. No supplier or price info is shown.'}
          </DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex items-center justify-center py-12 text-sm text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Generating slip…
          </div>
        ) : slip ? (
          <DeliverySlipPaper
            slip={slip}
            suggestionsByLine={suggestionsByLine}
            loadingSuggestions={loadingSuggestions}
            onResolveLine={onResolveLine}
            onSplitLine={onSplitLine}
            onUnmatchLine={onUnmatchLine}
            resolvingLineId={resolvingLineId}
          />
        ) : (
          <p className="py-6 text-center text-sm text-slate-500">No items found on this slip.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
