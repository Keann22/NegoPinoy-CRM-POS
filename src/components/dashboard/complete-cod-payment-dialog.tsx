'use client';

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { useSupabase } from "@/lib/supabase/hooks";
import { useToast } from "@/hooks/use-toast";
import { resolveOpenOrderIssues, STATUSES_THAT_CLEAR_ORDER_ISSUES } from "@/lib/services/order-issues-service";
import { AlertTriangle, ExternalLink, Loader2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  evaluateCodCompletionWarnings,
  extractPendingPaymentProofs,
  type CodCompletionWarning,
} from "@/lib/payments/cod-complete-guard";
import { paymentEffect } from "@/lib/services/payments/order-payment-rules";
import { adjustCustomerStoreCredit } from "@/lib/services/payments/store-credit-service";
import type { MessengerAiAction } from "@/types";
import type { Order } from "@/app/dashboard/orders/page";
import { useEffect, useState } from "react";

const codSchema = z.object({
  amountCollected: z.coerce.number().min(0, "Amount cannot be negative"),
  amountRemitted: z.coerce.number().min(0, "Amount cannot be negative"),
}).refine(data => data.amountCollected >= data.amountRemitted, {
  message: "Remitted amount cannot be greater than collected amount",
  path: ["amountRemitted"]
});

type CodFormValues = z.infer<typeof codSchema>;

