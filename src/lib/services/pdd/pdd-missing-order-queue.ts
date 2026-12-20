import type { SupabaseClient } from '@supabase/supabase-js';
import { isTooOldForMissingAlert } from '@/lib/pdd-status-mapper';
import { isTooOldForMissingShopeeAlert } from '@/lib/shopee-status-mapper';
import type { OnlinePlatform } from '@/types';
import { syncSampleParcelsForReview } from './pdd-sample-service';

/**
 * Missed / unencoded PDD order rows (pdd_sync_price_reviews, kind 'missing_order').
 * Called from learnAndCheckPddPrice on every synced order. Review fixes 2026-12-05:
 * - orders placed over MISSING_ORDER_MAX_AGE_DAYS ago never raise a new alert;
 * - a cancelled order closes its pending alert, a refunded one still alerts
 *   (PDD refunds while we keep the item);
 * - a matched PO closes only the alert it actually covers.
 */

type MissingRowInput = {
  platform?: OnlinePlatform;
  platformOrderNo: string;
  goodsId: string | null;
  skuId: string;
  itemTitle: string | null;
  spec: string | null;
  thumbUrl: string | null;
  qty: number;
  unitCny: number | null;
  totalCny: number | null;
  fxRate: number;
  unitPhp: number | null;
  linkedProductId: string | null;
  chinaNos: string[];
  phNos: string[];
  statusText: string | null;
  orderPlacedAt?: string | null;
};

/** Queues (or refreshes) the alert. Returns 1 when a new alert was created. */
export async function queueMissingPddOrder(
  supabase: SupabaseClient,
  input: MissingRowInput,
  nowIso: string
): Promise<number> {
  const platform: OnlinePlatform = input.platform || 'Pinduoduo';
  const { data: existing } = await supabase
    .from('pdd_sync_price_reviews')
    .select('id, status, china_tracking_nos, ph_tracking_nos, pdd_thumb_url, pdd_goods_name, pdd_spec')
    .eq('platform', platform)
    .eq('platform_order_no', input.platformOrderNo)
    .eq('pdd_sku_id', input.skuId)
    .eq('kind', 'missing_order')
    .maybeSingle();

  // If marked as a live test sample, keep status = 'sample' while syncing new tracking #s & parcels.
  if (existing && existing.status === 'sample') {
    const mergedCn = Array.from(new Set([...(existing.china_tracking_nos || []), ...input.chinaNos].filter(Boolean)));
    const mergedPh = Array.from(new Set([...(existing.ph_tracking_nos || []), ...input.phNos].filter(Boolean)));
    await supabase
      .from('pdd_sync_price_reviews')
      .update({
        china_tracking_nos: mergedCn,
        ph_tracking_nos: mergedPh,
        status_text: input.statusText,
        pdd_thumb_url: input.thumbUrl || existing.pdd_thumb_url,
        pdd_goods_name: input.itemTitle || existing.pdd_goods_name,
        pdd_spec: input.spec || existing.pdd_spec,
        updated_at: nowIso,
      })
      .eq('id', existing.id);
    await syncSampleParcelsForReview(supabase, {
      id: existing.id,
      platform,
      platform_order_no: input.platformOrderNo,
      china_tracking_nos: mergedCn,
    });
    return 0;
  }

  // Never reopens a dismissed / encoded / linked row.
  if (existing && existing.status !== 'pending') return 0;
  // A brand-new alert only for recent orders; an open one keeps updating.
  const tooOld =
    platform === 'Shopee'
      ? isTooOldForMissingShopeeAlert(input.platformOrderNo, input.orderPlacedAt)
      : isTooOldForMissingAlert(input.platformOrderNo);
  if (!existing && tooOld) return 0;

  const row = {
    platform,
    platform_order_no: input.platformOrderNo,
    pdd_goods_id: input.goodsId,
    pdd_sku_id: input.skuId,
    pdd_goods_name: input.itemTitle,
    pdd_spec: input.spec,
    pdd_thumb_url: input.thumbUrl,
    qty: input.qty,
    unit_price_cny: input.unitCny,
    total_amount_cny: input.totalCny,
    fx_rate: input.fxRate,
    unit_price_php: input.unitPhp,
    product_id: input.linkedProductId,
    china_tracking_nos: input.chinaNos,
    ph_tracking_nos: input.phNos,
    status_text: input.statusText,
    order_placed_at: input.orderPlacedAt || null,
    kind: 'missing_order',
    updated_at: nowIso,
  };

  if (existing) {
    await supabase.from('pdd_sync_price_reviews').update(row).eq('id', existing.id);
    return 0;
  }
  const { error } = await supabase.from('pdd_sync_price_reviews').insert({ ...row, status: 'pending' });
  return error ? 0 : 1;
}

/** The order was cancelled on the platform: nothing to encode, so its open alerts close. */
export async function closeCancelledMissingPddOrder(
  supabase: SupabaseClient,
  platformOrderNo: string,
  nowIso: string,
  platform: OnlinePlatform = 'Pinduoduo'
): Promise<void> {
  await supabase
    .from('pdd_sync_price_reviews')
    .update({
      status: 'dismissed',
      resolved_by_name: `Cancelled on ${platform === 'Shopee' ? 'Shopee' : 'PDD'}`,
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('platform', platform)
    .eq('platform_order_no', platformOrderNo)
    .eq('kind', 'missing_order')
    .eq('status', 'pending');
}

/**
 * A PO now carries this order #. Close this item's alert only when the PO covers
 * it: its CRM product (from the alert or the learned link) is on the PO, or the
 * product is unknown and the order has no other open alert. An order with a 2nd
 * item whose product isn't on the PO stays open for the owner to encode, which
 * adds the item to the same PO.
 */
export async function closeMissingPddOrderCoveredByPo(
  supabase: SupabaseClient,
  input: {
    platform?: OnlinePlatform;
    platformOrderNo: string;
    goodsId: string | null;
    skuId: string;
    poIds: string[];
  },
  nowIso: string
): Promise<void> {
  const platform: OnlinePlatform = input.platform || 'Pinduoduo';
  const { data: openRows } = await supabase
    .from('pdd_sync_price_reviews')
    .select('id, pdd_sku_id, product_id')
    .eq('platform', platform)
    .eq('platform_order_no', input.platformOrderNo)
    .eq('kind', 'missing_order')
    .eq('status', 'pending');
  const rows = (openRows || []) as { id: string; pdd_sku_id: string | null; product_id: string | null }[];
  const mine = rows.find((r) => (r.pdd_sku_id || '') === input.skuId);
  if (!mine) return;

  let productId = mine.product_id;
  if (!productId && input.goodsId) {
    const { data: link } = await supabase
      .from('pdd_product_links')
      .select('product_id')
      .eq('platform', platform)
      .eq('pdd_goods_id', input.goodsId)
      .eq('pdd_sku_id', input.skuId)
      .maybeSingle();
    productId = link?.product_id || null;
  }

  let covered: boolean;
  if (productId) {
    const { data: items } = await supabase
      .from('purchase_order_items')
      .select('id')
      .in('po_id', input.poIds)
      .eq('product_id', productId)
      .limit(1);
    covered = (items || []).length > 0;
  } else {
    covered = rows.length === 1;
  }
  if (!covered) return;

  await supabase
    .from('pdd_sync_price_reviews')
    .update({
      status: 'applied',
      po_id: input.poIds[0],
      resolved_by_name: 'Auto-matched on sync',
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', mine.id);
}
