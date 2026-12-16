'use client';

import { useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { LogPaymentDialog } from '@/components/dashboard/log-payment-dialog';
import { format } from 'date-fns';
import { Merge } from 'lucide-react';
import { type Order } from '@/app/dashboard/orders/page';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';
import { AddCustomerDialog } from '@/components/dashboard/add-customer-dialog';
import { MergeOrdersDialog } from '@/components/dashboard/orders/merge-orders-dialog';
import { StoreCreditLedgerTable } from '@/components/dashboard/customers/StoreCreditLedgerTable';
import { LiveChatMatchCard } from '@/components/dashboard/customers/LiveChatMatchCard';
import { CustomerPersonaCard } from '@/components/dashboard/customers/CustomerPersonaCard';
import { CustomerDetailHeader } from '@/components/dashboard/customers/CustomerDetailHeader';
import { RefundStoreCreditDialog } from '@/components/dashboard/customers/RefundStoreCreditDialog';
import { PendingShopOrdersCard } from '@/components/dashboard/shop/PendingShopOrdersCard';
import { useCustomerDetail, type CustomerProfileData } from '@/hooks/useCustomerDetail';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import {
  extractBoxTrackingNumber,
  hasBoxesConfigItems,
  isOrderMergeableStatus,
} from '@/lib/services/orders/order-merge-rules';
import type { MergeCandidateOrder } from '@/types/order-merge.types';

const getStatusVariant = (status: Order['orderStatus']) => {
  if (['Shipped', 'Completed', 'Waiting for Stock'].includes(status)) return 'outline';
  if (['Processing', 'On-Hold'].includes(status)) return 'secondary';
  if (['Cancelled', 'Returned'].includes(status)) return 'destructive';
  return 'default';
};

export default function CustomerDetailPage() {
  const params = useParams();
  const customerId = params.id as string;
  const router = useRouter();

  const [logPaymentOrder, setLogPaymentOrder] = useState<Order | null>(null);
  const [editingCustomer, setEditingCustomer] = useState<CustomerProfileData | null>(null);
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false);
  const [refundCreditOpen, setRefundCreditOpen] = useState(false);
  const { isManagement, userProfile } = useRoleCheck();
  const canMergeOrders = Boolean(isManagement || userProfile?.roles?.includes('Sales'));

  const {
    customer,
    orders,
    payments,
    ledgerEntries,
    isLoading,
    totalBalanceOwed,
    outstandingOrders,
    refresh,
  } = useCustomerDetail(customerId);

  const isLockedOtherOwner = Boolean(
    !isManagement &&
      customer?.assignedAgentId &&
      userProfile?.id &&
      customer.assignedAgentId !== userProfile.id
  );

  const mergeableOrders = useMemo<MergeCandidateOrder[]>(
    () =>
      orders
        .filter(
          (o) =>
            isOrderMergeableStatus(o.orderStatus) &&
            !o.tracking_number &&
            !o.trackingNumber &&
            !extractBoxTrackingNumber(o.boxes_config)
        )
        .map((o) => ({
          id: o.id,
          customerId: o.customerId || customer?.id || '',
          customerName: customer?.fullName || 'Customer',
          orderDate: o.orderDate,
          orderStatus: o.orderStatus,
          paymentType: o.paymentType,
          totalAmount: Number(o.totalAmount || 0),
          amountPaid: Number(o.amountPaid || 0),
          balanceDue: Number(o.balanceDue || 0),
          shippingFee: Number(o.shipping_fee ?? o.shippingFee ?? 0),
          trackingNumber: o.tracking_number || o.trackingNumber || null,
          installmentMonths: o.installmentMonths ?? null,
          hasBoxesConfig: hasBoxesConfigItems(o.boxes_config),
          hasPackedMetadata: Boolean(o.packed_at || o.shipping_verified),
          shippingPaymentType: o.shipping_payment_type ?? null,
        })),
    [orders, customer?.id, customer?.fullName]
  );

  if (isLoading && !customer) {
    return null; // Handled by loading.tsx
  }

  if (!customer) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Customer Not Found</CardTitle>
          <CardDescription>The requested customer could not be found.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const addressSummary =
    [customer.streetAddress, customer.barangay, customer.city, customer.province]
      .filter(Boolean)
      .join(', ') ||
    customer.addressLine ||
    '';

  return (
    <>
      <div className="space-y-6">
        <CustomerDetailHeader
          customer={customer}
          totalBalanceOwed={totalBalanceOwed}
          isLockedOtherOwner={isLockedOtherOwner}
          onEdit={() => setEditingCustomer(customer)}
          onReassigned={refresh}
          onRefundCredit={isManagement && Number(customer.storeCredit || 0) > 0.009 ? () => setRefundCreditOpen(true) : undefined}
        />

        {/* Live Chat Match Prompt OR Connected Messenger Preview */}
        <LiveChatMatchCard
          customerId={customer.id}
          fullName={customer.fullName}
          mobileNumber={customer.mobileNumber}
          addressSummary={addressSummary}
          psid={customer.psid}
          mode="full"
          onLinked={() => refresh()}
        />

        {/* Customer Persona & Sales Playbook */}
        <CustomerPersonaCard customerId={customer.id} psid={customer.psid} mode="full" />

        {editingCustomer && (
          <AddCustomerDialog
            open={!!editingCustomer}
            onOpenChange={(open) => !open && setEditingCustomer(null)}
            customerToEdit={editingCustomer}
            onSuccess={() => {
              setEditingCustomer(null);
              refresh();
            }}
          />
        )}

        {/* Outstanding Balances Section */}
        <Card>
          <CardHeader>
            <CardTitle>Outstanding Balances</CardTitle>
            <CardDescription>All active orders with a remaining balance.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order Date</TableHead>
                  <TableHead>Total Amount</TableHead>
                  <TableHead>Balance Due</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {outstandingOrders.length > 0 ? (
                  outstandingOrders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell>
                        {order.orderDate ? format(new Date(order.orderDate), 'PPP') : 'N/A'}
                      </TableCell>
                      <TableCell>₱{Number(order.totalAmount || 0).toFixed(2)}</TableCell>
                      <TableCell className="font-semibold">
                        ₱{Number(order.balanceDue || 0).toFixed(2)}
                      </TableCell>
                      <TableCell className="text-right">
                        {!isLockedOtherOwner && (
                          <Button size="sm" onClick={() => setLogPaymentOrder(order)}>
                            Log Payment
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center">
                      No outstanding balances.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Messenger Cart Orders awaiting verification/approval */}
        <PendingShopOrdersCard
          customerId={customer.id}
          psid={customer.psid ?? null}
          onApproved={() => refresh()}
        />

        {/* Order History Section */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle>Order History</CardTitle>
              <CardDescription>A complete log of all orders from this customer.</CardDescription>
            </div>
            {mergeableOrders.length >= 2 && !isLockedOtherOwner && canMergeOrders && (
              <Button variant="outline" size="sm" onClick={() => setMergeDialogOpen(true)}>
                <Merge className="mr-2 h-4 w-4" /> Merge Orders
              </Button>
            )}
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Assigned Agent</TableHead>
                  <TableHead className="text-right">Total Amount</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.length > 0 ? (
                  orders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell>
                        {order.orderDate ? format(new Date(order.orderDate), 'PPP') : 'N/A'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={getStatusVariant(order.orderStatus)}>
                          {order.orderStatus}
                        </Badge>
                      </TableCell>
                      <TableCell>{order.salesPersonName || 'Unassigned'}</TableCell>
                      <TableCell className="text-right">
                        ₱{Number(order.totalAmount || 0).toFixed(2)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => router.push(`/dashboard/orders/${order.id}`)}
                        >
                          View Order
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={5} className="h-24 text-center">
                      No orders found.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Store Credit Ledger Section */}
        <StoreCreditLedgerTable entries={ledgerEntries} />

        {/* Payment History Section */}
        <Card>
          <CardHeader>
            <CardTitle>Payment History</CardTitle>
            <CardDescription>
              A complete log of all payments received from this customer.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Payment Date</TableHead>
                  <TableHead>Order</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments && payments.length > 0 ? (
                  payments.map((payment) => (
                    <TableRow key={payment.id}>
                      <TableCell>
                        {payment.paymentDate
                          ? format(new Date(payment.paymentDate), 'PPP p')
                          : 'N/A'}
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/dashboard/orders/${payment.orderId}`}
                          className="font-mono text-xs text-primary hover:underline"
                        >
                          #{payment.orderId.slice(0, 7).toUpperCase()}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            payment.paymentMethod === 'Store Credit' ? 'secondary' : 'outline'
                          }
                        >
                          {payment.paymentMethod}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        ₱{Number(payment.amount || 0).toFixed(2)}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center">
                      No payments recorded.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {logPaymentOrder && (
        <LogPaymentDialog
          order={logPaymentOrder}
          open={!!logPaymentOrder}
          onOpenChange={(isOpen) => !isOpen && setLogPaymentOrder(null)}
          onSuccess={() => {
            setLogPaymentOrder(null);
            refresh();
          }}
        />
      )}

      <MergeOrdersDialog
        open={mergeDialogOpen}
        onOpenChange={setMergeDialogOpen}
        orders={mergeableOrders}
        selectableMode
        onMerged={() => refresh()}
      />

      <RefundStoreCreditDialog
        open={refundCreditOpen}
        onOpenChange={setRefundCreditOpen}
        customerId={customer.id}
        customerName={customer.fullName || 'Customer'}
        storeCredit={Number(customer.storeCredit || 0)}
        onSuccess={() => refresh()}
      />
    </>
  );
}
