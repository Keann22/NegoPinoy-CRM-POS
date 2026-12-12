'use client';

import { MergeOrderDetailButton } from './merge-order-detail-button';
import { MovePaymentDetailButton } from './move-payment-detail-button';
import { SplitOrderDetailButton } from './split-order-detail-button';
import { extractBoxTrackingNumber } from '@/lib/services/orders/order-merge-rules';
import type { Order, OrderItem } from '@/types/order.types';

/** Merge Orders, Split Items, and Move Payment on Order Detail (Sales and Owners, the customer's own agent). */
export function OrderMergeSplitButtons({
  order,
  orderItems,
  customerName,
  canEdit,
  onMerged,
}: {
  order: Order;
  orderItems: OrderItem[];
  customerName?: string;
  canEdit: boolean;
  onMerged: () => void;
}) {
  const trackingNumber = order.tracking_number || extractBoxTrackingNumber(order.boxes_config);
  return (
    <>
      <MergeOrderDetailButton
        orderId={order.id}
        customerId={order.customerId}
        customerName={customerName}
        orderStatus={order.orderStatus}
        trackingNumber={trackingNumber}
        canMerge={canEdit}
        onMerged={onMerged}
      />
      <SplitOrderDetailButton
        orderId={order.id}
        orderStatus={order.orderStatus}
        orderItems={orderItems}
        subtotal={order.subtotal}
        totalDiscount={order.totalDiscount}
        insuranceFee={order.insurance_fee}
        shippingFee={order.shipping_fee}
        totalAmount={order.totalAmount}
        amountPaid={order.amountPaid ?? 0}
        paymentType={order.paymentType}
        trackingNumber={trackingNumber}
        canSplit={canEdit}
        onSplit={onMerged}
      />
      <MovePaymentDetailButton
        orderId={order.id}
        orderStatus={order.orderStatus}
        amountPaid={order.amountPaid ?? 0}
        trackingNumber={trackingNumber}
        canMove={canEdit}
        onMoved={onMerged}
      />
    </>
  );
}
