import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  NotificationCategory,
  NotificationDateRange,
  NotificationReadFilter,
  NotificationRecord,
  NotificationRow,
  NotificationsPageQuery,
  NotificationsPageResponse,
} from '@/types/notifications.types';

const DAY_MS = 86_400_000;
const PH_OFFSET_MS = 8 * 3_600_000;
const FILTER_MAX_SCAN_ROWS = 5000;

export const VALID_READ_FILTERS: readonly NotificationReadFilter[] = ['all', 'unread', 'actionable', 'read'];
export const VALID_CATEGORIES: readonly NotificationCategory[] = ['all', 'orders', 'payments', 'returns', 'inventory', 'messages'];
export const VALID_DATE_RANGES: readonly NotificationDateRange[] = ['all', 'today', '7d', '30d'];

export function parseReadFilter(raw: string | null | undefined): NotificationReadFilter {
  return (VALID_READ_FILTERS as readonly string[]).includes(String(raw)) ? (raw as NotificationReadFilter) : 'all';
}

export function parseCategory(raw: string | null | undefined): NotificationCategory {
  return (VALID_CATEGORIES as readonly string[]).includes(String(raw)) ? (raw as NotificationCategory) : 'all';
}

export function parseDateRange(raw: string | null | undefined): NotificationDateRange {
  return (VALID_DATE_RANGES as readonly string[]).includes(String(raw)) ? (raw as NotificationDateRange) : 'all';
}

const ACTIONABLE_PATTERNS = [
  'cancel request',
  'refund',
  'needs your decision',
  'damaged pieces',
  'resend or cancel',
  'awaiting confirmation',
  'not sent to our',
  'higher than its screenshot',
  'receiver not shown',
  'used twice',
  'already used',
  'no longer in store credit',
  'unverified payment',
  'discrepancy',
  'not added yet',
  'tagged you',
  'problem',
  'in a hurry',
  'action needed',
];

/** Classifies a notification into a dashboard category and whether it needs action. */
export function classifyNotification(n: {
  title?: string | null;
  message?: string | null;
  source?: string | null;
  link?: string | null;
}): { category: Exclude<NotificationCategory, 'all'>; isActionable: boolean } {
  const title = String(n.title || '').toLowerCase();
  const message = String(n.message || '').toLowerCase();
  const link = String(n.link || '').toLowerCase();
  const source = String(n.source || '').toLowerCase();
  const combined = `${title} ${message} ${link}`;

  const isActionable = ACTIONABLE_PATTERNS.some((p) => combined.includes(p));

  if (
    combined.includes('cancel request') ||
    (/\bcancel(lation)?\b/.test(title) && combined.includes('order') && !title.includes('refund'))
  ) {
    return { category: 'orders', isActionable };
  }

  if (
    combined.includes('return #') ||
    combined.includes('returned parcel') ||
    combined.includes('supplier return') ||
    combined.includes('bus sf') ||
    link.includes('/returns') ||
    link.includes('/bus-shipping')
  ) {
    return { category: 'returns', isActionable };
  }

  if (
    combined.includes('payment') ||
    combined.includes('fully paid') ||
    combined.includes('gcash') ||
    combined.includes('store credit') ||
    combined.includes('refund') ||
    combined.includes('cash box') ||
    combined.includes('cash out') ||
    combined.includes('cash advance') ||
    combined.includes('cash turnover') ||
    combined.includes('remittance') ||
    link.includes('/dashboard/accounting') ||
    link.includes('/dashboard/cash-box')
  ) {
    return { category: 'payments', isActionable };
  }

  if (
    combined.includes('picker') ||
    combined.includes('receipt') ||
    combined.includes('unbox') ||
    combined.includes('recount') ||
    combined.includes('pdd') ||
    combined.includes('shopee') ||
    combined.includes('stock') ||
    combined.includes('shortage') ||
    link.includes('/dashboard/inventory/')
  ) {
    return { category: 'inventory', isActionable };
  }

  if (
    source === 'staff_message' ||
    combined.includes('new message') ||
    combined.includes('replied') ||
    combined.includes('tagged') ||
    combined.includes('task')
  ) {
    return { category: 'messages', isActionable };
  }

  if (
    combined.includes('cancel') ||
    combined.includes('order') ||
    combined.includes('in a hurry') ||
    combined.includes('ship') ||
    link.includes('/dashboard/orders')
  ) {
    return { category: 'orders', isActionable };
  }

  return { category: 'messages', isActionable };
}

