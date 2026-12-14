'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useSupabase } from '@/lib/supabase/hooks';
import { Bell, ChevronRight, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { useUserProfile } from '@/hooks/useUserProfile';
import { requestNotificationPermission, showSystemNotification } from '@/lib/utils/system-notification';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { OverdueOrderDialog } from '@/components/dashboard/orders/overdue-order-dialog';
import { NotificationDetailsDialog } from '@/components/dashboard/notification-details-dialog';
import { fetchOrderForNotificationDialog, type OrderDialogRef } from '@/lib/services/notifications/order-dialog-loader';
import type { Order } from '@/types';
import type { NotificationRow } from '@/types/notifications.types';

const NOTIFICATIONS_CHANGED_EVENT = 'notifications-changed';

export function NotificationBell() {
  const supabase = useSupabase();
  const { userProfile } = useUserProfile();
  const { toast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [selectedCustomerName, setSelectedCustomerName] = useState('');
  const [selectedNotification, setSelectedNotification] = useState<NotificationRow | null>(null);

  const fetchNotifications = useCallback(async () => {
    if (!supabase || !userProfile?.firstName) return;

    const fullName = `${userProfile.firstName} ${userProfile.lastName}`.trim();

    const [{ data, error }, { count: exactUnread }] = await Promise.all([
      supabase
        .from('notifications')
        .select('*')
        .eq('sales_person_name', fullName)
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('sales_person_name', fullName)
        .eq('is_read', false),
    ]);

    if (error) {
      console.error('Error fetching notifications:', error);
      return;
    }

    const rows = (data || []) as NotificationRow[];
    setNotifications(rows);
    setUnreadCount(exactUnread ?? rows.filter((n) => !n.is_read).length);
  }, [supabase, userProfile]);

  useEffect(() => {
    fetchNotifications();
    const onChanged = () => { void fetchNotifications(); };
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
  }, [fetchNotifications]);

  useEffect(() => {
    // Request Desktop Notification Permission
    requestNotificationPermission();
  }, []);

  useEffect(() => {
    if (!supabase || !userProfile?.firstName) return;

    const fullName = `${userProfile.firstName} ${userProfile.lastName}`.trim();

    // Guard against a duplicate subscription on the same topic (e.g. React Strict
    // Mode's double-invoke in dev), which throws when .on() is called on a channel
    // that's already past .subscribe().
    supabase.getChannels()
      .filter((c: RealtimeChannel) => c.topic === 'realtime:notifications-channel')
      .forEach((c: RealtimeChannel) => supabase.removeChannel(c));

    const channel = supabase
      .channel('notifications-channel')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `sales_person_name=eq.${fullName}`,
        },
        (payload: { new: NotificationRow }) => {
          const newNotif = payload.new;
          
          setNotifications(prev => [newNotif, ...prev].slice(0, 20));
          setUnreadCount(prev => prev + 1);

          // Standard In-App Toast
          toast({
            title: newNotif.title,
            description: newNotif.message,
          });

          // Desktop System Notification
          const sysNotif = showSystemNotification(newNotif.title, {
            body: newNotif.message,
            icon: '/icon.png', // Add your app icon path if you have one
          });
          if (sysNotif) {
            sysNotif.onclick = () => {
              window.focus();
              sysNotif.close();
            };
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, userProfile?.id, userProfile?.firstName, userProfile?.lastName, toast]);

  const markAsRead = async (id: string) => {
    if (!supabase || !userProfile?.firstName) return;
    const target = notifications.find((n) => n.id === id);
    if (!target || target.is_read) return;

    const fullName = `${userProfile.firstName} ${userProfile.lastName}`.trim();
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
    setUnreadCount(prev => Math.max(0, prev - 1));

    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', id)
      .eq('sales_person_name', fullName);
    if (error) {
      toast({ variant: 'destructive', title: 'Could not mark read', description: error.message });
      void fetchNotifications();
      return;
    }
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
  };

  const markAllAsRead = async () => {
    if (!supabase || !userProfile?.firstName) return;

    const fullName = `${userProfile.firstName} ${userProfile.lastName}`.trim();
    setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    setUnreadCount(0);

    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('sales_person_name', fullName)
      .eq('is_read', false);
    if (error) {
      toast({ variant: 'destructive', title: 'Could not mark all read', description: error.message });
      void fetchNotifications();
      return;
    }
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
  };

  // Opens the same order card pop-up used by the Overdue Orders section,
  // instead of navigating away, for notifications that reference an order.
  const openOrderFromNotification = async (ref: OrderDialogRef) => {
    if (!supabase) return;
    const loaded = await fetchOrderForNotificationDialog(supabase, ref);
    if (!loaded) {
      toast({
        title: 'Order not found',
        description: 'Could not find the order referenced by this notification.',
        variant: 'destructive',
      });
      return;
    }
    setSelectedCustomerName(loaded.customerName);
    setSelectedOrder(loaded.order);
  };

  const deleteNotification = async (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (!supabase || !userProfile?.firstName) return;

    const fullName = `${userProfile.firstName} ${userProfile.lastName}`.trim();
    const notif = notifications.find(n => n.id === id);
    if (notif && !notif.is_read) {
      setUnreadCount(prev => Math.max(0, prev - 1));
    }
    setNotifications(prev => prev.filter((n) => n.id !== id));

    const { error } = await supabase
      .from('notifications')
      .delete()
      .eq('id', id)
      .eq('sales_person_name', fullName);
    if (error) {
      toast({ variant: 'destructive', title: 'Could not delete notification', description: error.message });
      void fetchNotifications();
      return;
    }
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
  };

  return (
    <>
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className="relative ml-auto h-8 w-8 bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent/80 hover:text-sidebar-accent-foreground">
          <Bell className="h-4 w-4" />
          {unreadCount > 0 && (
            <Badge className="absolute -top-2 -right-2 h-5 w-5 flex items-center justify-center p-0 text-[10px] bg-red-500 hover:bg-red-600">
              {unreadCount > 99 ? '99+' : unreadCount}
            </Badge>
          )}
          <span className="sr-only">Toggle notifications</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 flex flex-col max-h-[80vh] p-0">
        <div className="flex items-center justify-between px-3 py-2">
          <DropdownMenuLabel className="p-0">Notifications</DropdownMenuLabel>
          {unreadCount > 0 && (
            <Button variant="ghost" size="sm" onClick={markAllAsRead} className="h-auto px-2 py-1 text-xs">
              Mark all read
            </Button>
          )}
        </div>
        <DropdownMenuSeparator className="my-0" />
        <div className="overflow-y-auto max-h-[60vh]">
        {notifications.length === 0 ? (
          <div className="p-4 text-center text-sm text-muted-foreground">
            No notifications yet.
          </div>
        ) : (
          notifications.map(notif => (
            <DropdownMenuItem
              key={notif.id}
              className="flex flex-col items-start gap-1 p-3 cursor-pointer relative group"
              onClick={(e) => {
                // Always open the details pop-up so the notification explains
                // itself (full message + resolved order/product/thread context)
                // instead of navigating away or dead-ending.
                e.preventDefault();
                if (!notif.is_read) void markAsRead(notif.id);
                setSelectedNotification(notif);
              }}
            >
              <div className="flex w-full justify-between items-start">
                <span className={`font-semibold text-sm ${notif.is_read ? 'text-muted-foreground' : 'text-foreground'}`}>
                  {notif.title}
                </span>
                {!notif.is_read && <span className="h-2 w-2 rounded-full bg-blue-500 mt-1 flex-shrink-0" />}
              </div>
              <span className={`text-xs ${notif.is_read ? 'text-muted-foreground/70' : 'text-muted-foreground'}`}>
                {notif.message}
              </span>
              <span className="text-[10px] text-muted-foreground/50 mt-1">
                {new Date(notif.created_at).toLocaleString()}
              </span>
              <Button
                  variant="ghost"
                  size="icon"
                  className="absolute right-2 top-2 h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity text-red-500 hover:text-red-600 hover:bg-red-50"
                  onClick={(e) => deleteNotification(e, notif.id)}
              >
                  <Trash2 className="h-3 w-3" />
              </Button>
            </DropdownMenuItem>
          ))
        )}
        </div>
        <DropdownMenuSeparator className="my-0" />
        <Link
          href="/dashboard/notifications"
          onClick={() => setMenuOpen(false)}
          className="flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium text-primary hover:bg-muted/60 transition-colors"
        >
          See all notifications
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </DropdownMenuContent>
    </DropdownMenu>

    <NotificationDetailsDialog
      notification={selectedNotification}
      open={!!selectedNotification}
      onOpenChange={(open) => !open && setSelectedNotification(null)}
      onOpenOrder={(orderId) => openOrderFromNotification({ kind: 'id', value: orderId })}
    />

    <OverdueOrderDialog
      variant="notification"
      order={selectedOrder}
      customerName={selectedCustomerName}
      open={!!selectedOrder}
      onOpenChange={(open) => !open && setSelectedOrder(null)}
      onOrderUpdated={() => {
        // Re-fetch the order so the dialog reflects freshly added notes
        if (selectedOrder) openOrderFromNotification({ kind: 'id', value: selectedOrder.id });
      }}
    />
    </>
  );
}
