'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSupabase } from '@/lib/supabase/hooks';
import { useUserProfile } from '@/hooks/useUserProfile';
import { resolveOpenOrderIssues } from '@/lib/services/order-issues-service';
import {
  findDuplicateTrackingConflicts,
  formatTrackingConflictMessage,
  type TrackingConflict,
} from '@/lib/services/shipping/tracking-validation';
import {
  evaluateDispatchPaymentGate,
  type DispatchGateOrder,
  type DispatchGateResult,
} from '@/lib/services/shipping/dispatch-payment-guard';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { AlertTriangle, Loader2 } from 'lucide-react';

interface MarkShippedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  currentTrackingNumber?: string;
  onSuccess: () => void;
}

export function MarkShippedDialog({
  open,
  onOpenChange,
  orderId,
  currentTrackingNumber = '',
  onSuccess,
}: MarkShippedDialogProps) {
  const supabase = useSupabase();
  const { userProfile } = useUserProfile();
  const { toast } = useToast();
  const isManagement = Boolean(userProfile?.roles?.some((r) => r === 'Owner' || r === 'Admin'));
  const actorName = `${userProfile?.firstName || ''} ${userProfile?.lastName || ''}`.trim() || userProfile?.email || 'Staff';

  const [trackingNumber, setTrackingNumber] = useState(currentTrackingNumber);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orderInfo, setOrderInfo] = useState<(DispatchGateOrder & { customerId: string | null }) | null>(null);
  const [sameCustomerConflicts, setSameCustomerConflicts] = useState<TrackingConflict[]>([]);
  const [confirmCombined, setConfirmCombined] = useState(false);
  const [paymentGate, setPaymentGate] = useState<DispatchGateResult | null>(null);
  const [confirmRiderCod, setConfirmRiderCod] = useState(false);
  const [overrideGate, setOverrideGate] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  useEffect(() => {
    setTrackingNumber(currentTrackingNumber);
    setSameCustomerConflicts([]);
    setConfirmCombined(false);
    setPaymentGate(null);
    setConfirmRiderCod(false);
    setOverrideGate(false);
    setOverrideReason('');
    if (!open || !supabase || !orderId) return;

    supabase
      .from('orders')
      .select('id, customer_id, payment_method, total_amount, amount_paid, balance_due, shipping_fee, installment_months, monthly_payment, notes, shipping_payment_type')
      .eq('id', orderId)
      .maybeSingle()
      .then((res: { data: Record<string, unknown> | null }) => {
        const data = res.data;
        if (!data) return;
        setOrderInfo({
          id: String(data.id),
          customerId: data.customer_id ? String(data.customer_id) : null,
          paymentType: data.payment_method ? String(data.payment_method) : null,
          totalAmount: Number(data.total_amount || 0),
          amountPaid: Number(data.amount_paid || 0),
          balanceDue: Number(data.balance_due || 0),
          shippingFee: Number(data.shipping_fee || 0),
          installmentMonths: data.installment_months ? Number(data.installment_months) : null,
          monthlyPayment: data.monthly_payment ? Number(data.monthly_payment) : null,
          trackingNumber: currentTrackingNumber,
          notes: data.notes ? String(data.notes) : null,
          shippingPaymentType: data.shipping_payment_type ? String(data.shipping_payment_type) : null,
        });
      });
  }, [open, orderId, currentTrackingNumber, supabase]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;

    setIsSubmitting(true);
    try {
      const conflicts = await findDuplicateTrackingConflicts(supabase, trackingNumber, orderId);
      if (conflicts.length > 0) {
        const myCustomerId = orderInfo?.customerId || null;
        const allSameCustomer = Boolean(myCustomerId && conflicts.every((c) => c.customerId === myCustomerId));
        if (!allSameCustomer) {
          toast({ variant: 'destructive', title: 'Duplicate Tracking Number', description: formatTrackingConflictMessage(conflicts) });
          return;
        }
        if (!confirmCombined) {
          setSameCustomerConflicts(conflicts);
          toast({ variant: 'destructive', title: 'Confirm Combined Shipment', description: 'This tracking number is already on another order for this customer. Check the confirmation box to proceed.' });
          return;
        }
      }

      if (orderInfo) {
        const gate = evaluateDispatchPaymentGate(orderInfo, 'Shipped', trackingNumber);
        if (!gate.allowed) {
          const riderOk = gate.allowRiderCodConfirm && confirmRiderCod;
          const overrideOk = isManagement && overrideGate && overrideReason.trim().length >= 3;
          if (!riderOk && !overrideOk) {
            setPaymentGate(gate);
            toast({ variant: 'destructive', title: 'Payment Required Before Dispatch', description: gate.message });
            return;
          }
        }
      }

      const { error } = await supabase
        .from('orders')
        .update({ status: 'Shipped', tracking_number: trackingNumber || null, shipped_at: new Date().toISOString() })
        .eq('id', orderId);
      if (error) throw error;

      if (sameCustomerConflicts.length > 0 && confirmCombined) {
        await supabase.from('order_logs').insert({
          order_id: orderId,
          status: 'Combined Shipment Confirmed',
          user_name: actorName,
          snapshot_data: { trackingNumber, sharedWith: sameCustomerConflicts.map((c) => c.shortId) },
        });
      }
      if (paymentGate && !paymentGate.allowed) {
        await supabase.from('order_logs').insert({
          order_id: orderId,
          status: 'Dispatch Payment Gate Confirmed',
          user_name: actorName,
          snapshot_data: {
            channel: paymentGate.channel,
            reason: confirmRiderCod ? 'Rider/carrier COD/COP confirmed' : overrideReason.trim(),
          },
        });
      }

      await resolveOpenOrderIssues(supabase, orderId);
      toast({ title: 'Order Updated', description: 'The order has been marked as shipped.' });
      onSuccess();
      onOpenChange(false);
    } catch (error) {
      console.error('Error updating order:', error);
      toast({
        variant: 'destructive',
        title: 'Failed to update order',
        description: error instanceof Error ? error.message : 'Something went wrong.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Mark as Shipped</DialogTitle>
            <DialogDescription>
              Enter the tracking number for this order. The status will be updated to &quot;Shipped&quot;.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="trackingNumber">Tracking Number (Optional)</Label>
              <Input
                id="trackingNumber"
                placeholder="e.g. JNT1234567890"
                value={trackingNumber}
                onChange={(e) => {
                  setTrackingNumber(e.target.value);
                  setSameCustomerConflicts([]);
                  setConfirmCombined(false);
                }}
              />
            </div>

            {sameCustomerConflicts.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                <p className="font-semibold">
                  Shared tracking with same customer: {sameCustomerConflicts.map((c) => `#${c.shortId}`).join(', ')}
                </p>
                <div className="flex items-center space-x-2">
                  <Checkbox id="confirmCombined" checked={confirmCombined} onCheckedChange={(c) => setConfirmCombined(c === true)} />
                  <Label htmlFor="confirmCombined" className="cursor-pointer text-xs font-medium">
                    Confirm combined shipment (same customer)
                  </Label>
                </div>
              </div>
            )}

            {paymentGate && !paymentGate.allowed && (
              <div className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-900 space-y-2">
                <div className="flex items-start gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{paymentGate.message}</span>
                </div>
                <Link href={`/dashboard/orders/${orderId}`} target="_blank" rel="noreferrer" className="block underline font-semibold">
                  Open Order to Log Payment
                </Link>
                {paymentGate.allowRiderCodConfirm && (
                  <div className="flex items-center space-x-2 pt-1">
                    <Checkbox id="confirmRiderCod" checked={confirmRiderCod} onCheckedChange={(c) => setConfirmRiderCod(c === true)} />
                    <Label htmlFor="confirmRiderCod" className="cursor-pointer text-xs">
                      Confirm rider/carrier will collect COD/COP
                    </Label>
                  </div>
                )}
                {isManagement && (
                  <div className="space-y-1.5 border-t border-red-200 pt-2">
                    <div className="flex items-center space-x-2">
                      <Checkbox id="overrideMarkShipped" checked={overrideGate} onCheckedChange={(c) => setOverrideGate(c === true)} />
                      <Label htmlFor="overrideMarkShipped" className="cursor-pointer text-xs font-semibold">
                        Owner/Admin override
                      </Label>
                    </div>
                    {overrideGate && (
                      <Input
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="Required reason (min 3 chars)"
                        className="h-8 bg-white text-xs"
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Tracking &amp; Ship
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
