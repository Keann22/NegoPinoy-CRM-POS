'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { endOfDay, format, isValid } from 'date-fns';
import { DateRange } from 'react-day-picker';
import { Upload } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useOrders } from '@/hooks/useOrders';
import { useOrderCopilotBadges } from '@/hooks/useOrderCopilotBadges';
import { useSupabase } from '@/lib/supabase/hooks';

import { AddOrderDialog } from '@/components/dashboard/order-dialog';
import type { CancelOrderTarget } from '@/components/dashboard/orders/cancel-order-dialog';

const LogPaymentDialog = dynamic(() => import('@/components/dashboard/log-payment-dialog').then((m) => m.LogPaymentDialog), { ssr: false });
const CompleteCodPaymentDialog = dynamic(() => import('@/components/dashboard/complete-cod-payment-dialog').then((m) => m.CompleteCodPaymentDialog), { ssr: false });
const EditPaymentTermsDialog = dynamic(() => import('@/components/dashboard/edit-payment-terms-dialog').then((m) => m.EditPaymentTermsDialog), { ssr: false });
const EarlySettlementDialog = dynamic(() => import('@/components/dashboard/early-settlement-dialog').then((m) => m.EarlySettlementDialog), { ssr: false });
const SetDueDateDialog = dynamic(() => import('@/components/dashboard/set-due-date-dialog').then((m) => m.SetDueDateDialog), { ssr: false });
const MarkShippedDialog = dynamic(() => import('@/components/dashboard/mark-shipped-dialog').then((m) => m.MarkShippedDialog), { ssr: false });
const WaybillSummaryDialog = dynamic(() => import('@/components/dashboard/waybill-summary-dialog').then((m) => m.WaybillSummaryDialog), { ssr: false });
const OnHoldReasonDialog = dynamic(() => import('@/components/dashboard/on-hold-reason-dialog').then((m) => m.OnHoldReasonDialog), { ssr: false });
const OpenReturnDialog = dynamic(() => import('@/components/dashboard/customer-returns/open-return-dialog').then((m) => m.OpenReturnDialog), { ssr: false });
const CancelOrderDialog = dynamic(() => import('@/components/dashboard/orders/cancel-order-dialog').then((m) => m.CancelOrderDialog), { ssr: false });
const MergeOrdersDialog = dynamic(() => import('@/components/dashboard/orders/merge-orders-dialog').then((m) => m.MergeOrdersDialog), { ssr: false });
const DispatchPaymentGateDialog = dynamic(() => import('@/components/dashboard/orders/dispatch-payment-gate-dialog').then((m) => m.DispatchPaymentGateDialog), { ssr: false });
import type { CustomerReturnSource } from '@/types/customer-returns.types';
import type { MergeCandidateOrder } from '@/types/order-merge.types';
import { extractBoxTrackingNumber, hasBoxesConfigItems } from '@/lib/services/orders/order-merge-rules';
import type { DispatchGateResult } from '@/lib/services/shipping/dispatch-payment-guard';

import { OrdersFilterBar } from '@/components/dashboard/orders/OrdersFilterBar';
import { OrdersTable } from '@/components/dashboard/orders/OrdersTable';
import { useOrderStatusActions } from '@/hooks/useOrderStatusActions';

import type { FormattedOrder, Order, OrderStatus } from '@/types';

// Re-export for files that import Order from this page during transition
export type { Order } from '@/types';

