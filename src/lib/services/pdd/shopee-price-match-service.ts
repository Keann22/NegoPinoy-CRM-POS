import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getSupplierUnitCostFromJson,
  queuePriceReview,
  updateProductSupplierPrice,
} from './platform-sync-helpers';
import {
  closeCancelledMissingPddOrder,
  closeMissingPddOrderCoveredByPo,
  queueMissingPddOrder,
} from './pdd-missing-order-queue';
import type { CapturedPddOrder } from '@/types';

/**
 * Shopee's total is the whole order's (every item + shipping), so it only gives
 * an item's unit price when the order has one item.
 */
function computeShopeePhp(order: CapturedPddOrder, orderItemCount: number) {
  const qty = Math.max(1, Math.round(Number(order.qty || 1)));
  let unitPhp = Number(order.unitPricePhp || 0);
  const totalPhp = Number(order.totalAmountPhp || 0);
  if (!(unitPhp > 0) && totalPhp > 0 && orderItemCount <= 1) {
    unitPhp = Math.round((totalPhp / qty) * 100) / 100;
  }
  return {
    qty,
    unitPhp: unitPhp > 0 ? Math.round(unitPhp * 100) / 100 : null,
  };
}

async function resolveLearnedProduct(
  supabase: SupabaseClient,
  goodsId: string | null,
  skuId: string
): Promise<string | null> {
  if (!goodsId) return null;
  const { data: exact } = await supabase
    .from('pdd_product_links')
    .select('product_id')
    .eq('platform', 'Shopee')
    .eq('pdd_goods_id', goodsId)
    .eq('pdd_sku_id', skuId)
    .maybeSingle();
  if (exact?.product_id) return exact.product_id;
  if (!skuId) return null;
  const { data: fallback } = await supabase
    .from('pdd_product_links')
    .select('product_id')
    .eq('platform', 'Shopee')
    .eq('pdd_goods_id', goodsId)
    .eq('pdd_sku_id', '')
    .maybeSingle();
  return fallback?.product_id || null;
}

