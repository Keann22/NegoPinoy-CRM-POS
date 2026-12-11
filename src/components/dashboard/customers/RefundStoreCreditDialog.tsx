'use client';

import { useState, useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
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
import {
  REFUND_PAYMENT_METHODS,
  type RefundPaymentMethod,
} from '@/types/store-credit.types';

interface RefundStoreCreditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customerId: string;
  customerName: string;
  storeCredit: number;
  onSuccess: () => void;
}

export function RefundStoreCreditDialog({
  open,
  onOpenChange,
  customerId,
  customerName,
  storeCredit,
  onSuccess,
}: RefundStoreCreditDialogProps) {
  const maxCredit = Math.max(0, Math.round(storeCredit * 100) / 100);
  const [amount, setAmount] = useState(maxCredit.toFixed(2));
  const [method, setMethod] = useState<RefundPaymentMethod>('GCash');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const wasOpenRef = useRef(false);
  const { toast } = useToast();

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setAmount(maxCredit.toFixed(2));
      setMethod('GCash');
      setReferenceNumber('');
      setNote('');
    }
    wasOpenRef.current = open;
  }, [open, maxCredit]);

  const parsedAmount = Number(amount);
  const canSubmit =
    !submitting &&
    maxCredit > 0.009 &&
    Number.isFinite(parsedAmount) &&
    parsedAmount >= 0.01 &&
    parsedAmount <= maxCredit + 0.009 &&
    referenceNumber.trim().length > 0;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/customers/store-credit/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId,
          amount: parsedAmount,
          method,
          referenceNumber: referenceNumber.trim(),
          note: note.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to refund store credit');
      toast({
        title: 'Store credit refunded',
        description: `₱${Number(data.amount).toLocaleString('en-PH', { minimumFractionDigits: 2 })} paid out to ${customerName}. Remaining credit: ₱${Number(data.creditLeft).toLocaleString('en-PH', { minimumFractionDigits: 2 })}.`,
      });
      onOpenChange(false);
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
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Refund Store Credit (Cash-Out)</DialogTitle>
          <DialogDescription>
            Cash out store credit for <span className="font-medium text-foreground">{customerName}</span>.
            Available balance:{' '}
            <span className="font-medium text-foreground">
              ₱{maxCredit.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
            </span>
            .
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sc-refund-amount">Refund Amount (₱)</Label>
              <Input
                id="sc-refund-amount"
                type="number"
                step="0.01"
                min="0.01"
                max={maxCredit}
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
            <Label htmlFor="sc-refund-ref">Reference / Receipt # *</Label>
            <Input
              id="sc-refund-ref"
              placeholder="e.g. GCash Ref 1234567890"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sc-refund-note">Note (optional)</Label>
            <Input
              id="sc-refund-note"
              placeholder="Customer GCash/bank details or reason"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Refund Store Credit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
