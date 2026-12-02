import type { SupabaseClient } from '@supabase/supabase-js';

export interface TrackingConflict {
  trackingNumber: string;
  orderId: string;
  shortId: string;
  customerId: string | null;
  customerName: string;
  status: string;
}

const NON_UNIQUE_PREFIXES = [
  'BUS:',
  'CARGO:',
  'WALK-IN',
  'WALKIN',
  'OFFICE',
  'LALAMOVE',
  'GRAB',
  'TOKTOK',
  'PICK-UP',
  'PICKUP',
  'C/O',
  'VICTORY',
  'FIVE STAR',
  'PARTAS',
  'FLORIDA',
  'GENESIS',
  'BALIWAG',
  'SOLID NORTH',
  'DALIN',
];

/**
 * Extracts real courier waybill tokens (e.g. SPEPH..., J&T/Flash/LBC codes)
 * while ignoring shared channel labels such as BUS:, CARGO:, WALK-IN, or LALAMOVE.
 */
export function extractCourierWaybills(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const upper = trimmed.toUpperCase();
  if (NON_UNIQUE_PREFIXES.some((prefix) => upper.startsWith(prefix))) {
    return [];
  }

  const tokens = upper
    .split(/[\s,\/]+/)
    .map((t) => t.trim())
    .filter((t) => {
      if (t.length < 8) return false;
      const digits = t.replace(/\D/g, '').length;
      return digits >= 4;
    });

  return Array.from(new Set(tokens));
}

/**
 * Checks if any courier waybill in `rawTracking` is already assigned to another
 * non-cancelled order. Used across Mark Shipped, Missing Tracking, Order Create/Edit,
 * SPX Upload, and Courier Sync.
 */
export async function findDuplicateTrackingConflicts(
  supabase: SupabaseClient,
  rawTracking: string | null | undefined,
  currentOrderId?: string
): Promise<TrackingConflict[]> {
  const waybills = extractCourierWaybills(rawTracking);
  if (waybills.length === 0) return [];

  const orFilter = waybills.map((w) => `tracking_number.ilike.%${w}%`).join(',');
  const { data, error } = await supabase
    .from('orders')
    .select('id, status, tracking_number, customer_id, customers(full_name)')
    .neq('status', 'Cancelled')
    .or(orFilter)
    .limit(50);

  if (error) throw error;
  if (!data || data.length === 0) return [];

  const conflicts: TrackingConflict[] = [];
  const seen = new Set<string>();

  for (const row of data as Array<{
    id: string;
    status: string;
    tracking_number: string | null;
    customer_id: string | null;
    customers: { full_name?: string | null } | Array<{ full_name?: string | null }> | null;
  }>) {
    if (currentOrderId && row.id === currentOrderId) continue;

    const rowTokens = new Set(extractCourierWaybills(row.tracking_number));
    const cust = Array.isArray(row.customers) ? row.customers[0] : row.customers;
    const customerName = cust?.full_name || 'Unknown Customer';

    for (const w of waybills) {
      if (!rowTokens.has(w)) continue;
      const key = `${row.id}:${w}`;
      if (seen.has(key)) continue;
      seen.add(key);
      conflicts.push({
        trackingNumber: w,
        orderId: row.id,
        shortId: row.id.substring(0, 7).toUpperCase(),
        customerId: row.customer_id ?? null,
        customerName,
        status: row.status,
      });
    }
  }

  return conflicts;
}

export function formatTrackingConflictMessage(conflicts: TrackingConflict[]): string {
  const preview = conflicts
    .slice(0, 3)
    .map((c) => `${c.trackingNumber} -> Order #${c.shortId} (${c.customerName}, ${c.status})`)
    .join('; ');
  const extra = conflicts.length > 3 ? ` (+${conflicts.length - 3} more)` : '';
  return `Duplicate tracking number detected: ${preview}${extra}.`;
}
