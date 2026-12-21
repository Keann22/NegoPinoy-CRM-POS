import type { SupabaseClient } from '@supabase/supabase-js';
import { detectPddTrackingStage } from '@/lib/pdd-status-mapper';
import { detectShopeeTrackingStage } from '@/lib/shopee-status-mapper';
import {
  resolvePlatformSupplier,
  updateProductSupplierPrice,
} from './platform-sync-helpers';
import { attachPddOrderNoToPo } from './pdd-price-review-service';
import {
  claimDraftOrInsertPoItem,
  closeBlankDuplicateMissingOrders,
  notifyOwnersOfMissingPddOrders,
  pddMissingOrdersTodoRow,
  trackingNosOf,
  validateReceivableProductForPo,
  type MissingReviewRow,
} from './pdd-missing-order-helpers';
import type { OnlinePlatform } from '@/types';

export { notifyOwnersOfMissingPddOrders, pddMissingOrdersTodoRow };

export type SyncReviewOrderFn = (
  supabase: SupabaseClient,
  rev: MissingReviewRow,
  qty: number,
  actorName: string
) => Promise<void>;

async function loadPendingMissingReview(
  supabase: SupabaseClient,
  reviewId: string
): Promise<MissingReviewRow> {
  const { data: rev, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('*')
    .eq('id', reviewId)
    .single();
  if (error || !rev) throw new Error('Missed order review row not found.');
  if (rev.kind !== 'missing_order') throw new Error('That review is not a missed PDD order.');
  if (rev.status !== 'pending') throw new Error('This missed order was already handled. Refresh the page.');
  return rev as MissingReviewRow;
}

async function learnProductLink(
  supabase: SupabaseClient,
  rev: MissingReviewRow,
  productId: string,
  unitCostPhp: number,
  actorName: string,
  nowIso: string
) {
  if (!rev.pdd_goods_id) return;
  const rowPlatform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  await supabase.from('pdd_product_links').upsert(
    {
      platform: rowPlatform,
      pdd_goods_id: rev.pdd_goods_id,
      pdd_sku_id: rev.pdd_sku_id || '',
      pdd_goods_name: rev.pdd_goods_name,
      pdd_spec: rev.pdd_spec,
      pdd_thumb_url: rev.pdd_thumb_url,
      product_id: productId,
      last_unit_price_cny: rev.unit_price_cny,
      last_unit_price_php: unitCostPhp > 0 ? unitCostPhp : rev.unit_price_php,
      last_fx_rate: rev.fx_rate,
      source: 'manual_match',
      created_by_name: actorName,
      updated_at: nowIso,
    },
    { onConflict: 'platform,pdd_goods_id,pdd_sku_id' }
  );
}

/** Same order through Sync again: tracking stage + inbound_packages / parcels for Scan-to-Unbox. */
async function defaultSyncReviewOrder(
  supabase: SupabaseClient,
  rev: MissingReviewRow,
  qty: number,
  actorName: string
) {
  const { cnNos, phNos } = trackingNosOf(rev);
  const rowPlatform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  const payload = {
    platform: rowPlatform,
    platformOrderNo: rev.platform_order_no,
    chinaTrackingNos: cnNos,
    phTrackingNos: phNos,
    statusText: rev.status_text || null,
    itemTitle: rev.pdd_goods_name || null,
    goodsId: rev.pdd_goods_id || null,
    skuId: rev.pdd_sku_id || '',
    qty,
    unitPriceCny: rev.unit_price_cny ? Number(rev.unit_price_cny) : null,
    unitPricePhp: rowPlatform === 'Shopee' && rev.unit_price_php ? Number(rev.unit_price_php) : null,
    orderPlacedAt: rev.order_placed_at || null,
  };
  if (rowPlatform === 'Shopee') {
    const { syncCapturedShopeeOrders } = await import('./shopee-extension-sync-service');
    await syncCapturedShopeeOrders(supabase, [payload], actorName);
    return;
  }
  const { syncCapturedPddOrders } = await import('./pdd-extension-sync-service');
  await syncCapturedPddOrders(supabase, [payload], actorName);
}

async function markMissingReviewDone(
  supabase: SupabaseClient,
  rev: MissingReviewRow,
  input: { poId: string; poItemId: string | null; productId: string; actorName: string },
  nowIso: string
) {
  const rowPlatform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  await supabase
    .from('pdd_sync_price_reviews')
    .update({
      po_id: input.poId,
      po_item_id: input.poItemId,
      product_id: input.productId,
      status: 'applied',
      resolved_by_name: input.actorName,
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', rev.id);

  await closeBlankDuplicateMissingOrders(supabase, {
    platform: rowPlatform,
    platformOrderNo: rev.platform_order_no,
    excludeReviewId: rev.id,
    status: 'applied',
    actorName: input.actorName,
    nowIso,
    poId: input.poId,
    poItemId: input.poItemId,
    productId: input.productId,
  });

  if (rev.pdd_goods_id) {
    await supabase
      .from('pdd_sync_price_reviews')
      .update({
        product_id: input.productId,
        status: 'matched',
        resolved_by_name: input.actorName,
        resolved_at: nowIso,
        updated_at: nowIso,
      })
      .eq('platform', rowPlatform)
      .eq('pdd_goods_id', rev.pdd_goods_id)
      .eq('pdd_sku_id', rev.pdd_sku_id || '')
      .eq('kind', 'unmatched_product')
      .eq('status', 'pending');
  }
}

/**
 * The missed order is an open PO the owner already encoded without the PDD order #
 * (a suggestion on the card). Puts the order # on that PO instead of making a
 * second PO for the same goods (review fix 2026-12-05).
 */
export async function linkMissingPddOrderToPo(
  supabase: SupabaseClient,
  input: { reviewId: string; poId: string; productId: string; actorName: string },
  options?: { syncOrderFn?: SyncReviewOrderFn }
) {
  const rev = await loadPendingMissingReview(supabase, input.reviewId);
  const nowIso = new Date().toISOString();

  const { data: poItem } = await supabase
    .from('purchase_order_items')
    .select('id, expected_qty, unit_cost')
    .eq('po_id', input.poId)
    .eq('product_id', input.productId)
    .limit(1)
    .maybeSingle();
  if (!poItem) throw new Error('That PO no longer has this product. Search for the product instead.');

  await attachPddOrderNoToPo(supabase, input.poId, rev.platform_order_no, input.actorName);
  await learnProductLink(supabase, rev, input.productId, Number(poItem.unit_cost || 0), input.actorName, nowIso);
  await markMissingReviewDone(
    supabase,
    rev,
    { poId: input.poId, poItemId: poItem.id, productId: input.productId, actorName: input.actorName },
    nowIso
  );
  const syncFn = options?.syncOrderFn || defaultSyncReviewOrder;
  await syncFn(supabase, rev, Math.max(1, Math.round(Number(poItem.expected_qty || rev.qty || 1))), input.actorName);
  return { poId: input.poId };
}

export async function encodeMissingPddOrder(
  supabase: SupabaseClient,
  input: {
    reviewId: string;
    productId: string;
    qty: number;
    unitCostPhp: number;
    updateSupplierPrice?: boolean;
    actorId?: string | null;
    actorName: string;
  },
  options?: { syncOrderFn?: SyncReviewOrderFn }
) {
  const rev = await loadPendingMissingReview(supabase, input.reviewId);
  await validateReceivableProductForPo(supabase, input.productId);

  const rowPlatform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  const qty = Math.max(1, Math.round(Number(input.qty || rev.qty || 1)));
  const unitCostPhp = Math.max(0, Math.round(Number(input.unitCostPhp || 0) * 100) / 100);
  const nowIso = new Date().toISOString();

  // Atomically claim the pending review before mutating purchase_orders so concurrent clicks cannot double-encode.
  const { data: claimedReview, error: claimReviewErr } = await supabase
    .from('pdd_sync_price_reviews')
    .update({
      status: 'applied',
      resolved_by_name: input.actorName,
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', rev.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (claimReviewErr) throw claimReviewErr;
  if (!claimedReview) {
    throw new Error('This missed order was already handled. Refresh the page.');
  }

  let createdPoId: string | null = null;
  let itemPersisted = false;

  try {
    const supplier = await resolvePlatformSupplier(supabase, rowPlatform);

    // A PO with this order # already exists (e.g. its other item was encoded first):
    // add this item to it when it isn't on it yet, never a second PO.
    const { data: existingPos } = await supabase
      .from('purchase_orders')
      .select('id, notes, status')
      .eq('platform_order_no', rev.platform_order_no);
    const typedExistingPos = (existingPos || []) as { id: string; notes: string | null; status: string | null }[];
    const existingPo = typedExistingPos.find((p) => p.notes !== 'STAFF_DRAFT');

    if (existingPo) {
      const { data: onPo } = await supabase
        .from('purchase_order_items')
        .select('id')
        .eq('po_id', existingPo.id)
        .eq('product_id', input.productId)
        .limit(1)
        .maybeSingle();
      let poItemId: string | null = onPo?.id || null;
      if (!poItemId) {
        poItemId = await claimDraftOrInsertPoItem(supabase, {
          poId: existingPo.id,
          productId: input.productId,
          supplierId: supplier?.id || null,
          qty,
          unitCostPhp,
          actorName: input.actorName,
        });
      }
      itemPersisted = true;

      if (!onPo && existingPo.status === 'received') {
        await supabase
          .from('purchase_orders')
          .update({ status: 'partially_received' })
          .eq('id', existingPo.id);
      }

      await learnProductLink(supabase, rev, input.productId, unitCostPhp, input.actorName, nowIso);
      if (input.updateSupplierPrice && unitCostPhp > 0 && supplier) {
        await updateProductSupplierPrice(supabase, input.productId, supplier.id, supplier.name, unitCostPhp);
      }
      await markMissingReviewDone(
        supabase,
        rev,
        { poId: existingPo.id, poItemId, productId: input.productId, actorName: input.actorName },
        nowIso
      );

      let syncWarning: string | undefined;
      try {
        const syncFn = options?.syncOrderFn || defaultSyncReviewOrder;
        await syncFn(supabase, rev, qty, input.actorName);
      } catch (syncErr) {
        syncWarning = syncErr instanceof Error ? syncErr.message : 'Tracking sync failed';
        console.error('Post-encode syncReviewOrder failed (non-fatal):', syncErr);
      }

      return {
        alreadyExists: true,
        itemAdded: !onPo,
        poId: existingPo.id,
        ...(syncWarning ? { syncWarning } : {}),
      };
    }

    const { cnNos, phNos } = trackingNosOf(rev);
    const detected =
      rowPlatform === 'Shopee'
        ? detectShopeeTrackingStage(
            {
              platform: 'Shopee',
              platformOrderNo: rev.platform_order_no,
              chinaTrackingNos: [],
              phTrackingNos: phNos,
              statusText: rev.status_text || null,
            },
            phNos
          )
        : detectPddTrackingStage(
            {
              platformOrderNo: rev.platform_order_no,
              chinaTrackingNos: cnNos,
              phTrackingNos: phNos,
              statusText: rev.status_text || null,
            },
            phNos,
            cnNos
          );

    const { data: createdPo, error: poErr } = await supabase
      .from('purchase_orders')
      .insert({
        status: 'pending_receipt',
        tracking_route: rowPlatform === 'Shopee' ? 'local' : 'china_import',
        platform_order_no: rev.platform_order_no,
        tracking_no: phNos[0] || cnNos[0] || null,
        tracking_stage: detected.stage || 'ordered',
        tracking_stage_at: nowIso,
        created_by: input.actorId || null,
        notes: `Encoded from ${rowPlatform === 'Shopee' ? 'Shopee' : 'PDD'} Sync missed order`,
      })
      .select('id')
      .single();
    if (poErr || !createdPo) throw poErr || new Error('Failed to create PO');
    createdPoId = createdPo.id;

    const poItemId = await claimDraftOrInsertPoItem(supabase, {
      poId: createdPo.id,
      productId: input.productId,
      supplierId: supplier?.id || null,
      qty,
      unitCostPhp,
      actorName: input.actorName,
    });
    itemPersisted = true;

    await learnProductLink(supabase, rev, input.productId, unitCostPhp, input.actorName, nowIso);
    if (input.updateSupplierPrice && unitCostPhp > 0 && supplier) {
      await updateProductSupplierPrice(supabase, input.productId, supplier.id, supplier.name, unitCostPhp);
    }
    await markMissingReviewDone(
      supabase,
      rev,
      { poId: createdPo.id, poItemId, productId: input.productId, actorName: input.actorName },
      nowIso
    );

    let syncWarning: string | undefined;
    try {
      const syncFn = options?.syncOrderFn || defaultSyncReviewOrder;
      await syncFn(supabase, rev, qty, input.actorName);
    } catch (syncErr) {
      syncWarning = syncErr instanceof Error ? syncErr.message : 'Tracking sync failed';
      console.error('Post-encode syncReviewOrder failed (non-fatal):', syncErr);
    }

    return {
      alreadyExists: false,
      itemAdded: true,
      poId: createdPo.id,
      ...(syncWarning ? { syncWarning } : {}),
    };
  } catch (err) {
    if (createdPoId && !itemPersisted) {
      try {
        await supabase.from('purchase_orders').delete().eq('id', createdPoId);
      } catch (cleanupErr) {
        console.error('Failed to clean up orphaned PO after encode error:', cleanupErr);
      }
    }
    if (!itemPersisted) {
      try {
        await supabase
          .from('pdd_sync_price_reviews')
          .update({
            status: 'pending',
            resolved_by_name: null,
            resolved_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', rev.id);
      } catch (revertErr) {
        console.error('Failed to revert review status after encode error:', revertErr);
      }
    }
    throw err;
  }
}
