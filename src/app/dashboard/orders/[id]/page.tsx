'use client';

import { useMemo, useState, useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useSupabase } from '@/lib/supabase/hooks';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { format } from 'date-fns';
import { OrderFinancialSummary } from '@/components/dashboard/orders/order-financial-summary';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ArrowLeft, CheckCircle, Edit, FileText, Share2, Truck, Activity, CreditCard } from 'lucide-react';
import { LogPaymentDialog } from '@/components/dashboard/log-payment-dialog';
import { CopilotOrderBanner } from '@/components/dashboard/orders/copilot-order-banner';
import { CancelOrderDialog } from '@/components/dashboard/orders/cancel-order-dialog';
import { ShipHoldDialog } from '@/components/dashboard/ship-holds/ship-hold-dialog';
import { useOrderCopilotActions } from '@/hooks/orders/useOrderCopilotActions';
import { AddSpxSfDialog } from '@/components/dashboard/orders/AddSpxSfDialog';
import { canAddSpxSf } from '@/lib/services/shipping/courier-cod';
import { ShareReceiptDialog } from '@/components/dashboard/share-receipt-dialog';
import { EditOrderDialog } from '@/components/dashboard/order-dialog';
import { MarkShippedDialog } from '@/components/dashboard/mark-shipped-dialog';
import { WaybillSummaryDialog } from '@/components/dashboard/waybill-summary-dialog';
import { OrderTrailDialog } from '@/components/dashboard/order-trail-dialog';
import { ReprintOrderButton } from '@/components/dashboard/orders/reprint-order-button';
import { MergeOrderDetailButton } from '@/components/dashboard/orders/merge-order-detail-button';
import { OrderShipActionButtons } from '@/components/dashboard/orders/order-ship-action-buttons';
import { AssignTaskButton } from '@/components/dashboard/tasks/assign-task-button';
import { OrderTasksList } from '@/components/dashboard/tasks/order-tasks-list';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useOrderDetail } from '@/hooks/useOrderDetail';
import { OrderItemsCard } from '@/components/dashboard/orders/order-items-card';
import { OrderBoxesSummary } from '@/components/dashboard/orders/order-boxes-summary';
import { DispatchPaymentGateDialog } from '@/components/dashboard/orders/dispatch-payment-gate-dialog';
import { OrderActivityCard } from '@/components/dashboard/orders/order-activity-card';
import { resolveOpenOrderIssues } from '@/lib/services/order-issues-service';
import { UrgentOrderButton } from '@/components/dashboard/orders/urgent-order-button';
import { extractBoxTrackingNumber } from '@/lib/services/orders/order-merge-rules';
import { evaluateDispatchPaymentGate, type DispatchGateResult } from '@/lib/services/shipping/dispatch-payment-guard';
import type { OrderStatus } from '@/types';

type StatusVariant = 'outline' | 'secondary' | 'destructive' | 'default';

function getStatusVariant(status: OrderStatus): StatusVariant {
  switch (status) {
    case 'Shipped': case 'Completed': case 'For Pick-up':
      return 'outline';
    case 'Processing': case 'On-Hold':
      return 'secondary';
    case 'Cancelled': case 'Returned':
      return 'destructive';
    case 'Waiting for Stock':
      return 'outline';
    default:
      return 'default';
  }
}