export async function checkShopeeOrderPricing(
  supabase: SupabaseClient,
  params: {
    order: CapturedPddOrder;
    matchedPos: { id: string }[];
    shopeeSupplier: { id: string; name: string } | null;
    actorName: string;
    skipPricing: boolean;
    isCancelled: boolean;
    phNos: string[];
    /** Item rows of this Shopee order in the batch (one cart can hold several items). */
    orderItemCount: number;
  }
) {
  const { order, matchedPos, shopeeSupplier, actorName, skipPricing, isCancelled, phNos, orderItemCount } = params;
  const goodsId = String(order.goodsId || '').trim() || null;
  const skuId = String(order.skuId || '').trim();
  const { qty, unitPhp: rawUnitPhp } = computeShopeePhp(order, orderItemCount);
  const unitPhp = skipPricing ? null : rawUnitPhp;
  const nowIso = new Date().toISOString();

  let autoLearnedLinksCount = 0;
  let autoFilledPricesCount = 0;
  let priceReviewsQueued = 0;
  let unmatchedProductsQueued = 0;
  let newlyMissingOrdersCount = 0;

  if (matchedPos.length > 0) {
    // A remembered link (owner match or earlier sync) always wins over guessing.
    const learnedId = await resolveLearnedProduct(supabase, goodsId, skuId);
    for (const po of matchedPos) {
      const { data: poItems } = await supabase
        .from('purchase_order_items')
        .select('id, product_id, unit_cost, products(supplier_pricing)')
        .eq('po_id', po.id);

      const validItems = (poItems || []).filter((i: any) => i.product_id);
      const distinctProducts = Array.from(new Set(validItems.map((i: any) => i.product_id)));

      let targetItem: any = null;
      if (learnedId) {
        targetItem = validItems.find((i: any) => i.product_id === learnedId) || null;
        if (targetItem && goodsId && unitPhp) {
          await supabase
            .from('pdd_product_links')
            .update({ last_unit_price_php: unitPhp, last_fx_rate: 1, updated_at: nowIso })
            .eq('platform', 'Shopee')
            .eq('pdd_goods_id', goodsId)
            .eq('pdd_sku_id', skuId);
        }
      } else if (distinctProducts.length === 1 && orderItemCount <= 1) {
        // One Shopee item and one product on the PO: they are the same thing. With
        // several items in the cart, the PO's one product could be any of them.
        targetItem = validItems[0];
        if (goodsId) {
          await supabase.from('pdd_product_links').upsert(
            {
              platform: 'Shopee',
              pdd_goods_id: goodsId,
              pdd_sku_id: skuId,
              pdd_goods_name: order.itemTitle || null,
              pdd_spec: order.spec || null,
              pdd_thumb_url: order.thumbUrl || null,
              product_id: targetItem.product_id,
              ...(unitPhp ? { last_unit_price_php: unitPhp, last_fx_rate: 1 } : {}),
              source: 'auto_from_po',
              created_by_name: actorName,
              updated_at: nowIso,
            },
            { onConflict: 'platform,pdd_goods_id,pdd_sku_id' }
          );
          autoLearnedLinksCount += 1;
        }
      } else if (distinctProducts.length > 0) {
        if (!skipPricing && (goodsId || order.itemTitle)) {
          const queued = await queuePriceReview(supabase, {
            platform: 'Shopee',
            platform_order_no: order.platformOrderNo,
            pdd_goods_id: goodsId,
            pdd_sku_id: skuId,
            pdd_goods_name: order.itemTitle || null,
            pdd_spec: order.spec || null,
            pdd_thumb_url: order.thumbUrl || null,
            qty,
            fx_rate: 1,
            unit_price_php: unitPhp,
            po_id: po.id,
            kind: 'unmatched_product',
            order_placed_at: order.orderPlacedAt || null,
            updated_at: nowIso,
          });
          if (queued) unmatchedProductsQueued += 1;
        }
      }

      if (targetItem && unitPhp && unitPhp > 0) {
        const prodObj = Array.isArray(targetItem.products) ? targetItem.products[0] : targetItem.products;
        const poUnitCost = Number(targetItem.unit_cost || 0);
        const sheetPrice = getSupplierUnitCostFromJson(
          prodObj?.supplier_pricing,
          shopeeSupplier?.id || null,
          'Shopee'
        );
        const refPrice = poUnitCost > 0 ? poUnitCost : Number(sheetPrice || 0);

        if (poUnitCost <= 0) {
          await supabase.from('purchase_order_items').update({ unit_cost: unitPhp }).eq('id', targetItem.id);
          if (shopeeSupplier && (!sheetPrice || sheetPrice <= 0)) {
            await updateProductSupplierPrice(supabase, targetItem.product_id, shopeeSupplier.id, shopeeSupplier.name, unitPhp);
          }
          autoFilledPricesCount += 1;
        } else if (Math.abs(refPrice - unitPhp) >= 1) {
          const queued = await queuePriceReview(supabase, {
            platform: 'Shopee',
            platform_order_no: order.platformOrderNo,
            pdd_goods_id: goodsId,
            pdd_sku_id: skuId,
            pdd_goods_name: order.itemTitle || null,
            pdd_spec: order.spec || null,
            pdd_thumb_url: order.thumbUrl || null,
            qty,
            fx_rate: 1,
            unit_price_php: unitPhp,
            po_id: po.id,
            po_item_id: targetItem.id,
            product_id: targetItem.product_id,
            current_crm_price_php: refPrice,
            kind: 'price_diff',
            order_placed_at: order.orderPlacedAt || null,
            updated_at: nowIso,
          });
          if (queued) priceReviewsQueued += 1;
        }
      }
    }

    await closeMissingPddOrderCoveredByPo(
      supabase,
      { platform: 'Shopee', platformOrderNo: order.platformOrderNo, goodsId, skuId, poIds: matchedPos.map((p) => p.id) },
      nowIso
    );
    return { autoLearnedLinksCount, autoFilledPricesCount, priceReviewsQueued, unmatchedProductsQueued, newlyMissingOrdersCount };
  }

  const linkedProductId = await resolveLearnedProduct(supabase, goodsId, skuId);
  if (linkedProductId && unitPhp && unitPhp > 0) {
    const { data: prod } = await supabase
      .from('products')
      .select('supplier_pricing')
      .eq('id', linkedProductId)
      .maybeSingle();
    const sheetPrice = getSupplierUnitCostFromJson(prod?.supplier_pricing, shopeeSupplier?.id || null, 'Shopee');
    if (!sheetPrice || sheetPrice <= 0) {
      if (shopeeSupplier) {
        await updateProductSupplierPrice(supabase, linkedProductId, shopeeSupplier.id, shopeeSupplier.name, unitPhp);
        autoFilledPricesCount += 1;
      }
    } else if (Math.abs(sheetPrice - unitPhp) >= 1) {
      const queued = await queuePriceReview(supabase, {
        platform: 'Shopee',
        platform_order_no: order.platformOrderNo,
        pdd_goods_id: goodsId,
        pdd_sku_id: skuId,
        pdd_goods_name: order.itemTitle || null,
        pdd_spec: order.spec || null,
        pdd_thumb_url: order.thumbUrl || null,
        qty,
        fx_rate: 1,
        unit_price_php: unitPhp,
        product_id: linkedProductId,
        current_crm_price_php: sheetPrice,
        kind: 'price_diff',
        order_placed_at: order.orderPlacedAt || null,
        updated_at: nowIso,
      });
      if (queued) priceReviewsQueued += 1;
    }
  }

  if (isCancelled) {
    await closeCancelledMissingPddOrder(supabase, order.platformOrderNo, nowIso, 'Shopee');
  } else {
    newlyMissingOrdersCount += await queueMissingPddOrder(
      supabase,
      {
        platform: 'Shopee',
        platformOrderNo: order.platformOrderNo,
        goodsId,
        skuId,
        itemTitle: order.itemTitle || null,
        spec: order.spec || null,
        thumbUrl: order.thumbUrl || null,
        qty,
        unitCny: null,
        totalCny: null,
        fxRate: 1,
        unitPhp: rawUnitPhp,
        linkedProductId,
        chinaNos: [],
        phNos,
        statusText: order.statusText || null,
        orderPlacedAt: order.orderPlacedAt || null,
      },
      nowIso
    );
  }

  if (!linkedProductId && !skipPricing && (goodsId || order.itemTitle)) {
    const queued = await queuePriceReview(supabase, {
      platform: 'Shopee',
      platform_order_no: order.platformOrderNo,
      pdd_goods_id: goodsId,
      pdd_sku_id: skuId,
      pdd_goods_name: order.itemTitle || null,
      pdd_spec: order.spec || null,
      pdd_thumb_url: order.thumbUrl || null,
      qty,
      fx_rate: 1,
      unit_price_php: unitPhp,
      kind: 'unmatched_product',
      order_placed_at: order.orderPlacedAt || null,
      updated_at: nowIso,
    });
    if (queued) unmatchedProductsQueued += 1;
  }

  return { autoLearnedLinksCount, autoFilledPricesCount, priceReviewsQueued, unmatchedProductsQueued, newlyMissingOrdersCount };
}
