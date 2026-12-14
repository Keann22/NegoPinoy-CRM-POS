'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Bell, CheckCheck, ClipboardCheck, Loader2, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { NotificationDetailsDialog } from '@/components/dashboard/notification-details-dialog';
import { OverdueOrderDialog } from '@/components/dashboard/orders/overdue-order-dialog';
import { NotificationRowCard } from '@/components/dashboard/notifications/notification-row-card';
import { useNotificationsPage } from '@/hooks/useNotificationsPage';
import { useToast } from '@/hooks/use-toast';
import { fetchOrderForNotificationDialog } from '@/lib/services/notifications/order-dialog-loader';
import { useSupabase } from '@/lib/supabase/hooks';
import { cn } from '@/lib/utils';
import type { Order } from '@/types';
import type {
  NotificationCategory,
  NotificationDateRange,
  NotificationReadFilter,
  NotificationRecord,
} from '@/types/notifications.types';

const READ_TABS: { value: NotificationReadFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'actionable', label: 'Action needed' },
  { value: 'read', label: 'Read' },
];

export default function NotificationsPage() {
  const supabase = useSupabase();
  const { toast } = useToast();
  const {
    items,
    totalCount,
    unreadCount,
    hasMore,
    isLoading,
    isLoadingMore,
    error,
    readFilter,
    setReadFilter,
    category,
    setCategory,
    dateRange,
    setDateRange,
    searchInput,
    setSearchInput,
    promotingId,
    loadMore,
    toggleRead,
    markAllRead,
    removeNotification,
    promoteToTask,
  } = useNotificationsPage();

  const [selectedNotification, setSelectedNotification] = useState<NotificationRecord | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [selectedCustomerName, setSelectedCustomerName] = useState('');

  const showFail = (title: string, e: unknown) => {
    toast({
      variant: 'destructive',
      title,
      description: e instanceof Error ? e.message : String(e),
    });
  };

  const handleOpenDetails = (item: NotificationRecord) => {
    if (!item.is_read) void toggleRead(item, true).catch((e) => showFail('Could not mark read', e));
    setSelectedNotification(item);
  };

  const handleOpenOrder = async (orderId: string) => {
    if (!supabase) return;
    const loaded = await fetchOrderForNotificationDialog(supabase, { kind: 'id', value: orderId });
    if (!loaded) {
      toast({
        variant: 'destructive',
        title: 'Order not found',
        description: 'Could not find the order referenced by this notification.',
      });
      return;
    }
    setSelectedCustomerName(loaded.customerName);
    setSelectedOrder(loaded.order);
  };

  const handlePromote = async (item: NotificationRecord) => {
    try {
      const res = await promoteToTask(item);
      toast({
        title: res.alreadyExists ? 'Already in My Tasks' : 'Added to My Tasks',
        description: res.alreadyExists
          ? 'This notification already has an open task in Tasks.'
          : 'You can view and complete it in Tasks.',
      });
    } catch (e) {
      showFail('Could not add task', e);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Bell className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold">Notifications</h1>
          {unreadCount > 0 && (
            <Badge className="bg-red-500 text-white hover:bg-red-500">
              {unreadCount.toLocaleString('en-PH')} unread
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/dashboard/tasks">
              <ClipboardCheck className="mr-1.5 h-4 w-4" />My Tasks
            </Link>
          </Button>
          {unreadCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void markAllRead().catch((e) => showFail('Could not mark all read', e))}
            >
              <CheckCheck className="mr-1.5 h-4 w-4" />Mark all as read
            </Button>
          )}
        </div>
      </div>

      <Card>
        <CardHeader className="space-y-3 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">All notifications</CardTitle>
              <CardDescription>
                Showing your full notification history (past the bell&apos;s 20-item limit).
              </CardDescription>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {READ_TABS.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => setReadFilter(t.value)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  readFilter === t.value
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-muted',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="grid gap-2 sm:grid-cols-[1fr_170px_140px]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search order #0BC869F, customer, or keyword…"
                className="pl-8"
              />
            </div>
            <Select value={category} onValueChange={(v) => setCategory(v as NotificationCategory)}>
              <SelectTrigger>
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                <SelectItem value="orders">Orders &amp; Cancels</SelectItem>
                <SelectItem value="payments">Payments &amp; Credit</SelectItem>
                <SelectItem value="returns">Returns &amp; Shipping</SelectItem>
                <SelectItem value="inventory">Inventory</SelectItem>
                <SelectItem value="messages">Messages &amp; Tasks</SelectItem>
              </SelectContent>
            </Select>
            <Select value={dateRange} onValueChange={(v) => setDateRange(v as NotificationDateRange)}>
              <SelectTrigger>
                <SelectValue placeholder="Date" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All time</SelectItem>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          {error && <p className="text-sm text-destructive">{error}</p>}
          {isLoading ? (
            <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading notifications…
            </div>
          ) : items.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No notifications match these filters.
            </p>
          ) : (
            <div className="space-y-2.5">
              {items.map((item) => (
                <NotificationRowCard
                  key={item.id}
                  item={item}
                  promoting={promotingId === item.id}
                  onOpen={handleOpenDetails}
                  onToggleRead={(n) => void toggleRead(n).catch((e) => showFail('Could not update notification', e))}
                  onPromoteToTask={(n) => void handlePromote(n)}
                  onDelete={(id) => void removeNotification(id).catch((e) => showFail('Could not delete notification', e))}
                />
              ))}
            </div>
          )}

          {!isLoading && items.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground">
              <span>
                Showing {items.length.toLocaleString('en-PH')} of {totalCount.toLocaleString('en-PH')} notifications
              </span>
              {hasMore && (
                <Button variant="outline" size="sm" onClick={loadMore} disabled={isLoadingMore}>
                  {isLoadingMore && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Load more
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <NotificationDetailsDialog
        notification={selectedNotification}
        open={!!selectedNotification}
        onOpenChange={(open) => !open && setSelectedNotification(null)}
        onOpenOrder={(orderId) => void handleOpenOrder(orderId)}
      />

      <OverdueOrderDialog
        variant="notification"
        order={selectedOrder}
        customerName={selectedCustomerName}
        open={!!selectedOrder}
        onOpenChange={(open) => !open && setSelectedOrder(null)}
        onOrderUpdated={() => {
          if (selectedOrder) void handleOpenOrder(selectedOrder.id);
        }}
      />
    </div>
  );
}
