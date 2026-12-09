'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Loader2, PlusCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { OrderDialog } from '@/components/dashboard/order-dialog';
import { notifyMessengerAiChanged } from '@/hooks/useMessengerAiActions';
import { useToast } from '@/hooks/use-toast';
import type { OrderFormValues } from '@/lib/schemas/order';
import type { MessengerAiAction, OrderEditItemsPayload } from '@/types';
import type { PreparedCopilotOrder } from '@/types/order-prefill.types';

interface CopilotNewOrderLauncherProps {
  action: MessengerAiAction | null;
  onClose: () => void;
}

export function CopilotNewOrderLauncher({ action, onClose }: CopilotNewOrderLauncherProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [prepared, setPrepared] = useState<PreparedCopilotOrder | null>(null);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [orderDialogOpen, setOrderDialogOpen] = useState(false);
  const [jessaApproved, setJessaApproved] = useState(false);

  useEffect(() => {
    if (!action) {
      setPrepared(null);
      setDecisionOpen(false);
      setOrderDialogOpen(false);
      setJessaApproved(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setJessaApproved(false);
    fetch('/api/messenger-ai/prepare-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionId: action.id }),
    })
      .then(async (res) => {
        const json = (await res.json()) as PreparedCopilotOrder & { error?: string };
        if (!res.ok) throw new Error(json.error || 'Failed to prepare order');
        return json;
      })
      .then((res) => {
        if (cancelled) return;
        setPrepared(res);
        const needsInstallmentCheck = res.prefill.paymentType === 'Installment' && !res.hasPastInstallment;
        const needsChoice =
          res.needsCustomerCreation ||
          Boolean(res.prefill.phoneMatchedDifferentCustomer) ||
          res.addOrNew.defaultMode === 'add' ||
          Boolean(res.addOrNew.canAddToOrderId) ||
          needsInstallmentCheck;
        if (needsChoice) setDecisionOpen(true);
        else setOrderDialogOpen(true);
      })
      .catch((err) => {
        if (cancelled) return;
        toast({ variant: 'destructive', title: 'Could not prepare order', description: err instanceof Error ? err.message : String(err) });
        onClose();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action?.id]);

  const handleOrderCreated = async (orderId: string, values: OrderFormValues) => {
    if (!action) return;
    const finalPayload: OrderEditItemsPayload = {
      kind: 'order_edit_items',
      orderId,
      createNewOrder: true,
      newOrderPaymentType:
        values.paymentType === 'Lay-away' || values.paymentType === 'Full Payment' || values.paymentType === 'Installment'
          ? values.paymentType
          : 'COD',
      items: values.orderItems.map((i) => ({
        op: 'add',
        productId: i.productId,
        productName: i.productName,
        quantity: i.quantity,
        unitPrice: i.sellingPriceAtSale,
      })),
      note: values.shippingDetails || null,
    };
    const canLinkChat = Boolean(values.customerId) && !prepared?.prefill.phoneMatchedDifferentCustomer;
    await fetch('/api/messenger-ai/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actionId: action.id,
        verdict: 'correct',
        appliedVia: 'form',
        finalPayload,
        formResult: {
          orderId,
          linkCustomerId: canLinkChat ? values.customerId : null,
          summary: `Created order #${orderId.slice(0, 7).toUpperCase()} via form`,
        },
      }),
    }).catch(() => undefined);
    notifyMessengerAiChanged();
    onClose();
  };

  if (!action) return null;

  const needsInstallmentCheck = prepared?.prefill.paymentType === 'Installment' && !prepared.hasPastInstallment;
  const canOpenNewOrder = !needsInstallmentCheck || jessaApproved;

  return (
    <>
      <Dialog open={loading} onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" /> Preparing New Order…
            </DialogTitle>
            <DialogDescription className="text-xs">
              Checking customer phone match, CRM prices, and open orders.
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>

      {prepared && (
        <Dialog open={decisionOpen} onOpenChange={(o) => { if (!o) { setDecisionOpen(false); onClose(); } }}>
          <DialogContent className="sm:max-w-md space-y-2">
            <DialogHeader>
              <DialogTitle className="text-base">Before opening New Order</DialogTitle>
              <DialogDescription className="text-xs">{prepared.addOrNew.reason}</DialogDescription>
            </DialogHeader>

            <div className="space-y-3 text-xs">
              {prepared.prefill.phoneMatchedDifferentCustomer && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 flex items-start gap-2 text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    The phone in chat matched <b>{prepared.prefill.phoneMatchedCustomerName || 'another customer'}</b> (could be an OFW receiver/family member). Double-check the customer inside New Order before saving.
                  </span>
                </div>
              )}

              {prepared.needsCustomerCreation && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-amber-900 dark:text-amber-200">
                  No existing customer matched by phone ({prepared.extractedCustomer.phone || 'no phone in chat'}). Pick the customer or click <b>+ Add Customer</b> inside New Order (pre-filled with {prepared.extractedCustomer.name || action.customerName || 'the chat name'}).
                </div>
              )}

              {prepared.addOrNew.canAddToOrderId && (
                <div className="rounded-lg border border-blue-500/35 bg-blue-500/5 p-2.5 space-y-2">
                  <div className="font-semibold text-blue-900 dark:text-blue-200">
                    {prepared.addOrNew.defaultMode === 'add'
                      ? `Recommended: Add to existing order ${prepared.addOrNew.canAddShortId}`
                      : `Customer also has ${prepared.addOrNew.canAddShortId}`}
                  </div>
                  {prepared.addOrNew.reprintWarning && (
                    <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>Already picked/printed — adding triggers the reprint alert.</span>
                    </div>
                  )}
                  <a
                    href={`/dashboard/orders/${prepared.addOrNew.canAddToOrderId}?copilotEdit=${encodeURIComponent(action.id)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 font-semibold"
                  >
                    <span>Add to {prepared.addOrNew.canAddShortId} ↗</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}

              {needsInstallmentCheck && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 space-y-2">
                  <div className="font-semibold text-rose-900 dark:text-rose-200">
                    First installment? Check Jessa&apos;s sheet
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-medium">
                    <Checkbox checked={jessaApproved} onCheckedChange={(v) => setJessaApproved(v === true)} />
                    <span>Approved in Jessa&apos;s sheet</span>
                  </label>
                </div>
              )}
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => { setDecisionOpen(false); onClose(); }}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={!canOpenNewOrder}
                onClick={() => {
                  setDecisionOpen(false);
                  setOrderDialogOpen(true);
                }}
              >
                <PlusCircle className="h-3.5 w-3.5 mr-1.5" />
                Open New Order
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {prepared && (
        <OrderDialog
          mode="create"
          open={orderDialogOpen}
          onOpenChange={(o) => {
            setOrderDialogOpen(o);
            if (!o) onClose();
          }}
          prefill={prepared.prefill}
          onOrderCreated={handleOrderCreated}
        />
      )}
    </>
  );
}