/** Extracts an order UUID from `/dashboard/orders/<uuid>` if present. */
export function extractOrderIdFromLink(link?: string | null): string | null {
  if (!link) return null;
  const match = String(link).match(
    /\/dashboard\/orders\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  return match ? match[1] : null;
}

/** Resolves an order UUID from a notification's link or short `#XXXXXXX` tag. */
export async function resolveNotificationOrderId(
  supabase: SupabaseClient,
  notif: { link?: string | null; title?: string | null; message?: string | null },
): Promise<string | null> {
  const fromLink = extractOrderIdFromLink(notif.link);
  if (fromLink) return fromLink;
  const shortMatch = `${notif.title || ''} ${notif.message || ''}`.match(
    /(?:^|[\s(])#([0-9A-Fa-f]{7,8})(?![0-9A-Za-z])/,
  );
  if (!shortMatch) return null;
  const prefix = shortMatch[1].toLowerCase();
  const lo = prefix.padEnd(8, '0');
  const hi = prefix.padEnd(8, 'f');
  const { data } = await supabase
    .from('orders')
    .select('id')
    .gte('id', `${lo}-0000-0000-0000-000000000000`)
    .lte('id', `${hi}-ffff-ffff-ffff-ffffffffffff`)
    .limit(1)
    .maybeSingle();
  return (data?.id as string) || null;
}

/** Computes UTC ISO lower bound for Asia/Manila date range filters. */
function dateRangeCutoffIso(range: NotificationDateRange | undefined, now = Date.now()): string | null {
  if (!range || range === 'all') return null;
  if (range === 'today') {
    const phNow = new Date(now + PH_OFFSET_MS);
    const phMidnightUtcMs =
      Date.UTC(phNow.getUTCFullYear(), phNow.getUTCMonth(), phNow.getUTCDate()) - PH_OFFSET_MS;
    return new Date(phMidnightUtcMs).toISOString();
  }
  const days = range === '7d' ? 7 : 30;
  return new Date(now - days * DAY_MS).toISOString();
}

function toRecord(row: NotificationRow): NotificationRecord {
  const { category, isActionable } = classifyNotification(row);
  return { ...row, category, isActionable };
}

/** Sanitizes user search text before interpolating into PostgREST `.or()`. */
function sanitizeSearchTerm(raw: string): string {
  return raw.replace(/[,()%*\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Queries paginated notifications strictly scoped to the signed-in user's fullName.
 * Always returns exact `unreadCount` for the recipient.
 */
export async function listUserNotifications(
  supabase: SupabaseClient,
  fullName: string,
  params: NotificationsPageQuery = {},
): Promise<NotificationsPageResponse> {
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(params.pageSize) || 30));
  const readFilter = params.readFilter || 'all';
  const category = params.category || 'all';
  const dateRange = params.dateRange || 'all';
  const search = sanitizeSearchTerm(String(params.search || ''));
  const cutoffIso = dateRangeCutoffIso(dateRange);

  const { count: unreadCount, error: unreadErr } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('sales_person_name', fullName)
    .eq('is_read', false);
  if (unreadErr) throw unreadErr;

  const needsInMemoryFilter = category !== 'all' || readFilter === 'actionable';

  const buildBaseQuery = (withCount: boolean) => {
    let q = supabase
      .from('notifications')
      .select('id, created_at, sales_person_name, title, message, is_read, link, source', withCount ? { count: 'exact' } : undefined)
      .eq('sales_person_name', fullName);

    if (readFilter === 'unread' || readFilter === 'actionable') q = q.eq('is_read', false);
    else if (readFilter === 'read') q = q.eq('is_read', true);

    if (cutoffIso) q = q.gte('created_at', cutoffIso);
    if (search) q = q.or(`title.ilike.%${search}%,message.ilike.%${search}%`);

    return q.order('created_at', { ascending: false });
  };

  if (!needsInMemoryFilter) {
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data, count, error } = await buildBaseQuery(true).range(from, to);
    if (error) throw error;
    const items = ((data || []) as NotificationRow[]).map(toRecord);
    const totalCount = count ?? items.length;
    return {
      items,
      totalCount,
      unreadCount: unreadCount ?? 0,
      page,
      pageSize,
      hasMore: from + items.length < totalCount,
    };
  }

  const allRows: NotificationRow[] = [];
  let truncated = false;
  for (let offset = 0; offset < FILTER_MAX_SCAN_ROWS; offset += 1000) {
    const { data, error } = await buildBaseQuery(false).range(offset, offset + 999);
    if (error) throw error;
    const chunk = (data || []) as NotificationRow[];
    allRows.push(...chunk);
    if (chunk.length < 1000) break;
    if (offset + 1000 >= FILTER_MAX_SCAN_ROWS) truncated = true;
  }

  const filtered = allRows
    .map(toRecord)
    .filter((item) => (category === 'all' || item.category === category))
    .filter((item) => (readFilter !== 'actionable' || item.isActionable));

  const from = (page - 1) * pageSize;
  const items = filtered.slice(from, from + pageSize);
  return {
    items,
    totalCount: filtered.length,
    unreadCount: unreadCount ?? 0,
    page,
    pageSize,
    hasMore: from + items.length < filtered.length,
    ...(truncated ? { truncated: true } : {}),
  };
}

export async function updateNotificationReadState(
  supabase: SupabaseClient,
  fullName: string,
  id: string,
  isRead: boolean,
): Promise<void> {
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: isRead })
    .eq('id', id)
    .eq('sales_person_name', fullName);
  if (error) throw error;
}

export async function markAllUserNotificationsRead(
  supabase: SupabaseClient,
  fullName: string,
): Promise<void> {
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true })
    .eq('sales_person_name', fullName)
    .eq('is_read', false);
  if (error) throw error;
}

export async function deleteUserNotification(
  supabase: SupabaseClient,
  fullName: string,
  id: string,
): Promise<void> {
  const { error } = await supabase
    .from('notifications')
    .delete()
    .eq('id', id)
    .eq('sales_person_name', fullName);
  if (error) throw error;
}