export default function OrderDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const orderId = params.id as string;
  const supabase = useSupabase();

  const { order, customer, orderItems: rawItems, payments: rawPayments, expenses, isLoading, refetch } = useOrderDetail(orderId);
  const { shippingFee, processingFee, storeCreditIssued, refundedAmount } = expenses;
  const { userProfile } = useUserProfile();

  // Dialog state
  const [isShareReceiptOpen, setIsShareReceiptOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isMarkShippedOpen, setIsMarkShippedOpen] = useState(false);
  const [isWaybillOpen, setIsWaybillOpen] = useState(false);
  const [isTrailOpen, setIsTrailOpen] = useState(false);
  const [isLogPaymentOpen, setIsLogPaymentOpen] = useState(false);
  const [activeCopilotActionId, setActiveCopilotActionId] = useState<string | null>(null);
  const [isAddSpxSfOpen, setIsAddSpxSfOpen] = useState(false);
  const [dispatchGate, setDispatchGate] = useState<DispatchGateResult | null>(null);
  const isManagement = Boolean(userProfile?.roles?.some(r => r === 'Admin' || r === 'Owner'));

  const copilot = useOrderCopilotActions({
    orderId,
    originalItems: rawItems,
    searchParams,
    hasOrder: Boolean(order),
    onOpenPayment: (id) => {
      setActiveCopilotActionId(id);
      setIsLogPaymentOpen(true);
    },
    onOpenEditDialog: () => setIsEditOpen(true),
  });

  // Auto-open share receipt or ?edit=1 if present
  useEffect(() => {
    if (searchParams.get('share') === 'true' && order) {
      setIsShareReceiptOpen(true);
      window.history.replaceState(null, '', `/dashboard/orders/${order.id}`);
    }
    if (searchParams.get('edit') === '1' && order) {
      setIsEditOpen(true);
      window.history.replaceState(null, '', `/dashboard/orders/${order.id}`);
    }
  }, [searchParams, order]);

  // Sorted payments
  const payments = useMemo(() =>
    [...rawPayments].sort((a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime()),
    [rawPayments]
  );

  const canEdit = userProfile?.roles?.some(r => ['Admin', 'Owner', 'Sales'].includes(r)) ||
    (order?.orderStatus !== 'Completed' && order?.orderStatus !== 'Shipped');

  const isLockedOtherOwner = Boolean(!isManagement && customer?.assignedAgentId && userProfile?.id && customer.assignedAgentId !== userProfile.id);

  if (isLoading && !order) return null;

  if (!order) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Order Not Found</CardTitle>
          <CardDescription>The requested order could not be found.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Button variant="outline" onClick={() => router.back()}>
        <ArrowLeft className="mr-2 h-4 w-4" /> Back to Orders
      </Button>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="text-2xl font-headline">Order #{order.id.substring(0, 7).toUpperCase()}</CardTitle>
              <CardDescription>
                Placed on {format(new Date(order.orderDate), 'PPP')}
                {order.salesPersonName && (
                  <span className="block mt-1">Processed by: {order.salesPersonName}</span>
                )}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-4 sm:mt-0">
              <UrgentOrderButton orderId={order.id} customerName={customer?.fullName ?? null} />
              {(order.orderStatus === 'Processing' || order.orderStatus === 'Pending Payment' || order.orderStatus === 'Shipped') && (
                <Button variant="secondary" size="sm" onClick={() => setIsMarkShippedOpen(true)}>
                  <Truck className="mr-2 h-4 w-4" />
                  {order.orderStatus === 'Shipped' ? 'Update Tracking' : 'Mark Shipped'}
                </Button>
              )}
              {order.orderStatus === 'Shipped' && (
                <Button variant="default" size="sm" onClick={async () => {
                  const gate = evaluateDispatchPaymentGate({
                    id: order.id,
                    paymentType: order.paymentType,
                    totalAmount: order.totalAmount,
                    amountPaid: order.amountPaid,
                    balanceDue: order.balanceDue,
                    shippingFee: order.shipping_fee ?? order.shippingFee,
                    installmentMonths: order.installmentMonths,
                    monthlyPayment: order.monthlyPayment,
                    trackingNumber: order.tracking_number,
                    notes: order.notes,
                    shippingPaymentType: order.shipping_payment_type,
                  }, 'Completed');
                  if (!gate.allowed) {
                    setDispatchGate(gate);
                    return;
                  }
                  const { error } = await supabase.from('orders').update({ status: 'Completed', completed_at: new Date().toISOString() }).eq('id', order.id);
                  if (!error) {
                    await resolveOpenOrderIssues(supabase, order.id);
                    window.location.reload();
                  }
                }}>
                  <CheckCircle className="mr-2 h-4 w-4" /> Mark as Completed
                </Button>
              )}
              {canEdit && (
                <Button variant="outline" size="sm" onClick={() => setIsEditOpen(true)}>
                  <Edit className="mr-2 h-4 w-4" /> Edit Order
                </Button>
              )}
              {canEdit && (
                <Button variant="outline" size="sm" onClick={() => setIsLogPaymentOpen(true)}>
                  <CreditCard className="mr-2 h-4 w-4" /> Log Payment
                </Button>
              )}
              {canEdit && canAddSpxSf({ status: order.orderStatus, shipping_fee: order.shipping_fee }) && (
                <Button variant="outline" size="sm" onClick={() => setIsAddSpxSfOpen(true)}>
                  <Truck className="mr-2 h-4 w-4" /> Add SPX SF
                </Button>
              )}
              {(order.orderStatus === 'For Pick-up' || order.orderStatus === 'Shipped' || order.orderStatus === 'Completed') && order.spx_sync_data && (
                <Button variant="outline" size="sm" onClick={() => setIsWaybillOpen(true)}>
                  <FileText className="mr-2 h-4 w-4" /> View Waybill
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const el = document.getElementById('order-activity');
                  if (el) {
                    el.scrollIntoView({ behavior: 'smooth' });
                  } else {
                    setIsTrailOpen(true);
                  }
                }}
              >
                <Activity className="mr-2 h-4 w-4" /> Activity & Notes
              </Button>
              <ReprintOrderButton orderId={order.id} />
              <MergeOrderDetailButton
                orderId={order.id}
                customerId={order.customerId}
                customerName={customer?.fullName}
                orderStatus={order.orderStatus}
                trackingNumber={order.tracking_number || extractBoxTrackingNumber(order.boxes_config)}
                canMerge={!isLockedOtherOwner && Boolean(userProfile?.roles?.some((r) => ['Admin', 'Owner', 'Sales'].includes(r)))}
                onMerged={refetch}
              />
              <OrderShipActionButtons orderId={order.id} orderStatus={order.orderStatus} onChanged={refetch} />
              <AssignTaskButton order={{ id: order.id, label: `#${order.id.substring(0, 7).toUpperCase()}${customer?.fullName ? ` · ${customer.fullName}` : ''}` }} onCreated={() => window.dispatchEvent(new Event('staff-tasks-changed'))} />
              <Button variant="outline" size="sm" onClick={() => setIsShareReceiptOpen(true)}>
                <Share2 className="mr-2 h-4 w-4" /> Share Receipt
              </Button>
              <Badge variant={getStatusVariant(order.orderStatus)} className="text-base">{order.orderStatus}</Badge>
            </div>
          </div>
        </CardHeader>
        <CopilotOrderBanner
          orderId={order.id}
          onOpenLogPayment={(actionId) => {
            setActiveCopilotActionId(actionId);
            setIsLogPaymentOpen(true);
          }}
          onOpenHold={copilot.openHoldFromCard}
          onOpenCancel={copilot.openCancelFromCard}
          onOpenEdit={(c) => void copilot.openEditFromCard(c)}
        />
        <OrderTasksList orderId={order.id} />
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Customer</p>
            {customer ? (
              <Link href={`/dashboard/customers/${customer.id}`} className="font-semibold text-primary hover:underline block">
                {customer.fullName}
              </Link>
            ) : (
              <p className="font-semibold">{order.spx_sync_data ? 'Shopee Customer' : 'Walk-in / Unknown'}</p>
            )}
            <p className="text-sm text-muted-foreground">{customer?.email}</p>
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Payment Type</p>
            <p className="font-semibold">{order.paymentType}</p>
            {order.paymentType === 'Installment' && (
              <div className="text-sm text-muted-foreground mt-1">
                <p>{order.installmentMonths} months</p>
                {order.monthlyPayment != null && <p>₱{order.monthlyPayment.toFixed(2)} / month</p>}
              </div>
            )}
          </div>
          {order.tracking_number && (
            <div>
              <p className="text-sm font-medium text-muted-foreground">Tracking Number</p>
              <p className="font-semibold">{order.tracking_number}</p>
            </div>
          )}
          {order.notes && (
            <div className="md:col-span-3">
              <p className="text-sm font-medium text-muted-foreground">Notes</p>
              <p className="text-sm whitespace-pre-wrap break-words">{order.notes}</p>
            </div>
          )}
        </CardContent>
      </Card>

      <OrderBoxesSummary boxesConfig={order.boxes_config} trackingNumber={order.tracking_number} />

      <OrderItemsCard
        orderId={order.id}
        orderStatus={order.orderStatus}
        items={rawItems}
        customerName={customer?.fullName ?? null}
        onEditOrder={canEdit ? () => setIsEditOpen(true) : undefined}
        onOrderChanged={refetch}
      />

      <div className="grid gap-6 md:grid-cols-5">
        <Card className="md:col-span-3">
          <CardHeader><CardTitle>Payment History</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.length > 0 ? payments.map(p => (
                  <TableRow key={p.id}>
                    <TableCell>
                      {format(new Date(p.paymentDate), 'PPp')}
                      {p.proofUrl && (
                        <div className="mt-1">
                          <a href={p.proofUrl} target="_blank" rel="noreferrer" className="text-xs text-blue-500 hover:underline inline-flex items-center gap-1">
                            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg>
                            View Proof
                          </a>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>{p.paymentMethod}</TableCell>
                    <TableCell className="text-right font-medium">₱{(p.amount || 0).toFixed(2)}</TableCell>
                  </TableRow>
                )) : (
                  <TableRow><TableCell colSpan={3} className="h-24 text-center">No payments logged yet.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <OrderFinancialSummary
          order={order}
          payments={payments}
          shippingFee={shippingFee}
          processingFee={processingFee}
          storeCreditIssued={storeCreditIssued}
          refundedAmount={refundedAmount}
        />
      </div>

      <OrderActivityCard orderId={order.id} />

      {order && <ShareReceiptDialog open={isShareReceiptOpen} onOpenChange={setIsShareReceiptOpen} order={order} customer={customer ? { fullName: customer.fullName, address: customer.address } : null} orderItems={rawItems} payments={payments} />}
      {order && <MarkShippedDialog open={isMarkShippedOpen} onOpenChange={setIsMarkShippedOpen} orderId={order.id} currentTrackingNumber={order.tracking_number || ''} onSuccess={() => setIsMarkShippedOpen(false)} />}
      {order && (
        <EditOrderDialog
          open={isEditOpen}
          onOpenChange={(o) => { setIsEditOpen(o); if (!o) copilot.setEditPrefill(null); }}
          order={order}
          orderItems={rawItems}
          prefill={copilot.editPrefill}
          onOrderSaved={copilot.handleEditOrderSaved}
        />
      )}
      {order && <ShipHoldDialog orderId={order.id} open={copilot.isHoldOpen} onOpenChange={copilot.setIsHoldOpen} prefill={copilot.holdPrefill} onSaved={refetch} />}
      {order && (
        <CancelOrderDialog
          order={{ id: order.id, customerName: customer?.fullName ?? null, status: order.orderStatus, amountPaid: order.amountPaid, totalAmount: order.totalAmount }}
          open={copilot.isCancelOpen}
          onOpenChange={copilot.setIsCancelOpen}
          defaultReason={copilot.cancelTarget?.reason || ''}
          copilotActionId={copilot.cancelTarget?.actionId ?? null}
          source="copilot"
          onCancelled={() => refetch()}
        />
      )}
      {order && <WaybillSummaryDialog open={isWaybillOpen} onOpenChange={setIsWaybillOpen} order={order} />}
      {order && <OrderTrailDialog open={isTrailOpen} onOpenChange={setIsTrailOpen} orderId={order.id} />}
      {order && (
        <AddSpxSfDialog
          open={isAddSpxSfOpen}
          onOpenChange={setIsAddSpxSfOpen}
          orderId={order.id}
          orderShortId={order.id.substring(0, 7).toUpperCase()}
          onSuccess={refetch}
        />
      )}
      {order && (
        <LogPaymentDialog
          order={order}
          open={isLogPaymentOpen}
          onOpenChange={(o) => {
            setIsLogPaymentOpen(o);
            if (!o) setActiveCopilotActionId(null);
          }}
          copilotActionId={activeCopilotActionId}
          onSuccess={refetch}
        />
      )}
      {order && (
        <DispatchPaymentGateDialog
          open={!!dispatchGate}
          onOpenChange={(open) => { if (!open) setDispatchGate(null); }}
          orderShortId={order.id.substring(0, 7).toUpperCase()}
          customerName={customer?.fullName ?? null}
          targetStatus="Completed"
          gate={dispatchGate}
          isManagement={isManagement}
          onLogPayment={() => setIsLogPaymentOpen(true)}
          onProceedConfirmed={async (reason) => {
            const actor = `${userProfile?.firstName || ''} ${userProfile?.lastName || ''}`.trim() || userProfile?.email || 'Staff';
            await supabase.from('order_logs').insert({
              order_id: order.id,
              status: 'Dispatch Payment Gate Confirmed',
              user_name: actor,
              snapshot_data: { reason },
            });
            const { error } = await supabase.from('orders').update({ status: 'Completed', completed_at: new Date().toISOString() }).eq('id', order.id);
            if (!error) {
              await resolveOpenOrderIssues(supabase, order.id);
              window.location.reload();
            }
          }}
        />
      )}
    </div>
  );
}
