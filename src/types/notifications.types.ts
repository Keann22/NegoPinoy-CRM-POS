export type NotificationCategory =
  | 'all'
  | 'orders'
  | 'payments'
  | 'returns'
  | 'inventory'
  | 'messages';

export type NotificationReadFilter = 'all' | 'unread' | 'actionable' | 'read';

export type NotificationDateRange = 'all' | 'today' | '7d' | '30d';

export interface NotificationRow {
  id: string;
  created_at: string;
  sales_person_name: string;
  title: string;
  message: string;
  is_read: boolean;
  link: string | null;
  source: string | null;
}

export interface NotificationRecord extends NotificationRow {
  category: Exclude<NotificationCategory, 'all'>;
  isActionable: boolean;
}

export interface NotificationsPageQuery {
  page?: number;
  pageSize?: number;
  readFilter?: NotificationReadFilter;
  category?: NotificationCategory;
  dateRange?: NotificationDateRange;
  search?: string;
}

export interface NotificationsPageResponse {
  items: NotificationRecord[];
  totalCount: number;
  unreadCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  truncated?: boolean;
}
