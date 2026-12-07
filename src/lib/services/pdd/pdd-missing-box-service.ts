import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import type { UnboxBindablePo } from '@/types';

/**
 * Open Pinduoduo POs that have no China box number yet: PDD Sync never saw the
 * order's tracking (the owner hasn't opened it in Pinduoduo with the extension on).
 * A scanned box nobody knows most likely belongs to one of these, so staff can
 * pick it, and linking saves the box number for the next scan and sync.
 */
export async function listPosMissingBoxNumber(
  supabase: SupabaseClient,
  isManagement: boolean,
  limit = 40
): Promise<UnboxBindablePo[]> {
  const [{ data: openItems, error }, { data: parcels, error: parErr }] = await Promise.all([
    supabase
      .from('purchase_order_items')
      .select(`
        po_id, expected_qty, received_qty,
        products(name, variant_name),
        suppliers(name),
        purchase_orders!inner(id, created_at, notes, status, tracking_route, tracking_no, platform_order_no)
      `)
      .eq('status', 'pending_receipt')
      .eq('purchase_orders.tracking_route', 'china_import')
      .order('created_at', { ascending: true })
      .range(0, 2999),
    supabase
      .from('inbound_parcels')
      .select('po_id')
      .not('china_tracking_no', 'is', null)
      .not('po_id', 'is', null)
      .range(0, 9999),
  ]);
  if (error) throw error;
  if (parErr) throw parErr;

  const hasBox = new Set((parcels || []).map((p: any) => p.po_id));
  const byPo = new Map<string, UnboxBindablePo & { names: string[] }>();

  for (const row of (openItems || []) as any[]) {
    const po = Array.isArray(row.purchase_orders) ? row.purchase_orders[0] : row.purchase_orders;
    if (!po || po.notes === 'STAFF_DRAFT' || ['received', 'cancelled'].includes(po.status)) continue;
    if (hasBox.has(po.id)) continue;
    const t = String(po.tracking_no || '').trim();
    if (t && classifyTrackingCode(t).kind === 'china_express') continue;
    const rem = Math.max(0, Number(row.expected_qty) - Number(row.received_qty || 0));
    if (rem <= 0) continue;

    const prod = Array.isArray(row.products) ? row.products[0] : row.products;
    const sup = Array.isArray(row.suppliers) ? row.suppliers[0] : row.suppliers;
    const label =
      prod?.variant_name && !String(prod?.name || '').includes(prod.variant_name)
        ? `${prod?.name} [${prod.variant_name}]`
        : prod?.name || 'Item';
    const cur = byPo.get(po.id) || {
      poId: po.id,
      createdAt: po.created_at,
      platform: 'Pinduoduo' as const,
      trackingNo: isManagement ? t || null : null,
      platformOrderNo: isManagement ? po.platform_order_no || null : null,
      supplierName: isManagement ? sup?.name || null : null,
      itemsSummary: '',
      openQty: 0,
      names: [] as string[],
    };
    cur.openQty += rem;
    cur.names.push(`${label} ×${rem}`);
    byPo.set(po.id, cur);
  }

  return Array.from(byPo.values())
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(0, limit)
    .map(({ names, ...p }) => ({
      ...p,
      itemsSummary: names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3} more` : ''),
    }));
}
