'use client';

import { Suspense, useState, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { DateRange } from 'react-day-picker';
import { startOfMonth, endOfMonth } from 'date-fns';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUserProfile } from '@/hooks/useUserProfile';
import { parseDateParam, formatDateParam } from '@/lib/services/report-orders-service';

const ReportFallback = () => <div className="p-8 text-center text-sm text-muted-foreground">Loading report...</div>;

const ProcessedOrdersReport = dynamic(() => import('@/app/dashboard/reports/processed-orders-report').then((m) => m.ProcessedOrdersReport), { ssr: false, loading: ReportFallback });
const SalesReport = dynamic(() => import('@/app/dashboard/reports/sales-report').then((m) => m.SalesReport), { ssr: false, loading: ReportFallback });
const PnlReport = dynamic(() => import('@/app/dashboard/reports/pnl-report').then((m) => m.PnlReport), { ssr: false, loading: ReportFallback });
const LayawayReport = dynamic(() => import('@/app/dashboard/reports/layaway-report').then((m) => m.LayawayReport), { ssr: false, loading: ReportFallback });
const CashFlowReport = dynamic(() => import('@/app/dashboard/reports/cashflow-report').then((m) => m.CashFlowReport), { ssr: false, loading: ReportFallback });
const AccountsReceivableReport = dynamic(() => import('@/app/dashboard/reports/ar-report').then((m) => m.AccountsReceivableReport), { ssr: false, loading: ReportFallback });
const SalesByProductReport = dynamic(() => import('@/components/dashboard/reports/sales-by-product-report').then((m) => m.SalesByProductReport), { ssr: false, loading: ReportFallback });
const ToOrderReport = dynamic(() => import('@/components/dashboard/reports/to-order-report').then((m) => m.ToOrderReport), { ssr: false, loading: ReportFallback });
const SalesSummaryReport = dynamic(() => import('@/components/dashboard/reports/sales-summary-report').then((m) => m.SalesSummaryReport), { ssr: false, loading: ReportFallback });
const CommissionReport = dynamic(() => import('@/components/dashboard/reports/commission-report').then((m) => m.CommissionReport), { ssr: false, loading: ReportFallback });
const StaleReservationsReport = dynamic(() => import('@/components/dashboard/reports/stale-reservations-report').then((m) => m.StaleReservationsReport), { ssr: false, loading: ReportFallback });
const PackedOrdersReport = dynamic(() => import('@/components/dashboard/reports/packed-orders-report').then((m) => m.PackedOrdersReport), { ssr: false, loading: ReportFallback });
const DiscrepancyReport = dynamic(() => import('@/components/dashboard/reports/discrepancy-report').then((m) => m.DiscrepancyReport), { ssr: false, loading: ReportFallback });
const ComplianceReport = dynamic(() => import('@/components/dashboard/reports/compliance-report').then((m) => m.ComplianceReport), { ssr: false, loading: ReportFallback });
const PurchasesReport = dynamic(() => import('@/components/dashboard/reports/purchases-report').then((m) => m.PurchasesReport), { ssr: false, loading: ReportFallback });
const MissingTrackingReport = dynamic(() => import('@/components/dashboard/reports/missing-tracking-report').then((m) => m.MissingTrackingReport), { ssr: false, loading: ReportFallback });
const SalesPerformanceReport = dynamic(() => import('@/components/dashboard/reports/sales-performance-report').then((m) => m.SalesPerformanceReport), { ssr: false, loading: ReportFallback });