interface CompleteCodPaymentDialogProps {
  order: Order | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export function CompleteCodPaymentDialog({ order, open, onOpenChange, onSuccess }: CompleteCodPaymentDialogProps) {
  const supabase = useSupabase();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [warnings, setWarnings] = useState<CodCompletionWarning[]>([]);
  const [loadingGuard, setLoadingGuard] = useState(false);
  const [confirmedOverride, setConfirmedOverride] = useState(false);

  const form = useForm<CodFormValues>({
    resolver: zodResolver(codSchema),
    defaultValues: {
      amountCollected: order?.balanceDue ?? 0,
      amountRemitted: order?.balanceDue ?? 0,
    },
  });

  useEffect(() => {
    if (order && open) {
      form.reset({
        amountCollected: order.balanceDue > 0 ? order.balanceDue : 0,
        amountRemitted: order.balanceDue > 0 ? order.balanceDue : 0,
      });
    }
  }, [order, open, form]);

  useEffect(() => {
    if (!order || !open) {
      setWarnings([]);
      setConfirmedOverride(false);
      setLoadingGuard(false);
      return;
    }
    let cancelled = false;
    setLoadingGuard(true);
    setConfirmedOverride(false);
    setWarnings([]);

    (async () => {
      const [ordRes, copilotRes] = await Promise.all([
        supabase
          ? supabase
              .from('orders')
              .select('tracking_number, shipping_payment_type')
              .eq('id', order.id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        fetch(`/api/messenger-ai/for-order?orderId=${encodeURIComponent(order.id)}`)
          .then(async (res) => {
            if (!res.ok) return [];
            const json = (await res.json()) as { primary?: MessengerAiAction[]; hints?: MessengerAiAction[] };
            return extractPendingPaymentProofs([...(json.primary ?? []), ...(json.hints ?? [])]);
          })
          .catch(() => []),
      ]);
      if (cancelled) return;
      const ordRow = ordRes?.data as { tracking_number?: string | null; shipping_payment_type?: string | null } | null;
      setWarnings(
        evaluateCodCompletionWarnings({
          trackingNumber: ordRow?.tracking_number ?? null,
          shippingPaymentType: ordRow?.shipping_payment_type ?? null,
          pendingPaymentProofs: copilotRes,
        })
      );
      setLoadingGuard(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [order, open, supabase]);

  const amountCollected = form.watch("amountCollected") || 0;
  const amountRemitted = form.watch("amountRemitted") || 0;
  const processingFee = Math.max(0, amountCollected - amountRemitted);

  async function onSubmit(values: CodFormValues) {
    if (!order || !supabase) return;
    if (warnings.length > 0 && !confirmedOverride) return;
    
    setIsSubmitting(true);
    try {
        // 1. Get current order data to ensure it's up to date
        const { data: currentOrderData, error: fetchError } = await supabase
            .from('orders')
            .select('*')
            .eq('id', order.id)
            .single();
            
        if (fetchError || !currentOrderData) {
            throw new Error("Order does not exist!");
        }

        const effect = paymentEffect(
            {
                amount_paid: currentOrderData.amount_paid,
                total_amount: currentOrderData.total_amount ?? Number(currentOrderData.amount_paid || 0) + Number(currentOrderData.balance_due || 0),
                shipping_fee: currentOrderData.shipping_fee,
                status: currentOrderData.status,
                payment_method: currentOrderData.payment_method,
            },
            values.amountCollected,
            'COD Payed',
        );
        const newAmountPaid = effect.newAmountPaid;
        const newBalanceDue = effect.newBalanceDue;
        const newStatus = newBalanceDue <= 0 ? 'Completed' : currentOrderData.status;

        // 2. Log Payment for the collected amount
        const { data: insertedPayment, error: paymentError } = await supabase
            .from('payments')
            .insert({
                order_id: order.id,
                payment_date: new Date().toISOString(),
                amount: values.amountCollected,
                payment_method: 'COD Payed',
                notes: processingFee > 0 ? `Remitted: ₱${values.amountRemitted.toFixed(2)}, Fee: ₱${processingFee.toFixed(2)}` : 'Full Remittance',
            })
            .select('id')
            .single();

        if (paymentError) throw paymentError;

        // 3. Update Order
        const { error: updateError } = await supabase
            .from('orders')
            .update({
                amount_paid: newAmountPaid,
                balance_due: newBalanceDue,
                status: newStatus,
            })
            .eq('id', order.id);

        if (updateError) throw updateError;

        if (effect.overpayment > 0.009 && currentOrderData.customer_id) {
            await adjustCustomerStoreCredit(supabase, {
                customerId: currentOrderData.customer_id,
                delta: effect.overpayment,
                reason: 'overpayment',
                orderId: order.id,
                paymentId: insertedPayment?.id ?? null,
            });
        }

        if (STATUSES_THAT_CLEAR_ORDER_ISSUES.includes(newStatus)) {
            await resolveOpenOrderIssues(supabase, order.id);
        }

        // 4. Log Processing Fee Expense if any
        if (processingFee > 0) {
            const { error: expenseError } = await supabase
                .from('expenses')
                .insert({
                    expense_date: new Date().toISOString(),
                    amount: processingFee,
                    category: 'Processing Fee',
                    description: `Courier Fee for Order #${order.id.substring(0, 7).toUpperCase()}`
                });
                
            if (expenseError) throw expenseError;
        }
        
        toast({
            title: "COD Payment Completed",
            description: processingFee > 0 
                ? `Logged ₱${values.amountCollected.toFixed(2)} received and ₱${processingFee.toFixed(2)} processing fee.` 
                : `Order payment of ₱${values.amountCollected.toFixed(2)} logged.`,
        });
        
        onSuccess();
    } catch (error: unknown) {
        console.error("COD completion failed:", error);
        const message = error instanceof Error ? error.message : 'Unexpected error completing COD payment';
        toast({ variant: "destructive", title: "Failed to complete COD", description: message });
    } finally {
        setIsSubmitting(false);
    }
  }

  if (!order) return null;

  return (
    <Dialog open={open} onOpenChange={(val) => !isSubmitting && onOpenChange(val)}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Complete COD Payment</DialogTitle>
          <DialogDescription>
            Enter the details for the COD delivery of Order #{order.id.substring(0, 7).toUpperCase()}.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            
            <div className="rounded-lg border p-4 bg-muted/50 space-y-2">
                <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Order Balance Due:</span>
                    <span className="font-medium">₱{order.balanceDue.toFixed(2)}</span>
                </div>
                {processingFee > 0 && (
                    <div className="flex justify-between text-sm text-destructive">
                        <span>Courier Processing Fee:</span>
                        <span className="font-medium">- ₱{processingFee.toFixed(2)}</span>
                    </div>
                )}
            </div>

            {loadingGuard && (
              <p className="text-xs text-muted-foreground">
                Checking order shipping &amp; pending GCash proofs...
              </p>
            )}

            {!loadingGuard && warnings.length > 0 && (
              <div
                className={`rounded-lg border p-3 space-y-2.5 text-xs ${
                  warnings.some((w) => w.severity === 'high')
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-950 dark:text-rose-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Double-check before logging COD Remittance</span>
                </div>
                <ul className="space-y-1.5 pl-1">
                  {warnings.map((w) => (
                    <li key={w.code} className="leading-snug">
                      <span className="font-semibold">{w.title}:</span> {w.detail}
                    </li>
                  ))}
                </ul>
                <div>
                  <a
                    href={`/dashboard/orders/${order.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold underline"
                  >
                    Open Order &rarr; Log Payment
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <label
                  htmlFor="cod-remittance-override"
                  className="flex items-start gap-2 pt-1 border-t border-current/15 cursor-pointer"
                >
                  <Checkbox
                    id="cod-remittance-override"
                    checked={confirmedOverride}
                    onCheckedChange={(checked) => setConfirmedOverride(checked === true)}
                    className="mt-0.5"
                  />
                  <span className="leading-snug font-medium">
                    I confirm this is a real courier COD remittance (not GCash, bank transfer, or cash).
                  </span>
                </label>
              </div>
            )}

            <FormField
              control={form.control}
              name="amountCollected"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Amount Collected from Customer (₱)</FormLabel>
                  <FormControl>
                    <Input 
                        type="number" 
                        step="0.01" 
                        placeholder="0.00" 
                        {...field} 
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {loadingGuard && (
              <p className="text-xs text-muted-foreground">
                Checking order shipping &amp; pending GCash proofs...
              </p>
            )}

            {!loadingGuard && warnings.length > 0 && (
              <div
                className={`rounded-lg border p-3 space-y-2.5 text-xs ${
                  warnings.some((w) => w.severity === 'high')
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-950 dark:text-rose-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Double-check before logging COD Remittance</span>
                </div>
                <ul className="space-y-1.5 pl-1">
                  {warnings.map((w) => (
                    <li key={w.code} className="leading-snug">
                      <span className="font-semibold">{w.title}:</span> {w.detail}
                    </li>
                  ))}
                </ul>
                <div>
                  <a
                    href={`/dashboard/orders/${order.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold underline"
                  >
                    Open Order &rarr; Log Payment
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <label
                  htmlFor="cod-remittance-override"
                  className="flex items-start gap-2 pt-1 border-t border-current/15 cursor-pointer"
                >
                  <Checkbox
                    id="cod-remittance-override"
                    checked={confirmedOverride}
                    onCheckedChange={(checked) => setConfirmedOverride(checked === true)}
                    className="mt-0.5"
                  />
                  <span className="leading-snug font-medium">
                    I confirm this is a real courier COD remittance (not GCash, bank transfer, or cash).
                  </span>
                </label>
              </div>
            )}

            <FormField
              control={form.control}
              name="amountRemitted"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Actual Amount Remitted to You (₱)</FormLabel>
                  <FormControl>
                    <Input 
                        type="number" 
                        step="0.01" 
                        placeholder="0.00" 
                        {...field} 
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {processingFee > 0 && (
                <p className="text-sm text-muted-foreground">
                    A <span className="font-medium text-black">₱{processingFee.toFixed(2)}</span> processing fee will automatically be recorded in Accounting &gt; Expenses. The collected amount will be credited to the customer.
                </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || loadingGuard || (warnings.length > 0 && !confirmedOverride)}
              >
                {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Confirm & Complete
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
