'use client';

import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { DeliverySlipItem } from '@/types';
import { DeliverySlipPaper } from './delivery-slip-paper';

export function DeliverySlipDialog({
  open,
  slip,
  loading = false,
  onClose,
}: {
  open: boolean;
  slip: DeliverySlipItem | null;
  loading?: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{slip ? `Delivery ${slip.slipLabel}` : 'Delivery Slip'}</DialogTitle>
          <DialogDescription>
            Clean item-and-quantity slip generated from the receipt. No supplier or price info is shown.
          </DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex items-center justify-center py-12 text-sm text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Generating slip…
          </div>
        ) : slip ? (
          <DeliverySlipPaper slip={slip} />
        ) : (
          <p className="py-6 text-center text-sm text-slate-500">No items found on this slip.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