export default function OrdersPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const supabase = useSupabase();
  const { userProfile } = useUserProfile();

  // ── Domain hook ────────────────────────────────────────────────────────────
  const { orders, customerMap, isLoading, refetch } = useOrders();
  const { badgesByOrderId, pendingOrderIdSet, pendingCount, refreshBadges } = useOrderCopilotBadges();

  // ── Role gates ─────────────────────────────────────────────────────────────
  const isInventoryOnly = !!(userProfile?.roles.includes('Inventory') && !userProfile?.roles.includes('Sales') && !userProfile?.roles.includes('Admin') && !userProfile?.roles.includes('Owner'));
  const canCreateOrder = !!(userProfile?.roles.some(r => ['Sales', 'Admin', 'Owner'].includes(r)));
  const isAdminOrOwner = !!(userProfile?.roles.some(r => ['Admin', 'Owner'].includes(r)));
  const canSyncCourier = !!(userProfile?.roles?.some(r => ['Admin', 'Owner', 'Inventory'].includes(r)));

  // ── Dialog state ───────────────────────────────────────────────────────────
  const [logPaymentOrder, setLogPaymentOrder] = useState<Order | null>(null);
  const [logPaymentCopilotId, setLogPaymentCopilotId] = useState<string | null>(null);
  const [codPaymentOrder, setCodPaymentOrder] = useState<Order | null>(null);
  const [editPaymentOrder, setEditPaymentOrder] = useState<Order | null>(null);
  const [earlySettlementOrder, setEarlySettlementOrder] = useState<Order | null>(null);
  const [dueDateOrder, setDueDateOrder] = useState<Order | null>(null);
  const [markShippedOrder, setMarkShippedOrder] = useState<Order | null>(null);
  const [viewWaybillOrder, setViewWaybillOrder] = useState<Order | null>(null);
  const [onHoldOrder, setOnHoldOrder] = useState<Order | null>(null);
  const [processReturnOrder, setProcessReturnOrder] = useState<{ order: Order; source: CustomerReturnSource } | null>(null);
  const [cancelOrderTarget, setCancelOrderTarget] = useState<CancelOrderTarget | null>(null);
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false);
  const [dispatchGateTarget, setDispatchGateTarget] = useState<{ order: Order; gate: DispatchGateResult } | null>(null);

  // ── Filter/selection state ─────────────────────────────────────────────────
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [date, setDate] = useState<DateRange | undefined>(undefined);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [aiPendingOnly, setAiPendingOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState(searchParams?.get('search') || '');
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  // ── Derived: filtered + formatted orders ───────────────────────────────────
  const formattedOrders: FormattedOrder[] = useMemo(() => {
    if (!orders) return [];
    let filtered = [...orders];
    if (statusFilter !== 'all') filtered = filtered.filter(o => o.orderStatus === statusFilter);
    if (typeFilter !== 'all') filtered = filtered.filter(o => o.paymentType === typeFilter);
    if (aiPendingOnly) filtered = filtered.filter(o => pendingOrderIdSet.has(o.id));
    if (searchQuery.trim() !== '') {
      const query = searchQuery.toLowerCase().trim().replace(/\s+/g, ' ');
      filtered = filtered.filter(o =>
        (o.id || '').toLowerCase().includes(query) ||
        (customerMap.get(o.customerId) || '').toLowerCase().replace(/\s+/g, ' ').includes(query)
      );
    }
    if (date?.from) {
      const fromTime = date.from.getTime();
      const toTime = date.to ? endOfDay(date.to).getTime() : endOfDay(date.from).getTime();
      filtered = filtered.filter(o => {
        const t = new Date(o.orderDate).getTime();
        return t >= fromTime && t <= toTime;
      });
    }
    const sorted = filtered.sort((a, b) => {
      const aPending = ['Pending Payment', 'Processing'].includes(a.orderStatus) ? 0 : 1;
      const bPending = ['Pending Payment', 'Processing'].includes(b.orderStatus) ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      const timeA = new Date(a.orderDate).getTime();
      const timeB = new Date(b.orderDate).getTime();
      return aPending === 0 ? timeA - timeB : timeB - timeA;
    });
    return sorted.map(order => {
      const d = order.orderDate ? new Date(order.orderDate) : null;
      return {
        ...order,
        customerName: customerMap.get(order.customerId) || 'Unknown Customer',
        formattedDate: d && isValid(d) ? format(d, 'PPP') : 'Unknown Date',
        formattedTotal: `₱${(Number(order.totalAmount) || 0).toFixed(2)}`,
      };
    });
  }, [orders, customerMap, date, statusFilter, typeFilter, searchQuery]);

  const selectedMergeOrders: MergeCandidateOrder[] = useMemo(() => {
    if (!orders || selectedOrderIds.length === 0) return [];
    const sel = new Set(selectedOrderIds);
    return orders
      .filter((o) => sel.has(o.id))
      .map((o) => ({
        id: o.id,
        customerId: o.customerId,
        customerName: customerMap.get(o.customerId) || 'Unknown Customer',
        orderDate: o.orderDate,
        orderStatus: o.orderStatus,
        paymentType: o.paymentType,
        totalAmount: Number(o.totalAmount || 0),
        amountPaid: Number(o.amountPaid || 0),
        balanceDue: Number(o.balanceDue || 0),
        shippingFee: Number(o.shipping_fee ?? o.shippingFee ?? 0),
        trackingNumber: o.tracking_number || o.trackingNumber || extractBoxTrackingNumber(o.boxes_config),
        installmentMonths: o.installmentMonths ?? null,
        hasBoxesConfig: hasBoxesConfigItems(o.boxes_config),
        hasPackedMetadata: Boolean(o.packed_at || o.shipping_verified),
        shippingPaymentType: o.shipping_payment_type ?? null,
      }));
  }, [orders, selectedOrderIds, customerMap]);

  const totalPages = Math.ceil((formattedOrders?.length || 0) / rowsPerPage) || 1;
  const paginatedOrders = useMemo(() => {
    const startIndex = (currentPage - 1) * rowsPerPage;
    return formattedOrders.slice(startIndex, startIndex + rowsPerPage);
  }, [formattedOrders, currentPage, rowsPerPage]);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const { applyOrderStatusChange, handleStatusChange, handleBulkStatusChange } = useOrderStatusActions({
    orders,
    refetch,
    setDispatchGateTarget,
    setSelectedOrderIds,
  });

  return (
    <>
      {onHoldOrder && (
        <OnHoldReasonDialog
          open={!!onHoldOrder}
          onOpenChange={(open) => !open && setOnHoldOrder(null)}
          order={onHoldOrder}
          onSuccess={() => refetch()}
        />
      )}

      {processReturnOrder && (
        <OpenReturnDialog
          open={!!processReturnOrder}
          onOpenChange={(open) => !open && setProcessReturnOrder(null)}
          order={processReturnOrder?.order ?? null}
          defaultSource={processReturnOrder?.source}
          onOpened={() => refetch()}
        />
      )}

      {cancelOrderTarget && (
        <CancelOrderDialog
          order={cancelOrderTarget}
          open={!!cancelOrderTarget}
          onOpenChange={(open) => !open && setCancelOrderTarget(null)}
          source="orders list"
          onCancelled={() => refetch()}
        />
      )}

      {mergeDialogOpen && (
        <MergeOrdersDialog
          open={mergeDialogOpen}
          onOpenChange={setMergeDialogOpen}
          orders={selectedMergeOrders}
          onMerged={() => {
            setSelectedOrderIds([]);
            refetch();
          }}
        />
      )}

      {dispatchGateTarget && (
        <DispatchPaymentGateDialog
          open={!!dispatchGateTarget}
          onOpenChange={(open) => { if (!open) setDispatchGateTarget(null); }}
          orderShortId={dispatchGateTarget?.order.id.substring(0, 7).toUpperCase() || ''}
          customerName={dispatchGateTarget ? customerMap.get(dispatchGateTarget.order.customerId) : null}
          targetStatus="Completed"
          gate={dispatchGateTarget?.gate || null}
          isManagement={isAdminOrOwner}
          onLogPayment={() => {
            if (dispatchGateTarget) setLogPaymentOrder(dispatchGateTarget.order);
          }}
          onProceedConfirmed={async (reason) => {
            if (!dispatchGateTarget || !supabase) return;
            const actor = `${userProfile?.firstName || ''} ${userProfile?.lastName || ''}`.trim() || userProfile?.email || 'Staff';
            await supabase.from('order_logs').insert({
              order_id: dispatchGateTarget.order.id,
              status: 'Dispatch Payment Gate Confirmed',
              user_name: actor,
              snapshot_data: { reason },
            });
            await applyOrderStatusChange(dispatchGateTarget.order.id, dispatchGateTarget.order.orderStatus, 'Completed');
            toast({ title: 'Order Status Updated', description: 'Order has been set to "Completed".' });
            refetch();
          }}
        />
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
           <div>
             <CardTitle className="font-headline">Orders</CardTitle>
             <CardDescription>View and manage customer sales orders.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {canSyncCourier && (
              <Button variant="outline" onClick={() => router.push('/dashboard/orders/courier-sync')}>
                <Upload className="mr-2 h-4 w-4" /> Courier Sync
              </Button>
            )}
            {canCreateOrder && <AddOrderDialog onOrderAdded={refetch} />}
          </div>
        </CardHeader>
        <CardContent>
          <OrdersFilterBar
            searchQuery={searchQuery} onSearchChange={(q) => { setSearchQuery(q); setCurrentPage(1); }}
            statusFilter={statusFilter} onStatusChange={(s) => { setStatusFilter(s); setCurrentPage(1); }}
            typeFilter={typeFilter} onTypeChange={(t) => { setTypeFilter(t); setCurrentPage(1); }}
            date={date} onDateChange={(d) => { setDate(d); setCurrentPage(1); }}
            selectedOrderIds={selectedOrderIds} onBulkStatusChange={(s) => handleBulkStatusChange(selectedOrderIds, s)}
            canMergeOrders={canCreateOrder}
            onMergeOrders={() => setMergeDialogOpen(true)}
            aiPendingOnly={aiPendingOnly}
            aiPendingCount={pendingCount}
            onAiPendingOnlyChange={(next) => { setAiPendingOnly(next); setCurrentPage(1); }}
          />
          <OrdersTable
            orders={paginatedOrders}
            isLoading={isLoading}
            selectedOrderIds={selectedOrderIds}
            onSelectAll={(checked) => {
              if (checked) {
                const newSel = new Set([...selectedOrderIds, ...paginatedOrders.map(o => o.id)]);
                setSelectedOrderIds(Array.from(newSel));
              } else {
                const visible = new Set(paginatedOrders.map(o => o.id));
                setSelectedOrderIds(selectedOrderIds.filter(id => !visible.has(id)));
              }
            }}
            onSelectOne={(id, checked) =>
              setSelectedOrderIds(prev => checked ? [...prev, id] : prev.filter(x => x !== id))
            }
            onViewDetails={(order) => router.push(`/dashboard/orders/${order.id}`)}
            onLogPayment={setLogPaymentOrder}
            onEditPaymentTerms={setEditPaymentOrder}
            onEarlySettlement={setEarlySettlementOrder}
            onMarkShipped={setMarkShippedOrder}
            onViewWaybill={setViewWaybillOrder}
            onCodPayment={setCodPaymentOrder}
            onDueDate={setDueDateOrder}
            onStatusChange={(id, newStatus) => {
              if (newStatus === 'On-Hold') {
                const order = orders?.find(o => o.id === id);
                if (order) setOnHoldOrder(order);
              } else if (newStatus === 'Returned') {
                const order = orders?.find(o => o.id === id);
                if (order) setProcessReturnOrder({ order, source: 'rts' });
              } else if (newStatus === 'Cancelled') {
                const order = orders?.find(o => o.id === id);
                if (order) {
                  setCancelOrderTarget({
                    id: order.id,
                    customerName: customerMap.get(order.customerId) || null,
                    status: order.orderStatus,
                    amountPaid: order.amountPaid,
                    totalAmount: order.totalAmount,
                  });
                }
              } else {
                handleStatusChange(id, newStatus);
              }
            }}
            onProcessReturn={(order) => setProcessReturnOrder({ order, source: 'damage_report' })}
            isInventoryOnly={isInventoryOnly}
            canCreateOrder={canCreateOrder}
            isAdminOrOwner={isAdminOrOwner}
            userRoles={userProfile?.roles ?? []}
            copilotBadgesByOrderId={badgesByOrderId}
            onOpenCopilotBadge={(order, badge) => {
              if (badge.actionType === 'payment_proof' && badge.status === 'pending_confirm') {
                setLogPaymentCopilotId(badge.actionId);
                setLogPaymentOrder(order);
              } else {
                router.push(`/dashboard/orders/${order.id}?copilotAction=${encodeURIComponent(badge.actionId)}`);
              }
            }}
          />
          {!isLoading && (!formattedOrders || formattedOrders.length === 0) && (
            <div className="flex flex-col items-center justify-center text-center border-2 border-dashed rounded-lg p-12 mt-4">
              <p className="text-lg font-semibold">No orders found</p>
              <p className="text-muted-foreground mt-2">
                {canCreateOrder ? 'Click "New Order" to get started.' : 'No orders matched your criteria.'}
              </p>
            </div>
          )}
        </CardContent>
        {formattedOrders && formattedOrders.length > 0 && (
          <CardFooter className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-2">
            <div className="text-sm text-muted-foreground">
              Showing <strong>{(currentPage - 1) * rowsPerPage + 1}-{Math.min(currentPage * rowsPerPage, formattedOrders.length)}</strong> of <strong>{formattedOrders.length}</strong> orders
            </div>
            <div className="flex items-center gap-2">
              <Select value={rowsPerPage.toString()} onValueChange={(val) => { setRowsPerPage(Number(val)); setCurrentPage(1); }}>
                <SelectTrigger className="w-[70px] h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="10">10</SelectItem>
                  <SelectItem value="20">20</SelectItem>
                  <SelectItem value="50">50</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex items-center border rounded-md h-9 px-1">
                <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1}>Prev</Button>
                <span className="text-sm mx-2 min-w-[3rem] text-center">{currentPage} / {totalPages}</span>
                <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages}>Next</Button>
              </div>
            </div>
          </CardFooter>
        )}
      </Card>

      {logPaymentOrder && (
        <LogPaymentDialog
          order={logPaymentOrder}
          open={!!logPaymentOrder}
          copilotActionId={logPaymentCopilotId}
          onOpenChange={(isOpen) => {
            if (!isOpen) { setLogPaymentOrder(null); setLogPaymentCopilotId(null); }
          }}
          onSuccess={() => { refetch(); void refreshBadges(); }}
        />
      )}
      {codPaymentOrder && (
        <CompleteCodPaymentDialog order={codPaymentOrder} open={!!codPaymentOrder} onOpenChange={(open) => !open && setCodPaymentOrder(null)} onSuccess={() => { refetch(); setCodPaymentOrder(null); }} />
      )}
      {editPaymentOrder && (
        <EditPaymentTermsDialog order={editPaymentOrder} open={!!editPaymentOrder} onOpenChange={(open) => !open && setEditPaymentOrder(null)} onSuccess={() => { refetch(); setEditPaymentOrder(null); }} />
      )}
      {earlySettlementOrder && (
        <EarlySettlementDialog order={earlySettlementOrder} open={!!earlySettlementOrder} onOpenChange={(open) => !open && setEarlySettlementOrder(null)} onSuccess={() => { refetch(); setEarlySettlementOrder(null); }} />
      )}
      {dueDateOrder && (
        <SetDueDateDialog open={!!dueDateOrder} onOpenChange={(open) => !open && setDueDateOrder(null)} orderId={dueDateOrder.id} onSuccess={() => { refetch(); setDueDateOrder(null); }} />
      )}
      {markShippedOrder && (
        <MarkShippedDialog open={!!markShippedOrder} onOpenChange={(isOpen) => { if (!isOpen) setMarkShippedOrder(null); }} orderId={markShippedOrder.id} currentTrackingNumber={markShippedOrder.tracking_number || ''} onSuccess={() => { refetch(); setMarkShippedOrder(null); }} />
      )}
      {viewWaybillOrder && (
        <WaybillSummaryDialog open={!!viewWaybillOrder} onOpenChange={(isOpen) => { if (!isOpen) setViewWaybillOrder(null); }} order={viewWaybillOrder} />
      )}
    </>
  );
}
