'use client';

import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useUserProfile } from '@/hooks/useUserProfile';
import { usePaymentAudit } from '@/hooks/usePaymentAudit';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CompleteCodPaymentDialog } from '@/components/dashboard/complete-cod-payment-dialog';
import { UnremittedShippedTab } from '@/components/dashboard/accounting/payment-audit-tabs';
import {
  DuplicateTrackingTab,
  UnappliedStoreCreditTab,
  ZeroPaymentAnomaliesTab,
} from '@/components/dashboard/accounting/payment-audit-anomalies';
import type { AuditUnremittedOrder, Order, OrderStatus, PaymentType } from '@/types';

function toDialogOrder(o: AuditUnremittedOrder): Order {
  return {
    id: o.id,
    customerId: o.customerId || '',
    customerName: o.customerName,
    orderDate: o.shippedAt,
    orderStatus: o.orderStatus as OrderStatus,
    paymentType: o.paymentMethod as PaymentType,
    totalAmount: o.totalAmount,
    amountPaid: o.amountPaid,
    balanceDue: o.balanceDue,
    trackingNumber: o.trackingNumber || undefined,
    tracking_number: o.trackingNumber || undefined,
  };
}

export default function PaymentAndRemittanceAuditPage() {
  const { userProfile } = useUserProfile();
  const isManagement = useMemo(
    () => Boolean(userProfile?.roles.some((r) => r === 'Admin' || r === 'Owner')),
    [userProfile],
  );

  const { data, isLoading, busyId, refetch, applyCredit, batchSettle, openRts } = usePaymentAudit(isManagement);
  const [settleTarget, setSettleTarget] = useState<Order | null>(null);

  if (userProfile && !isManagement) {
    return (
      <Card className="m-6 border-destructive/20 bg-destructive/5">
        <CardHeader>
          <CardTitle className="text-destructive">Access Denied</CardTitle>
          <CardDescription>You do not have permission to view this page.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const unremitted = data?.unremittedCod || [];
  const anomalies = data?.zeroPaymentAnomalies || [];
  const creditOrders = data?.unappliedStoreCredit || [];
  const dupGroups = data?.duplicateTracking || [];

  const handleBatchSettle = (orders: AuditUnremittedOrder[]) => {
    void batchSettle(
      orders.map((o) => ({
        orderId: o.id,
        amountCollected: o.balanceDue,
        amountRemitted: o.balanceDue,
        courierNote: `Batch ${o.channel}`,
      })),
    );
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="font-headline text-2xl">Payment &amp; Remittance Audit</CardTitle>
              <CardDescription>
                Overdue shipped orders (&ge; 10 days), unlogged paid / SF-only anomalies, unapplied store credits, and duplicate tracking conflicts.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isLoading}>
              <RefreshCw className={`mr-2 h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading && !data ? (
            <div className="space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : (
            <Tabs defaultValue="unremitted" className="w-full">
              <TabsList className="flex flex-wrap h-auto gap-1 mb-4">
                <TabsTrigger value="unremitted">Unremitted Shipped &gt;10d ({unremitted.length})</TabsTrigger>
                <TabsTrigger value="anomalies">Unlogged Paid / SF-Only ({anomalies.length})</TabsTrigger>
                <TabsTrigger value="store_credit">Unapplied Store Credit ({creditOrders.length})</TabsTrigger>
                <TabsTrigger value="duplicates">Duplicate Tracking ({dupGroups.length})</TabsTrigger>
              </TabsList>

              <TabsContent value="unremitted">
                <UnremittedShippedTab
                  orders={unremitted}
                  busyId={busyId}
                  onSettleSingle={(o) => setSettleTarget(toDialogOrder(o))}
                  onBatchSettle={handleBatchSettle}
                  onOpenRts={openRts}
                />
              </TabsContent>

              <TabsContent value="anomalies">
                <ZeroPaymentAnomaliesTab orders={anomalies} />
              </TabsContent>

              <TabsContent value="store_credit">
                <UnappliedStoreCreditTab
                  orders={creditOrders}
                  busyId={busyId}
                  onApplyCredit={applyCredit}
                />
              </TabsContent>

              <TabsContent value="duplicates">
                <DuplicateTrackingTab groups={dupGroups} />
              </TabsContent>
            </Tabs>
          )}
        </CardContent>
      </Card>

      <CompleteCodPaymentDialog
        order={settleTarget}
        open={Boolean(settleTarget)}
        onOpenChange={(open) => { if (!open) setSettleTarget(null); }}
        onSuccess={() => {
          setSettleTarget(null);
          void refetch();
        }}
      />
    </div>
  );
}
