'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Scissors } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SplitOrderDialog } from './split-order-dialog';
import { isOrderSplittableStatus } from '@/lib/services/orders/order-split-rules';
import type { OrderItem, OrderStatus } from '@/types/order.types';

interface SplitOrderDetailButtonProps {
  orderId: string;
  orderStatus: OrderStatus;
  orderItems: OrderItem[];
  subtotal?: number;
  totalDiscount?: number;
  insuranceFee?: number;
  shippingFee?: number;
  totalAmount: number;
  amountPaid: number;
  paymentType?: string;
  /** Order or box tracking number: a shipped order can't be split. */
  trackingNumber?: string | null;
  canSplit: boolean;
  /** Reload the order page behind the dialog once the split is saved. */
  onSplit?: () => void;
}

export function SplitOrderDetailButton({
  orderId,
  orderStatus,
  orderItems,
  subtotal,
  totalDiscount,
  insuranceFee,
  shippingFee,
  totalAmount,
  amountPaid,
  paymentType,
  trackingNumber,
  canSplit,
  onSplit,
}: SplitOrderDetailButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const source = useMemo(
    () => ({
      subtotal: Number(subtotal || 0),
      totalDiscount: Number(totalDiscount || 0),
      insuranceFee: Number(insuranceFee || 0),
      shippingFee: Number(shippingFee || 0),
      totalAmount: Number(totalAmount || 0),
      amountPaid: Number(amountPaid || 0),
    }),
    [subtotal, totalDiscount, insuranceFee, shippingFee, totalAmount, amountPaid],
  );

  const totalPieces = orderItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
  const eligible = canSplit && isOrderSplittableStatus(orderStatus) && totalPieces >= 2 && !trackingNumber;
  // The dialog stays mounted after a split (result screen) even if the refreshed order
  // has only 1 piece left and the button itself is hidden.
  if (!eligible && !open) return null;

  return (
    <>
      {eligible && (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <Scissors className="mr-2 h-4 w-4" /> Split Items
        </Button>
      )}
      {/* Mounted only while open: every open starts with fresh state and reloads the context. */}
      {open && (
        <SplitOrderDialog
          open={open}
          onOpenChange={setOpen}
          orderId={orderId}
          orderStatus={orderStatus}
          orderItems={orderItems}
          source={source}
          sourceSaleType={paymentType}
          onSplit={() => (onSplit ? onSplit() : router.refresh())}
          onOpenNewOrder={(res) => router.push(`/dashboard/orders/${res.newOrderId}`)}
        />
      )}
    </>
  );
}
