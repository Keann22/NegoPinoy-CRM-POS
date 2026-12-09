import { useCallback } from 'react';
import { useSupabase } from '@/lib/supabase/hooks';
import { useToast } from '@/hooks/use-toast';
import { handleStockStatusTransition } from '@/lib/services/orders/order-update';
import { resolveOpenOrderIssues, STATUSES_THAT_CLEAR_ORDER_ISSUES } from '@/lib/services/order-issues-service';
import { evaluateDispatchPaymentGate, type DispatchGateResult } from '@/lib/services/shipping/dispatch-payment-guard';
import type { Order, OrderStatus } from '@/types';

interface UseOrderStatusActionsParams {
  orders: Order[] | null | undefined;
  refetch: () => void;
  setDispatchGateTarget: (target: { order: Order; gate: DispatchGateResult } | null) => void;
  setSelectedOrderIds: (ids: string[]) => void;
}

function gateForOrder(targetOrder: Order) {
  return evaluateDispatchPaymentGate(
    {
      id: targetOrder.id,
      paymentType: targetOrder.paymentType,
      totalAmount: targetOrder.totalAmount,
      amountPaid: targetOrder.amountPaid,
      balanceDue: targetOrder.balanceDue,
      shippingFee: targetOrder.shipping_fee ?? targetOrder.shippingFee,
      installmentMonths: targetOrder.installmentMonths,
      monthlyPayment: targetOrder.monthlyPayment,
      trackingNumber: targetOrder.tracking_number || targetOrder.trackingNumber,
      notes: targetOrder.notes,
      shippingPaymentType: targetOrder.shipping_payment_type,
    },
    'Completed'
  );
}

export function useOrderStatusActions({
  orders,
  refetch,
  setDispatchGateTarget,
  setSelectedOrderIds,
}: UseOrderStatusActionsParams) {
  const supabase = useSupabase();
  const { toast } = useToast();

  const applyOrderStatusChange = useCallback(
    async (orderId: string, currentStatus: OrderStatus | undefined, newStatus: OrderStatus) => {
      if (!supabase || currentStatus === newStatus) return;

      await handleStockStatusTransition(supabase, orderId, currentStatus, newStatus);

      const updatePayload: Record<string, unknown> = { status: newStatus };
      if (['Shipped', 'Completed', 'Payment Received (COD)'].includes(newStatus)) {
        updatePayload.completed_at = new Date().toISOString();
      } else {
        updatePayload.completed_at = null;
      }
      const { error } = await supabase.from('orders').update(updatePayload).eq('id', orderId);
      if (error) throw error;

      if (STATUSES_THAT_CLEAR_ORDER_ISSUES.includes(newStatus)) {
        await resolveOpenOrderIssues(supabase, orderId);
      }
    },
    [supabase]
  );

  const handleStatusChange = useCallback(
    async (orderId: string, newStatus: OrderStatus) => {
      if (!supabase) return;
      try {
        const targetOrder = orders?.find((o) => o.id === orderId);
        if (newStatus === 'Completed' && targetOrder) {
          const gate = gateForOrder(targetOrder);
          if (!gate.allowed) {
            setDispatchGateTarget({ order: targetOrder, gate });
            return;
          }
        }
        await applyOrderStatusChange(orderId, targetOrder?.orderStatus, newStatus);
        toast({ title: 'Order Status Updated', description: `Order has been set to "${newStatus}".` });
        refetch();
      } catch (error: unknown) {
        toast({ variant: 'destructive', title: 'Update failed', description: error instanceof Error ? error.message : String(error) });
      }
    },
    [applyOrderStatusChange, orders, refetch, setDispatchGateTarget, supabase, toast]
  );

  const handleBulkStatusChange = useCallback(
    async (selectedOrderIds: string[], newStatus: OrderStatus) => {
      if (!supabase || selectedOrderIds.length === 0) return;
      if (newStatus === 'Returned') {
        toast({
          variant: 'destructive',
          title: 'Cannot bulk-return',
          description: 'Process returns individually so the item, quantity, and reason can be captured.',
        });
        return;
      }
      if (newStatus === 'Cancelled') {
        toast({
          variant: 'destructive',
          title: 'Cannot bulk-cancel',
          description: 'Cancel orders one by one so the reason, paid amount, and warehouse put-back task are handled properly.',
        });
        return;
      }
      try {
        let skippedUnpaid = 0;
        for (const orderId of selectedOrderIds) {
          const targetOrder = orders?.find((o) => o.id === orderId);
          if (newStatus === 'Completed' && targetOrder) {
            const gate = gateForOrder(targetOrder);
            if (!gate.allowed) {
              skippedUnpaid++;
              continue;
            }
          }
          await applyOrderStatusChange(orderId, targetOrder?.orderStatus, newStatus);
        }
        toast({
          title: skippedUnpaid > 0 ? 'Bulk Update Completed (Some Skipped)' : 'Bulk Update Successful',
          description:
            skippedUnpaid > 0
              ? `Updated ${selectedOrderIds.length - skippedUnpaid} orders; skipped ${skippedUnpaid} unpaid Walk-In/non-SPX order(s).`
              : `${selectedOrderIds.length} orders updated to "${newStatus}".`,
        });
        setSelectedOrderIds([]);
        refetch();
      } catch (error: unknown) {
        toast({ variant: 'destructive', title: 'Update failed', description: error instanceof Error ? error.message : String(error) });
      }
    },
    [applyOrderStatusChange, orders, refetch, setSelectedOrderIds, supabase, toast]
  );

  return { applyOrderStatusChange, handleStatusChange, handleBulkStatusChange };
}
