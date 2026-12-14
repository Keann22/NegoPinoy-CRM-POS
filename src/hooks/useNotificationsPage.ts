'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { reloadMyTasks, TASKS_CHANGED_EVENT } from '@/hooks/useStaffTasks';
import type {
  NotificationCategory,
  NotificationDateRange,
  NotificationReadFilter,
  NotificationRecord,
  NotificationsPageResponse,
} from '@/types/notifications.types';

export const NOTIFICATIONS_CHANGED_EVENT = 'notifications-changed';

export function useNotificationsPage() {
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [readFilter, setReadFilter] = useState<NotificationReadFilter>('all');
  const [category, setCategory] = useState<NotificationCategory>('all');
  const [dateRange, setDateRange] = useState<NotificationDateRange>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const fetchPage = useCallback(
    async (targetPage: number, append: boolean) => {
      const id = ++reqIdRef.current;
      if (append) setIsLoadingMore(true);
      else setIsLoading(true);
      try {
        const qs = new URLSearchParams({
          page: String(targetPage),
          pageSize: '30',
          readFilter,
          category,
          dateRange,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        });
        const res = await fetch(`/api/notifications?${qs.toString()}`, { cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Could not load notifications');
        if (id !== reqIdRef.current) return;
        const body = json as NotificationsPageResponse;
        setItems((prev) => (append ? [...prev, ...body.items] : body.items));
        setTotalCount(body.totalCount);
        setUnreadCount(body.unreadCount);
        setPage(body.page);
        setHasMore(body.hasMore);
        setError(null);
      } catch (e) {
        if (id !== reqIdRef.current) return;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (id === reqIdRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [readFilter, category, dateRange, debouncedSearch],
  );

  useEffect(() => {
    void fetchPage(1, false);
  }, [fetchPage]);

  useEffect(() => {
    const onChange = (e: Event) => {
      if ((e as CustomEvent<{ source?: string }>)?.detail?.source === 'page') return;
      void fetchPage(1, false);
    };
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChange);
  }, [fetchPage]);

  const dispatchPageChange = () => {
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED_EVENT, { detail: { source: 'page' } }));
  };

  const loadMore = () => {
    if (!hasMore || isLoadingMore) return;
    void fetchPage(page + 1, true);
  };

  const toggleRead = async (item: NotificationRecord, nextRead = !item.is_read) => {
    if (item.is_read === nextRead) return;
    const prevItems = items;
    const prevUnread = unreadCount;
    setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, is_read: nextRead } : n)));
    setUnreadCount((prev) => Math.max(0, prev + (nextRead ? -1 : 1)));
    try {
      const res = await fetch('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: nextRead ? 'mark_read' : 'mark_unread', id: item.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not update notification');
      dispatchPageChange();
    } catch (e) {
      setItems(prevItems);
      setUnreadCount(prevUnread);
      throw e;
    }
  };

  const markAllRead = async () => {
    const prevItems = items;
    const prevUnread = unreadCount;
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    setUnreadCount(0);
    try {
      const res = await fetch('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_all_read' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not mark notifications read');
      dispatchPageChange();
    } catch (e) {
      setItems(prevItems);
      setUnreadCount(prevUnread);
      throw e;
    }
  };

  const removeNotification = async (id: string) => {
    const target = items.find((n) => n.id === id);
    const prevItems = items;
    const prevTotal = totalCount;
    const prevUnread = unreadCount;
    setItems((prev) => prev.filter((n) => n.id !== id));
    setTotalCount((prev) => Math.max(0, prev - 1));
    if (target && !target.is_read) setUnreadCount((prev) => Math.max(0, prev - 1));
    try {
      const res = await fetch(`/api/notifications?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not delete notification');
      dispatchPageChange();
    } catch (e) {
      setItems(prevItems);
      setTotalCount(prevTotal);
      setUnreadCount(prevUnread);
      throw e;
    }
  };

  const promoteToTask = async (item: NotificationRecord): Promise<{ alreadyExists: boolean }> => {
    setPromotingId(item.id);
    try {
      const res = await fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'promote_to_task', notificationId: item.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not add to tasks');
      if (!item.is_read) {
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)));
        setUnreadCount((prev) => Math.max(0, prev - 1));
      }
      await reloadMyTasks();
      window.dispatchEvent(new Event(TASKS_CHANGED_EVENT));
      dispatchPageChange();
      return { alreadyExists: !!json.alreadyExists };
    } finally {
      setPromotingId(null);
    }
  };

  return {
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
    reload: () => fetchPage(1, false),
    loadMore,
    toggleRead,
    markAllRead,
    removeNotification,
    promoteToTask,
  };
}
