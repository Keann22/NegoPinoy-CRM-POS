import type { SupabaseClient } from '@supabase/supabase-js';
import type { OnlinePlatform } from '@/types';

export async function resolvePlatformSupplier(
  supabase: SupabaseClient,
  platform: OnlinePlatform
): Promise<{ id: string; name: string } | null> {
  const filter =
    platform === 'Shopee'
      ? 'name.ilike.%shopee%'
      : 'name.ilike.%pindou%,name.ilike.%pinduoduo%';
  const { data } = await supabase
    .from('suppliers')
    .select('id, name')
    .or(filter)
    .limit(1)
    .maybeSingle();
  return data ? { id: data.id, name: data.name } : null;
}

export function getSupplierUnitCostFromJson(
  supplierPricing: unknown,
  supplierId: string | null,
  platform: OnlinePlatform = 'Pinduoduo'
): number | null {
  if (!Array.isArray(supplierPricing)) return null;
  const fallbackRe = platform === 'Shopee' ? /shopee/i : /pindou/i;
  const entry = supplierPricing.find((sp: any) =>
    supplierId ? sp?.supplierId === supplierId : fallbackRe.test(String(sp?.supplierName || ''))
  );
  if (!entry) return null;
  const n = Number(entry.unitCost);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export async function updateProductSupplierPrice(
  supabase: SupabaseClient,
  productId: string,
  supplierId: string | null,
  supplierName: string,
  unitCostPhp: number
) {
  if (!supplierId || !(unitCostPhp > 0)) return;
  const { data: prod } = await supabase
    .from('products')
    .select('supplier_pricing')
    .eq('id', productId)
    .maybeSingle();
  const pricing: any[] = Array.isArray(prod?.supplier_pricing) ? [...prod.supplier_pricing] : [];
  const idx = pricing.findIndex((sp) => sp?.supplierId === supplierId);
  if (idx >= 0) {
    pricing[idx] = { ...pricing[idx], supplierName, unitCost: unitCostPhp };
  } else {
    pricing.push({ supplierId, supplierName, unitCost: unitCostPhp });
  }
  const { error } = await supabase
    .from('products')
    .update({ supplier_pricing: pricing })
    .eq('id', productId);
  if (error) throw error;
}

/**
 * Add or refresh a review row without reopening one the owner already closed.
 */
export async function queuePriceReview(
  supabase: SupabaseClient,
  row: Record<string, unknown> & {
    platform?: OnlinePlatform;
    platform_order_no: string;
    pdd_sku_id: string;
    kind: string;
  }
): Promise<boolean> {
  const platform: OnlinePlatform = row.platform || 'Pinduoduo';
  const { data: existing } = await supabase
    .from('pdd_sync_price_reviews')
    .select('id, status')
    .eq('platform', platform)
    .eq('platform_order_no', row.platform_order_no)
    .eq('pdd_sku_id', row.pdd_sku_id)
    .eq('kind', row.kind)
    .maybeSingle();
  if (existing && existing.status !== 'pending') return false;
  if (existing) {
    await supabase.from('pdd_sync_price_reviews').update({ ...row, platform }).eq('id', existing.id);
    return true;
  }
  const { error } = await supabase
    .from('pdd_sync_price_reviews')
    .insert({ ...row, platform, status: 'pending' });
  return !error;
}

export async function addPoNoteOnce(
  supabase: SupabaseClient,
  poId: string,
  note: string,
  actorName: string
): Promise<boolean> {
  return addPoEventOnce(supabase, poId, 'note', note, actorName);
}

export async function addPoEventOnce(
  supabase: SupabaseClient,
  poId: string,
  stage: string,
  note: string,
  actorName: string
): Promise<boolean> {
  const { data: existing } = await supabase
    .from('purchase_order_tracking_events')
    .select('id')
    .eq('po_id', poId)
    .eq('stage', stage)
    .eq('note', note)
    .limit(1);
  if (existing && existing.length > 0) return false;
  await supabase.from('purchase_order_tracking_events').insert({
    po_id: poId,
    stage,
    note,
    created_by_name: actorName,
  });
  return true;
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      await worker(items[i]);
    }
  });
  await Promise.all(runners);
}

export async function prefetchPurchaseOrdersByOrderNo(
  supabase: SupabaseClient,
  orderNos: string[]
): Promise<Map<string, any[]>> {
  const map = new Map<string, any[]>();
  const unique = Array.from(new Set(orderNos.map((n) => n.trim()).filter(Boolean)));
  if (unique.length === 0) return map;

  const { data: rows, error } = await supabase
    .from('purchase_orders')
    .select('id, notes, tracking_no, tracking_stage, platform_order_no, tracking_route')
    .in('platform_order_no', unique);
  if (error) throw error;

  for (const row of rows || []) {
    if (row.notes === 'STAFF_DRAFT') continue;
    const key = String(row.platform_order_no || '').trim().toLowerCase();
    if (!key) continue;
    const list = map.get(key) || [];
    list.push(row);
    map.set(key, list);
  }
  return map;
}

export async function prefetchInboundPackages(
  supabase: SupabaseClient,
  entries: Map<string, { courier: string; isDelivered: boolean; deliveredIso: string | null }>,
  platform: OnlinePlatform,
  warehouseId: string | null
): Promise<Map<string, string>> {
  const pkgIdByPh = new Map<string, string>();
  const phNos = Array.from(entries.keys());
  if (phNos.length === 0) return pkgIdByPh;

  const { data: existingRows, error } = await supabase
    .from('inbound_packages')
    .select('id, ph_tracking_no, status, delivered_at')
    .in('ph_tracking_no', phNos);
  if (error) throw error;

  const existingByPh = new Map<string, any>();
  for (const r of existingRows || []) {
    existingByPh.set(String(r.ph_tracking_no || '').trim(), r);
  }

  const toInsert: any[] = [];
  const toDeliverIds: string[] = [];

  for (const [phNo, info] of entries.entries()) {
    const ex = existingByPh.get(phNo);
    if (!ex) {
      toInsert.push({
        ph_tracking_no: phNo,
        courier: info.courier,
        platform,
        status: info.isDelivered ? 'delivered' : 'in_transit',
        warehouse_id: warehouseId,
        ...(platform === 'Shopee' ? { handoff_status: 'none' } : {}),
        delivered_at: info.deliveredIso,
      });
    } else {
      pkgIdByPh.set(phNo, ex.id);
      if (info.isDelivered && ['in_transit', 'delivered'].includes(ex.status)) {
        toDeliverIds.push(ex.id);
      }
    }
  }

  if (toInsert.length > 0) {
    const { data: inserted, error: insErr } = await supabase
      .from('inbound_packages')
      .upsert(toInsert, { onConflict: 'ph_tracking_no' })
      .select('id, ph_tracking_no');
    if (insErr) throw insErr;
    for (const r of inserted || []) {
      pkgIdByPh.set(String(r.ph_tracking_no || '').trim(), r.id);
    }
  }

  if (toDeliverIds.length > 0) {
    await supabase
      .from('inbound_packages')
      .update({ status: 'delivered', updated_at: new Date().toISOString() })
      .in('id', toDeliverIds)
      .eq('status', 'in_transit');
  }

  return pkgIdByPh;
}
