'use client';

import { useState, useEffect, useRef } from 'react';
import { Banknote, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { reloadMyTasks, TASKS_CHANGED_EVENT } from '@/hooks/useStaffTasks';
import {
  REFUND_PAYMENT_METHODS,
  type RefundPaymentMethod,
} from '@/types/store-credit.types';

interface RecordOrderRefundButtonProps {
  orderId: string;
  orderNumber: string;
  amountPaid: number;
  alreadyRefunded: number;
  alreadyCredited?: number;
  onSuccess: () => void;
}

export function RecordOrderRefundButton({
  orderId,
  orderNumber,
  amountPaid,
  alreadyRefunded,
  alreadyCredited = 0,
  onSuccess,
}: RecordOrderRefundButtonProps) {
  const remaining = Math.max(0, Math.round((amountPaid - alreadyRefunded - alreadyCredited) * 100) / 100);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(remaining.toFixed(2));
  const [method, setMethod] = useState<RefundPaymentMethod>('GCash');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const wasOpenRef = useRef(false);
  const { toast } = useToast();

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setAmount(remaining.toFixed(2));
      setMethod('GCash');
      setReferenceNumber('');
      setNote('');
    }
    wasOpenRef.current = open;
  }, [open, remaining]);

  if (remaining <= 0.009) return null;

  const parsedAmount = Number(amount);
  const canSubmit =
    !submitting &&
    Number.isFinite(parsedAmount) &&
    parsedAmount >= 0.01 &&
    parsedAmount <= remaining + 0.009 &&
    referenceNumber.trim().length > 0;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/orders/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId,
          amount: parsedAmount,
          method,
          referenceNumber: referenceNumber.trim(),
          note: note.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to record refund');
      void reloadMyTasks();
      window.dispatchEvent(new Event(TASKS_CHANGED_EVENT));
      toast({
        title: 'Refund recorded',
        description: `₱${Number(data.amount).toLocaleString('en-PH', { minimumFractionDigits: 2 })} logged for order #${orderNumber}.`,
      });
      setOpen(false);
      onSuccess();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Refund failed',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Banknote className="mr-2 h-4 w-4" />
        Record Refund
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!submitting) setOpen(next); }}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>Record Cancelled Order Refund</DialogTitle>
            <DialogDescription>
              Log a cash or e-wallet payout for cancelled order #{orderNumber}. Remaining refundable:{' '}
              <span className="font-medium text-foreground">
                ₱{remaining.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
              </span>
              .
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="order-refund-amount">Refund Amount (₱)</Label>
                <Input
                  id="order-refund-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={remaining}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Method</Label>
                <Select value={method} onValueChange={(v) => setMethod(v as RefundPaymentMethod)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REFUND_PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="order-refund-ref">Reference / Receipt # *</Label>
              <Input
                id="order-refund-ref"
                placeholder="e.g. GCash Ref 1234567890"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="order-refund-note">Note (optional)</Label>
              <Input
                id="order-refund-note"
                placeholder="Reason or account details"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={!canSubmit}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Record Refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
