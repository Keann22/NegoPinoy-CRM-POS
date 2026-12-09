'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Merge } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MergeOrdersDialog } from './merge-orders-dialog';
import { useCustomerMergeableOrders } from '@/hooks/orders/useCustomerMergeableOrders';
import { isOrderMergeableStatus } from '@/lib/services/orders/order-merge-rules';
import type { OrderStatus } from '@/types/order.types';

interface MergeOrderDetailButtonProps {
  orderId: string;
  customerId?: string;
  customerName?: string;
  orderStatus: OrderStatus;
  trackingNumber?: string | null;
  canMerge: boolean;
  onMerged: () => void;
}

export function MergeOrderDetailButton({
  orderId,
  customerId,
  customerName,
  orderStatus,
  trackingNumber,
  canMerge,
  onMerged,
}: MergeOrderDetailButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const eligible = canMerge && Boolean(customerId) && isOrderMergeableStatus(orderStatus) && !trackingNumber;
  const { candidates, reloadCandidates } = useCustomerMergeableOrders(customerId, customerName, eligible);

  if (!eligible || candidates.length < 2) return null;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Merge className="mr-2 h-4 w-4" /> Merge Orders ({candidates.length})
      </Button>
      <MergeOrdersDialog
        open={open}
        onOpenChange={setOpen}
        orders={candidates}
        selectableMode
        initialTargetId={orderId}
        onMerged={(res) => {
          reloadCandidates();
          if (res && res.targetOrderId !== orderId) {
            router.push(`/dashboard/orders/${res.targetOrderId}`);
          } else {
            onMerged();
          }
        }}
      />
    </>
  );
}
