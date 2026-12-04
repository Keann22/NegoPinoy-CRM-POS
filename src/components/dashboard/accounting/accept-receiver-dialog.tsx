'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';
import type { PaymentLogItem } from '@/types/payment-log.types';

/**
 * Owner checks a flagged proof (masked number, name only, PIN slip) and says it was
 * sent to us. Keep Pending = still checked against the GCash statement later.
 */
export function AcceptReceiverDialog({
  payment,
  open,
  onOpenChange,
  wrongAccount,
  onAccept,
}: {
  payment: PaymentLogItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wrongAccount: boolean;
  onAccept: (payment: PaymentLogItem, verify: boolean) => Promise<boolean>;
}) {
  const [saving, setSaving] = useState<'pending' | 'verify' | null>(null);
  const shortOrder = (payment.order_id || '').slice(0, 7).toUpperCase();

  const accept = async (verify: boolean) => {
    setSaving(verify ? 'verify' : 'pending');
    const ok = await onAccept(payment, verify);
    setSaving(null);
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Was this sent to us? #{shortOrder}</DialogTitle>
          <DialogDescription>
            ₱{payment.amount.toFixed(2)} · {payment.payment_method} · {payment.customer_name}
          </DialogDescription>
        </DialogHeader>

        {payment.proof_url && (
          <div className="flex justify-center rounded-md border bg-muted/30 p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={payment.proof_url} alt="Payment proof" className="max-h-[55vh] object-contain rounded" />
          </div>
        )}

        <div className="space-y-1 text-sm">
          {wrongAccount ? (
            <p className="text-destructive">
              The screenshot seemed to show another account
              {payment.receiver_detected_value ? `: ${payment.receiver_detected_value}` : ''}. Accept only if you
              are sure the money reached our GCash, Maya, BPI or BDO.
            </p>
          ) : (
            <p className="text-muted-foreground">
              The system couldn&apos;t read our number on this proof (hidden, only part of it, or a remittance slip).
            </p>
          )}
          <p className="text-muted-foreground">
            <b>Keep Pending</b> if you still want to check it against the GCash statement. <b>Verify now</b> if you
            already saw the money come in.
          </p>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving !== null}>
            Cancel
          </Button>
          <Button variant="outline" onClick={() => accept(false)} disabled={saving !== null}>
            {saving === 'pending' && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Sent to us · Keep Pending
          </Button>
          <Button onClick={() => accept(true)} disabled={saving !== null}>
            {saving === 'verify' && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Sent to us · Verify now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