function ReportsContent() {
  const searchParams = useSearchParams();
  const { userProfile } = useUserProfile();

  const roles = useMemo(() => userProfile?.roles || [], [userProfile]);

  // Strict role flags
  const isInventory = useMemo(() => roles.includes('Inventory') && !roles.includes('Owner') && !roles.includes('Admin'), [roles]);
  const isManagement = useMemo(() => roles.includes('Owner') || roles.includes('Admin'), [roles]);
  const isSales = useMemo(() => roles.includes('Sales'), [roles]);

  // Default tab based on role
  const defaultValue = isInventory ? 'processed-orders' : 'pnl-statement';
  const initialTab = searchParams.get('tab') || defaultValue;
  const [activeTab, setActiveTab] = useState<string>(initialTab);

  // Initialize shared date filter from URL parameters or current month
  const initialDate = useMemo<DateRange | undefined>(() => {
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    const parsedFrom = parseDateParam(fromParam);
    const parsedTo = parseDateParam(toParam);

    if (parsedFrom) {
      // Copy so setting the end-of-day time never changes `from` when `to` is missing.
      const toObj = new Date(parsedTo || parsedFrom);
      toObj.setHours(23, 59, 59, 999);
      return { from: parsedFrom, to: toObj };
    }

    // Whole current month, so the preset dropdown shows "This Month".
    return {
      from: startOfMonth(new Date()),
      to: endOfMonth(new Date()),
    };
  }, [searchParams]);

  const [date, setDateState] = useState<DateRange | undefined>(initialDate);

  // Sync date changes with URL without causing page reloads
  const handleDateChange = useCallback((newDate: DateRange | undefined) => {
    setDateState(newDate);
    if (newDate?.from) {
      const fromStr = formatDateParam(newDate.from);
      const toStr = newDate.to ? formatDateParam(newDate.to) : fromStr;
      const params = new URLSearchParams(window.location.search);
      params.set('from', fromStr);
      params.set('to', toStr);
      if (activeTab) params.set('tab', activeTab);
      window.history.replaceState(null, '', `?${params.toString()}`);
    }
  }, [activeTab]);

  // Sync tab changes with URL
  const handleTabChange = useCallback((newTab: string) => {
    setActiveTab(newTab);
    const params = new URLSearchParams(window.location.search);
    params.set('tab', newTab);
    if (date?.from) {
      params.set('from', formatDateParam(date.from));
      params.set('to', formatDateParam(date.to || date.from));
    }
    window.history.replaceState(null, '', `?${params.toString()}`);
  }, [date]);

  if (!userProfile) return <div className="p-8 text-center">Loading permissions...</div>;

  return (
    <div className="space-y-8">
      {isManagement && <SalesSummaryReport date={date} setDate={handleDateChange} />}

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <div className="flex items-center justify-between">
          <TabsList className="flex-wrap h-auto">
            {isManagement && <TabsTrigger value="pnl-statement">P&L Statement</TabsTrigger>}
            {isManagement && <TabsTrigger value="sales">Sales by Person</TabsTrigger>}
            {isManagement && <TabsTrigger value="sales-scorecard">Sales Scorecard</TabsTrigger>}
            {(isManagement || isSales) && <TabsTrigger value="commissions">Commissions</TabsTrigger>}

            {(isManagement || isSales || isInventory) && (
              <TabsTrigger value="processed-orders">Processed Orders (Printing)</TabsTrigger>
            )}

            <TabsTrigger value="sales-product">Sales by Product</TabsTrigger>
            {(isManagement || isInventory) && (
              <TabsTrigger value="to-order">Stock Reconciliation</TabsTrigger>
            )}

            {(isManagement || isSales || isInventory) && (
              <TabsTrigger value="stale-reservations">Stale Reservations</TabsTrigger>
            )}

            {(isManagement || isInventory) && (
              <TabsTrigger value="packed">Packed Orders</TabsTrigger>
            )}

            {isManagement && (
              <TabsTrigger value="discrepancies">Auto-Adjustments</TabsTrigger>
            )}

            {/* Suppliers and purchase costs: Owner/Admin only. */}
            {isManagement && (
              <TabsTrigger value="purchases">Purchases</TabsTrigger>
            )}

            {isManagement && (
              <>
                <TabsTrigger value="layaway-report">Lay-away Balances</TabsTrigger>
                <TabsTrigger value="ar-report">Accounts Receivable</TabsTrigger>
                <TabsTrigger value="cashflow-report">Cash Flow</TabsTrigger>
              </>
            )}
            {isManagement && (
              <TabsTrigger value="compliance">Agent Compliance</TabsTrigger>
            )}
            {(isManagement || isInventory) && (
              <TabsTrigger value="missing-tracking">Missing Tracking</TabsTrigger>
            )}
          </TabsList>
        </div>

        {isManagement && (
          <TabsContent value="pnl-statement">
            <PnlReport date={date} setDate={handleDateChange} />
          </TabsContent>
        )}

        {isManagement && (
          <TabsContent value="sales">
            <SalesReport date={date} setDate={handleDateChange} />
          </TabsContent>
        )}

        {isManagement && (
          <TabsContent value="sales-scorecard">
            <SalesPerformanceReport date={date} setDate={handleDateChange} />
          </TabsContent>
        )}

        {(isManagement || isSales) && (
          <TabsContent value="commissions">
            <CommissionReport />
          </TabsContent>
        )}

        {(isManagement || isSales || isInventory) && (
          <TabsContent value="processed-orders">
            <ProcessedOrdersReport />
          </TabsContent>
        )}

        <TabsContent value="sales-product">
          <SalesByProductReport date={date} setDate={handleDateChange} />
        </TabsContent>

        {(isManagement || isInventory) && (
          <TabsContent value="to-order">
            <ToOrderReport />
          </TabsContent>
        )}

        {isManagement && (
          <TabsContent value="discrepancies">
            <DiscrepancyReport />
          </TabsContent>
        )}

        {isManagement && (
          <TabsContent value="purchases">
            <PurchasesReport />
          </TabsContent>
        )}

        {(isManagement || isSales || isInventory) && (
          <TabsContent value="stale-reservations">
            <StaleReservationsReport />
          </TabsContent>
        )}

        {(isManagement || isInventory) && (
          <TabsContent value="packed">
            <PackedOrdersReport />
          </TabsContent>
        )}

        {isManagement && (
          <>
            <TabsContent value="layaway-report">
              <LayawayReport />
            </TabsContent>

            <TabsContent value="ar-report">
              <AccountsReceivableReport />
            </TabsContent>

            <TabsContent value="cashflow-report">
              <CashFlowReport date={date} setDate={handleDateChange} />
            </TabsContent>
          </>
        )}
        {isManagement && (
          <TabsContent value="compliance">
            <ComplianceReport />
          </TabsContent>
        )}
        {(isManagement || isInventory) && (
          <TabsContent value="missing-tracking">
            <MissingTrackingReport />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center">Loading reports...</div>}>
      <ReportsContent />
    </Suspense>
  );
}
