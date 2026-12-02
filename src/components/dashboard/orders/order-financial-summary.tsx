import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import type { Order } from '@/types';

interface OrderFinancialSummaryProps {
  order: Order;
  payments: Array<{ paymentMethod?: string; amount?: number }>;
  shippingFee: number;
  processingFee: number;
  storeCreditIssued: number;
  refundedAmount: number;
}

export function OrderFinancialSummary({
  order,
  payments,
  shippingFee,
  processingFee,
  storeCreditIssued,
  refundedAmount,
}: OrderFinancialSummaryProps) {
  return (
    <Card className="md:col-span-2">
      <CardHeader><CardTitle>Financial Summary</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Subtotal</span>
          <span>₱{(order.subtotal ?? 0).toFixed(2)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Discount</span>
          <span className="text-destructive">- ₱{(order.totalDiscount ?? 0).toFixed(2)}</span>
        </div>
        {!!order.insurance_fee && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Insurance Fee (1%)</span>
            <span>+ ₱{order.insurance_fee.toFixed(2)}</span>
          </div>
        )}
        {!!order.shipping_fee && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Shipping Fee</span>
            <span>+ ₱{order.shipping_fee.toFixed(2)}</span>
          </div>
        )}
        {order.shipping_payment_type && (
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Shipping Type</span>
            <span className="capitalize font-medium text-foreground">{order.shipping_payment_type}</span>
          </div>
        )}
        <Separator />
        <div className="flex justify-between font-bold text-base">
          <span>Total</span>
          <span>₱{(order.totalAmount || 0).toFixed(2)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Amount Paid</span>
          <span>₱{(order.amountPaid || 0).toFixed(2)}</span>
        </div>
        {storeCreditIssued > 0 && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Store Credit Issued</span>
            <span className="text-destructive">- ₱{storeCreditIssued.toFixed(2)}</span>
          </div>
        )}
        {refundedAmount > 0 && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Refunded</span>
            <span className="text-destructive">- ₱{refundedAmount.toFixed(2)}</span>
          </div>
        )}
        {(shippingFee > 0 || processingFee > 0) && (() => {
          const codPayments = payments.filter((p) => p.paymentMethod?.toLowerCase().includes('cod'));
          const actualCodCollected = codPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
          const displayCod = actualCodCollected > 0 ? actualCodCollected : (order.amountPaid || 0);

          const totalDeductions = shippingFee + processingFee;
          const netRemittance = displayCod - totalDeductions;
          const difference = netRemittance - (order.totalAmount || 0);
          const showDifference = difference !== 0 && order.paymentType === 'COD';

          return (
            <div className="bg-muted/30 p-2 rounded-md mt-1 mb-2">
              <div className="flex justify-between text-muted-foreground text-xs">
                <span>COD Collected</span><span>₱{displayCod.toFixed(2)}</span>
              </div>
              {shippingFee > 0 && (
                <div className="flex justify-between text-destructive text-xs">
                  <span>Shipping Fee</span><span>- ₱{shippingFee.toFixed(2)}</span>
                </div>
              )}
              {processingFee > 0 && (
                <div className="flex justify-between text-destructive text-xs">
                  <span>Courier / Processing Fee</span><span>- ₱{processingFee.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-primary text-xs font-semibold mt-1 pt-1 border-t">
                <span>Net Remittance</span><span>₱{netRemittance.toFixed(2)}</span>
              </div>
              {showDifference && (
                <div className={`flex justify-between text-xs font-semibold mt-1 pt-1 border-t ${difference > 0 ? 'text-emerald-600' : 'text-destructive'}`}>
                  <span>{difference > 0 ? 'Additional Shipping Profit' : 'Shipping Loss / Extra Fee'}</span>
                  <span>{difference > 0 ? '+' : '-'} ₱{Math.abs(difference).toFixed(2)}</span>
                </div>
              )}
            </div>
          );
        })()}
        <div className="flex justify-between font-semibold text-base">
          <span>Balance Due</span>
          <span>₱{(order.balanceDue || 0).toFixed(2)}</span>
        </div>
      </CardContent>
    </Card>
  );
}
