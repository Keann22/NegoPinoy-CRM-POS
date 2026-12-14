'use client';

import { Activity, CreditCard, DollarSign, TrendingUp, CalendarIcon, Filter } from 'lucide-react';
import { useMemo, useEffect, useState, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useUser, useSupabase } from '@/lib/supabase/hooks';
import { DateRange } from 'react-day-picker';
import { startOfMonth, endOfMonth, format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { RecentSales } from '@/components/dashboard/recent-sales';
import { TopCustomers } from '@/components/dashboard/top-customers';
import { TopProducts } from '@/components/dashboard/top-products';
import { CollectionsDueSoon } from '@/components/dashboard/collections-due-soon';
import { ComplianceWidget } from '@/components/dashboard/compliance-widget';
import { Skeleton } from '@/components/ui/skeleton';
import { OrderChangesCard } from '@/components/dashboard/orders/order-changes-card';
import { SupplierPromptsCard } from '@/components/dashboard/supplier-stock/supplier-prompts-card';
import { MyTasksCard } from '@/components/dashboard/tasks/my-tasks-card';
import { OwnerTasksSummary } from '@/components/dashboard/tasks/owner-tasks-summary';
import { OwnerTodoCard } from '@/components/dashboard/owner-todo/owner-todo-card';
import { useMessengerAiQueue } from '@/hooks/useMessengerAiActions';
import { useUserProfile } from '@/hooks/useUserProfile';
import { isExcludedFromOperatingExpenses } from '@/lib/payments/refund-rules';
import { fetchAllPages } from '@/lib/services/report-orders-service';

const InventoryDashboard = dynamic(
  () => import('@/components/dashboard/inventory-dashboard').then((m) => m.InventoryDashboard),
  { ssr: false }
);
const DashboardAiChecksTab = dynamic(
  () => import('@/components/dashboard/messenger-ai/dashboard-ai-checks-tab').then((m) => m.DashboardAiChecksTab),
  { ssr: false }
);

function DashboardTabSync({ onTab }: { onTab: (tab: 'overview' | 'ai-checks') => void }) {
  const searchParams = useSearchParams();
  const tab = searchParams.get('tab');
  useEffect(() => {
    onTab(tab === 'ai-checks' ? 'ai-checks' : 'overview');
  }, [tab, onTab]);
  return null;
}

export default function DashboardPage() {
    const { user } = useUser();
    const { userProfile } = useUserProfile();

    const isManagement = useMemo(() => userProfile?.roles.some(r => ['Admin', 'Owner'].includes(r)), [userProfile]);
    const isSales = useMemo(() => userProfile?.roles.includes('Sales'), [userProfile]);
    const isInventoryOnly = useMemo(() => userProfile?.roles.includes('Inventory') && !userProfile?.roles.includes('Sales') && !userProfile?.roles.includes('Admin') && !userProfile?.roles.includes('Owner'), [userProfile]);
    const router = useRouter();
    const [activeTab, setActiveTab] = useState<'overview' | 'ai-checks'>('overview');
    // Keep the tab in the URL, so the pop-up's "View all" link and the sidebar always switch it.
    const selectTab = (tab: 'overview' | 'ai-checks') => {
        setActiveTab(tab);
        router.replace(tab === 'ai-checks' ? '/dashboard?tab=ai-checks' : '/dashboard', { scroll: false });
    };
    const { actions: queueActions } = useMessengerAiQueue(Boolean(user && (isManagement || isSales)));

    const supabase = useSupabase();
    const [dateRange, setDateRange] = useState<DateRange | undefined>({
        from: startOfMonth(new Date()),
        to: endOfMonth(new Date()),
    });
    const [selectedSalesperson, setSelectedSalesperson] = useState<string>('all');
    const [salespeople, setSalespeople] = useState<{id: string, name: string}[]>([]);
    const effectiveSalesperson = isManagement ? selectedSalesperson : (userProfile?.id ?? '');

    useEffect(() => {
        if (!supabase) return;
        const fetchUsers = async () => {
            const { data } = await supabase.rpc('get_all_users');
            if (data) {
                type RpcUserRow = { id: string; email?: string; raw_user_meta_data?: { first_name?: string; last_name?: string } };
                const reps = (data as RpcUserRow[]).map((u) => ({
                    id: u.id,
                    name: `${u.raw_user_meta_data?.first_name || ''} ${u.raw_user_meta_data?.last_name || ''}`.trim() || u.email || ''
                }));
                setSalespeople(reps);
            }
        };
        fetchUsers();
    }, [supabase]);

    // We no longer redirect Inventory users. They have their own dashboard now.

    const [dashboardMetrics, setDashboardMetrics] = useState({
        totalRevenue: 0,
        netProfit: 0,
        salesCount: 0,
        accountsReceivable: 0,
        arCount: 0,
    });
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        if (!supabase || !user || !userProfile) return;
        
        if (!isManagement && !isSales) {
            setIsLoading(false);
            return;
        }

        const fetchMetrics = async () => {
            setIsLoading(true);
            try {
                let query = supabase.from('orders').select('id, total_amount, balance_due, status');
                
                if (dateRange?.from) {
                    query = query.gte('order_date', dateRange.from.toISOString());
                }
                if (dateRange?.to) {
                    const toDate = new Date(dateRange.to);
                    toDate.setHours(23, 59, 59, 999);
                    query = query.lte('order_date', toDate.toISOString());
                }
                if (effectiveSalesperson && effectiveSalesperson !== 'all') {
                    query = query.eq('sales_person_id', effectiveSalesperson);
                }

                type ExpenseRow = { amount: number | string | null; category: string | null };
                const [ordersRes, expensesRows] = await Promise.all([
                    query,
                    isManagement
                        ? fetchAllPages<ExpenseRow>(() => {
                            let q = supabase.from('expenses').select('amount, category');
                            if (dateRange?.from) q = q.gte('expense_date', dateRange.from.toISOString());
                            if (dateRange?.to) {
                                const toDate = new Date(dateRange.to);
                                toDate.setHours(23, 59, 59, 999);
                                q = q.lte('expense_date', toDate.toISOString());
                            }
                            return q.order('id');
                        })
                        : Promise.resolve([] as ExpenseRow[]),
                ]);
                if (ordersRes.error) throw ordersRes.error;

                type DashboardOrderRow = { id: string; total_amount: number | string | null; balance_due: number | string | null; status: string | null };
                const validOrders = ((ordersRes.data || []) as DashboardOrderRow[]).filter((o) => o.status !== 'Cancelled' && o.status !== 'Returned');
                const totalRevenue = validOrders.reduce((sum, order) => sum + Number(order.total_amount || 0), 0);
                const salesCount = validOrders.length;
                
                const accountsReceivableData = validOrders.filter((o) => Number(o.balance_due || 0) > 0);
                const accountsReceivable = accountsReceivableData.reduce((sum, order) => sum + Number(order.balance_due || 0), 0);
                const arCount = accountsReceivableData.length;

                let netProfit = 0;
                if (isManagement) {
                    const validOrderIds = validOrders.map((o) => o.id);
                    let totalCogs = 0;
                    
                    if (validOrderIds.length > 0) {
                        const chunkSize = 500;
                        const chunks = Array.from(
                            { length: Math.ceil(validOrderIds.length / chunkSize) },
                            (_, idx) => validOrderIds.slice(idx * chunkSize, (idx + 1) * chunkSize)
                        );
                        const itemResults = await Promise.all(
                            chunks.map((chunk) =>
                                supabase.from('order_items').select('quantity, cost_price_at_sale').in('order_id', chunk)
                            )
                        );
                        type OrderItemCogsRow = { quantity: number | string | null; cost_price_at_sale: number | string | null };
                        for (const { data: itemsData } of itemResults) {
                            if (itemsData) {
                                totalCogs += (itemsData as OrderItemCogsRow[]).reduce(
                                    (sum, item) => sum + (Number(item.cost_price_at_sale || 0) * Number(item.quantity || 0)),
                                    0,
                                );
                            }
                        }
                    }

                    const operatingExpenses = expensesRows.reduce((sum, expense) => {
                        return isExcludedFromOperatingExpenses(expense.category) ? sum : sum + Number(expense.amount || 0);
                    }, 0);

                    const grossProfit = totalRevenue - totalCogs;
                    netProfit = grossProfit - operatingExpenses;
                }

                setDashboardMetrics({
                    totalRevenue,
                    netProfit,
                    salesCount,
                    accountsReceivable,
                    arCount,
                });
            } catch (err) {
                console.error("Error fetching metrics:", err);
            } finally {
                setIsLoading(false);
            }
        };

        fetchMetrics();
    }, [supabase, user, userProfile, isManagement, isSales, dateRange, effectiveSalesperson]);

  if (isInventoryOnly) {
    return (
      <div data-tour="dashboard-kpis">
        <InventoryDashboard />
      </div>
    );
  }

  return (
    <>
      <Suspense fallback={null}>
        <DashboardTabSync onTab={setActiveTab} />
      </Suspense>
      {(isManagement || isSales) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3 mb-6">
          <button
            type="button"
            onClick={() => selectTab('overview')}
            className={cn(
              'px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors',
              activeTab === 'overview' ? 'bg-primary text-primary-foreground' : 'bg-muted/60 hover:bg-muted text-muted-foreground'
            )}
          >
            Overview
          </button>
          <button
            type="button"
            onClick={() => selectTab('ai-checks')}
            className={cn(
              'inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors',
              activeTab === 'ai-checks' ? 'bg-primary text-primary-foreground' : 'bg-muted/60 hover:bg-muted text-muted-foreground'
            )}
          >
            <span>AI Checks</span>
            {queueActions.length > 0 && (
              <span className={cn(
                'rounded-full px-1.5 py-0.5 text-[10px] font-bold',
                activeTab === 'ai-checks' ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-emerald-600 text-white'
              )}>
                {queueActions.length}
              </span>
            )}
          </button>
        </div>
      )}

      {activeTab === 'ai-checks' && (isManagement || isSales) ? (
        <DashboardAiChecksTab isManagement={Boolean(isManagement)} />
      ) : (
        <>
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <h1 className="text-2xl font-bold font-headline tracking-tight">Dashboard Overview</h1>
        <div className="flex items-center gap-2">
            {isManagement && (
                <Select value={selectedSalesperson} onValueChange={setSelectedSalesperson}>
                    <SelectTrigger className="w-[200px] bg-background">
                        <Filter className="w-4 h-4 mr-2" />
                        <SelectValue placeholder="Filter by User" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">Company Overall</SelectItem>
                        {salespeople.map(rep => (
                            <SelectItem key={rep.id} value={rep.id}>{rep.id === userProfile?.id ? 'My Sales' : rep.name}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}

            <Popover>
                <PopoverTrigger asChild>
                    <Button variant={"outline"} size="sm" className={cn("w-[240px] justify-start text-left font-normal bg-background h-10", !dateRange && "text-muted-foreground")}>
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {dateRange?.from ? (dateRange.to ? <>{format(dateRange.from, "LLL dd, y")} - {format(dateRange.to, "LLL dd, y")}</> : format(dateRange.from, "LLL dd, y")) : <span>Pick a date range</span>}
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="end">
                    <Calendar initialFocus mode="range" defaultMonth={dateRange?.from} selected={dateRange} onSelect={setDateRange} numberOfMonths={2} />
                </PopoverContent>
            </Popover>
        </div>
      </div>

      {/* Owner to-do: what only the owners can do (owner, 2026-11-25). */}
      {isManagement && <div className="mb-8"><OwnerTodoCard /></div>}
      {/* Tasks from the owners; renders nothing when there are none. */}
      <div className="mb-8 empty:hidden"><MyTasksCard /></div>
      {isManagement && <div className="mb-8 empty:hidden"><OwnerTasksSummary /></div>}
      {(isManagement || userProfile?.roles.includes('Inventory')) && <div className="mb-8"><OrderChangesCard /></div>}
      {(isManagement || isSales) && <div className="mb-8"><SupplierPromptsCard /></div>}

      <div data-tour="dashboard-kpis" className="grid gap-4 md:grid-cols-2 md:gap-8 lg:grid-cols-4">

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Total Revenue
            </CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {isLoading ? <Skeleton className="h-8 w-3/4 mt-1" /> : (
                <div className="text-2xl font-bold">₱{dashboardMetrics.totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            )}
            <p className="text-xs text-muted-foreground">
              Total revenue from all non-cancelled orders.
            </p>
          </CardContent>
        </Card>
        {isManagement && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Net Profit
              </CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
               {isLoading ? <Skeleton className="h-8 w-3/4 mt-1" /> : (
                  <div className="text-2xl font-bold">
                      ₱{dashboardMetrics.netProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
              )}
              <p className="text-xs text-muted-foreground">
                Revenue minus COGS and operating expenses.
              </p>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Sales</CardTitle>
            <CreditCard className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
             {isLoading ? <Skeleton className="h-8 w-1/2 mt-1" /> : (
                <div className="text-2xl font-bold">+{dashboardMetrics.salesCount.toLocaleString()}</div>
            )}
            <p className="text-xs text-muted-foreground">
              Total number of non-cancelled orders.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Accounts Receivable
            </CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {isLoading ? <Skeleton className="h-8 w-3/4 mt-1" /> : (
                <div className="text-2xl font-bold">₱{dashboardMetrics.accountsReceivable.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            )}
            <p className="text-xs text-muted-foreground">
              {dashboardMetrics.arCount} active installments
            </p>
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-4 md:gap-8 lg:grid-cols-2 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle className="font-headline">Recent Sales</CardTitle>
          </CardHeader>
          <CardContent>
            {userProfile && <RecentSales dateRange={dateRange} salespersonId={effectiveSalesperson} />}
          </CardContent>
        </Card>
        <Card className="xl:col-span-1">
          <CardHeader>
            <CardTitle className="font-headline text-destructive">Collections Due Soon</CardTitle>
          </CardHeader>
          <CardContent>
            <CollectionsDueSoon />
          </CardContent>
        </Card>
      </div>
      {(isManagement || isSales) && (
        <div className="grid gap-4 md:gap-8 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="font-headline">Top Customers</CardTitle>
              </CardHeader>
              <CardContent>
                {userProfile && <TopCustomers dateRange={dateRange} salespersonId={effectiveSalesperson} />}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="font-headline">Top Products</CardTitle>
              </CardHeader>
              <CardContent>
                {userProfile && <TopProducts dateRange={dateRange} salespersonId={effectiveSalesperson} />}
              </CardContent>
            </Card>
        </div>
      )}
      {(isManagement || isSales) && (
        <div className="grid gap-4 md:gap-8 lg:grid-cols-2">
          <ComplianceWidget />
        </div>
      )}
        </>
      )}
    </>
  );
}
