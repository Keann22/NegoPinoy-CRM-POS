'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, PackageOpen } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { notifyMessengerAiChanged } from '@/hooks/useMessengerAiActions';
import { useToast } from '@/hooks/use-toast';
import { useSupabase } from '@/lib/supabase/hooks';
import { cn } from '@/lib/utils';
import type { PaidCancelDisposition } from '@/lib/services/orders/order-cancel-service';
import { REFUND_PAYMENT_METHODS, type RefundPaymentMethod } from '@/types/store-credit.types';

export interface CancelOrderTarget {
  id: string;
  customerName?: string | null;
  status?: string | null;
  amountPaid?: number | null;
  totalAmount?: number | null;
}

interface CancelOrderDialogProps {
  order: CancelOrderTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source?: string;
  defaultReason?: string;
  copilotActionId?: string | null;
  onCancelled?: (result: { cancelled: boolean; requiresOwnerApproval?: boolean }) => void;
}

const PICKED_STATUSES = ['Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping', 'For Pick-up'];

const QUICK_REASONS = [
  'Customer cancelled',
  'No reply / unresponsive',
  'Duplicate order',
  'Out of stock',
];

const DISPOSITIONS: { value: PaidCancelDisposition; label: string; hint: string }[] = [
  { value: 'store_credit', label: 'Add to customer Store Credit', hint: 'Adds the paid amount to their store credit balance with a ledger entry.' },
  { value: 'refund_now', label: 'Refund now (log cash/e-wallet payout)', hint: 'Immediately logs the refund in Expenses and order notes — no store credit added.' },
  { value: 'refund_pending', label: 'Mark for Refund', hint: 'Alerts owners to pay out the refund and log it later.' },
  { value: 'already_handled', label: 'Already handled / transferred', hint: 'Payment was already moved or settled elsewhere.' },
];

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function CancelOrderDialog({
  order,
  open,
  onOpenChange,
  source = 'app',
  defaultReason = '',
  copilotActionId,
  onCancelled,
}: CancelOrderDialogProps) {
  const supabase = useSupabase();
  const { isManagement } = useRoleCheck();
  const { toast } = useToast();

  const [reason, setReason] = useState(defaultReason);
  const [disposition, setDisposition] = useState<PaidCancelDisposition | ''>('');
  const [refundMethod, setRefundMethod] = useState<RefundPaymentMethod>('GCash');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [liveInfo, setLiveInfo] = useState<{ status: string | null; amountPaid: number; customerName: string | null } | null>(null);

  useEffect(() => {
    if (!open || !order) {
      setReason(defaultReason);
      setDisposition('');
      setRefundMethod('GCash');
      setRefundAmount('');
      setRefundReference('');
      setLiveInfo(null);
      return;
    }
    setReason(defaultReason);
    setDisposition('');
    setRefundMethod('GCash');
    setRefundAmount(order.amountPaid != null ? Number(order.amountPaid).toFixed(2) : '');
    setRefundReference('');
    if (order.amountPaid !== undefined && order.amountPaid !== null && order.status) {
      setLiveInfo({
        status: order.status,
        amountPaid: Number(order.amountPaid) || 0,
        customerName: order.customerName || null,
      });
      return;
    }
    if (!supabase) return;
    let cancelled = false;
    supabase
      .from('orders')
      .select('status, amount_paid, customers(full_name)')
      .eq('id', order.id)
      .maybeSingle()
      .then(({ data }: { data: { status: string | null; amount_paid: number | null; customers: { full_name: string | null } | { full_name: string | null }[] | null } | null }) => {
        if (cancelled || !data) return;
        const cust = Array.isArray(data.customers) ? data.customers[0] : data.customers;
        setLiveInfo({
          status: data.status ?? order.status ?? null,
          amountPaid: Number(data.amount_paid || 0),
          customerName: cust?.full_name ?? order.customerName ?? null,
        });
        setRefundAmount(Number(data.amount_paid || 0).toFixed(2));
      });
    return () => { cancelled = true; };
  }, [open, order, defaultReason, supabase]);

  if (!order) return null;

  const shortId = `#${order.id.slice(0, 7).toUpperCase()}`;
  const status = liveInfo?.status ?? order.status ?? '';
  const customerName = liveInfo?.customerName ?? order.customerName ?? 'Customer';
  const paid = liveInfo?.amountPaid ?? Number(order.amountPaid || 0);
  const isPaid = paid > 0.009;
  const isPicked = PICKED_STATUSES.includes(status);

  const parsedRefundAmount = Number(refundAmount);
  const canSubmit = !submitting
    && reason.trim().length > 0
    && (!isPaid || !isManagement || disposition !== '')
    && (disposition !== 'refund_now' || (
      refundReference.trim().length > 0
      && Number.isFinite(parsedRefundAmount)
      && parsedRefundAmount >= 0.01
      && parsedRefundAmount <= paid + 0.009
    ));

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/orders/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          reason: reason.trim(),
          paidDisposition: isPaid && isManagement ? disposition : undefined,
          refundMethod: disposition === 'refund_now' ? refundMethod : undefined,
          refundAmount: disposition === 'refund_now' ? parsedRefundAmount : undefined,
          refundReference: disposition === 'refund_now' ? refundReference.trim() : undefined,
          source,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not cancel order');

      window.dispatchEvent(new Event('staff-tasks-changed'));
      window.dispatchEvent(new Event('ship-holds-changed'));
      if (copilotActionId) {
        await fetch('/api/messenger-ai/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actionId: copilotActionId,
            verdict: 'correct',
            appliedVia: 'form',
            finalPayload: { kind: 'order_cancel', orderId: order.id, reason: reason.trim() },
            formResult: {
              orderId: order.id,
              summary: data.requiresOwnerApproval
                ? `Cancel request sent to owners for ${shortId} via form`
                : `Cancelled ${shortId} via form`,
            },
          }),
        }).catch(() => undefined);
        notifyMessengerAiChanged();
      }

      toast({
        title: data.requiresOwnerApproval ? 'Sent to Owners' : 'Order Cancelled',
        description: data.outcome,
      });
      onOpenChange(false);
      onCancelled?.({ cancelled: !!data.cancelled, requiresOwnerApproval: !!data.requiresOwnerApproval });
    } catch (e) {
      toast({
        variant: 'destructive',
        title: 'Cancel failed',
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Cancel Order {shortId}
            {status && <Badge variant="outline">{status}</Badge>}
          </DialogTitle>
          <DialogDescription>
            {customerName}
            {isPaid ? ` · ${peso(paid)} paid` : ' · Unpaid (₱0)'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {isPicked && (
            <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <PackageOpen className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                This order is already <strong>{status}</strong>. Cancelling will automatically create a put-back task for <strong>Al &amp; Edric</strong> to return the items to the shelf.
              </span>
            </div>
          )}

          {isPaid && !isManagement && (
            <div className="flex gap-2 rounded-md border border-rose-300 bg-rose-50 p-2.5 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <strong>{peso(paid)}</strong> is already paid. Submitting will alert the owners to decide <strong>Store Credit</strong> or <strong>Refund</strong> before the order is cancelled.
              </span>
            </div>
          )}

          {isPaid && isManagement && (
            <div className="space-y-2">
              <Label>What happens to the {peso(paid)} paid?</Label>
              <div className="space-y-2">
                {DISPOSITIONS.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() => setDisposition(d.value)}
                    className={cn(
                      'w-full rounded-md border p-2.5 text-left transition-colors',
                      disposition === d.value ? 'border-primary bg-primary/5' : 'hover:bg-muted/60',
                    )}
                  >
                    <p className="text-sm font-medium">{d.label}</p>
                    <p className="text-xs text-muted-foreground">{d.hint}</p>
                  </button>
                ))}
              </div>
              {disposition === 'refund_now' && (
                <div className="grid grid-cols-2 gap-2.5 rounded-md border bg-muted/30 p-3">
                  <div className="space-y-1">
                    <Label htmlFor="cancel-refund-amount" className="text-xs">Refund Amount (₱)</Label>
                    <Input
                      id="cancel-refund-amount"
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={paid}
                      className="h-8 text-xs"
                      value={refundAmount}
                      onChange={(e) => setRefundAmount(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Refund Method</Label>
                    <Select value={refundMethod} onValueChange={(v) => setRefundMethod(v as RefundPaymentMethod)}>
                      <SelectTrigger className="h-8 text-xs">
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
                  <div className="col-span-2 space-y-1">
                    <Label htmlFor="cancel-refund-ref" className="text-xs">Reference / Receipt # *</Label>
                    <Input
                      id="cancel-refund-ref"
                      className="h-8 text-xs"
                      placeholder="e.g. GCash Ref 12345"
                      value={refundReference}
                      onChange={(e) => setRefundReference(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="cancel-reason">Reason for cancellation</Label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs transition-colors',
                    reason === r ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
            <Textarea
              id="cancel-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Write why this order is cancelled..."
            />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Keep Order
          </Button>
          <Button variant="destructive" onClick={handleSubmit} disabled={!canSubmit}>
            {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {isPaid && !isManagement ? 'Send cancel request to owners' : 'Confirm Cancel'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
