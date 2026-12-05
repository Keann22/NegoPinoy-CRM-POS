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
  const { data: existing } = await supabase
    .from('purchase_order_tracking_events')
    .select('id')
    .eq('po_id', poId)
    .eq('note', note)
    .limit(1);
  if (existing && existing.length > 0) return false;
  await supabase.from('purchase_order_tracking_events').insert({
    po_id: poId,
    stage: 'note',
    note,
    created_by_name: actorName,
  });
  return true;
}
