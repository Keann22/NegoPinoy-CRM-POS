import type { SupabaseClient } from '@supabase/supabase-js';
import type { CapturedPddOrder } from '@/types';

const DEFAULT_FX_RATE = 8.2;

export async function getPddFxRate(supabase: SupabaseClient): Promise<number> {
  const { data } = await supabase
    .from('pdd_sync_settings')
    .select('value_num')
    .eq('key', 'cny_to_php_rate')
    .maybeSingle();
  const n = Number(data?.value_num);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_FX_RATE;
}

export async function setPddFxRate(
  supabase: SupabaseClient,
  rate: number,
  actorName: string
): Promise<number> {
  const clean = Math.round(Number(rate) * 10000) / 10000;
  if (!Number.isFinite(clean) || clean <= 0 || clean > 100) {
    throw new Error('Exchange rate must be between 0.01 and 100.');
  }
  const { error } = await supabase.from('pdd_sync_settings').upsert(
    {
      key: 'cny_to_php_rate',
      value_num: clean,
      updated_by_name: actorName,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
  if (error) throw error;
  return clean;
}

export async function resolvePindoudouSupplier(
  supabase: SupabaseClient
): Promise<{ id: string; name: string } | null> {
  const { data } = await supabase
    .from('suppliers')
    .select('id, name')
    .or('name.ilike.%pindou%,name.ilike.%pinduoduo%')
    .limit(1)
    .maybeSingle();
  return data ? { id: data.id, name: data.name } : null;
}

function getSupplierUnitCostFromJson(
  supplierPricing: unknown,
  supplierId: string | null
): number | null {
  if (!Array.isArray(supplierPricing)) return null;
  const entry = supplierPricing.find((sp: any) =>
    supplierId ? sp?.supplierId === supplierId : /pindou/i.test(String(sp?.supplierName || ''))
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

function computeOrderCnyAndPhp(order: CapturedPddOrder, fxRate: number) {
  const qty = Math.max(1, Math.round(Number(order.qty || 1)));
  let unitCny = Number(order.unitPriceCny || 0);
  const totalCny = Number(order.totalAmountCny || 0);
  if (!(unitCny > 0) && totalCny > 0) {
    unitCny = Math.round((totalCny / qty) * 100) / 100;
  }
  if (!(unitCny > 0)) return { qty, unitCny: null, totalCny: totalCny > 0 ? totalCny : null, unitPhp: null };
  const unitPhp = Math.round(unitCny * fxRate * 100) / 100;
  return {
    qty,
    unitCny: Math.round(unitCny * 100) / 100,
    totalCny: totalCny > 0 ? Math.round(totalCny * 100) / 100 : null,
    unitPhp,
  };
}

/**
 * Add or refresh a review row without reopening one the owner already closed.
 * The sync runs on every PDD page view, so a plain upsert with status 'pending'
 * brought back reviews the owner had dismissed ("keep CRM price"), applied with
 * their own ₱ amount, or matched. Returns true when the row is (still) pending.
 */
async function queuePriceReview(
  supabase: SupabaseClient,
  row: Record<string, unknown> & { platform_order_no: string; pdd_sku_id: string; kind: string }
): Promise<boolean> {
  const { data: existing } = await supabase
    .from('pdd_sync_price_reviews')
    .select('id, status')
    .eq('platform_order_no', row.platform_order_no)
    .eq('pdd_sku_id', row.pdd_sku_id)
    .eq('kind', row.kind)
    .maybeSingle();
  if (existing && existing.status !== 'pending') return false;
  if (existing) {
    await supabase.from('pdd_sync_price_reviews').update(row).eq('id', existing.id);
    return true;
  }
  const { error } = await supabase.from('pdd_sync_price_reviews').insert({ ...row, status: 'pending' });
  return !error;
}

export async function learnAndCheckPddPrice(
  supabase: SupabaseClient,
  params: {
    order: CapturedPddOrder;
    matchedPos: { id: string }[];
    fxRate: number;
    pddSupplier: { id: string; name: string } | null;
    actorName: string;
    /** Cancelled or refunded on PDD: still learn the product link, but don't touch prices. */
    skipPricing?: boolean;
    chinaNos?: string[];
    phNos?: string[];
  }
): Promise<{
  autoLearnedLinksCount: number;
  autoFilledPricesCount: number;
  priceReviewsQueued: number;
  unmatchedProductsQueued: number;
  newlyMissingOrdersCount: number;
}> {
  const {
    order,
    matchedPos,
    fxRate,
    pddSupplier,
    actorName,
    skipPricing = false,
    chinaNos = [],
    phNos = [],
  } = params;
  let autoLearnedLinksCount = 0;
  let autoFilledPricesCount = 0;
  let priceReviewsQueued = 0;
  let unmatchedProductsQueued = 0;
  let newlyMissingOrdersCount = 0;

  const goodsId = String(order.goodsId || '').trim() || null;
  const skuId = String(order.skuId || '').trim();
  const priced = computeOrderCnyAndPhp(order, fxRate);
  const { qty, unitCny, totalCny } = priced;
  const unitPhp = skipPricing ? null : priced.unitPhp;
  const nowIso = new Date().toISOString();

  if (matchedPos.length > 0) {
    await supabase
      .from('pdd_sync_price_reviews')
      .update({
        status: 'applied',
        resolved_by_name: 'Auto-matched on sync',
        resolved_at: nowIso,
        updated_at: nowIso,
      })
      .eq('platform_order_no', order.platformOrderNo)
      .eq('kind', 'missing_order')
      .eq('status', 'pending');

    for (const po of matchedPos) {
      const { data: poItems } = await supabase
        .from('purchase_order_items')
        .select('id, product_id, unit_cost, products(supplier_pricing)')
        .eq('po_id', po.id);

      const validItems = (poItems || []).filter((i: any) => i.product_id);
      const distinctProducts = Array.from(new Set(validItems.map((i: any) => i.product_id)));
      if (distinctProducts.length !== 1) continue;

      const item = validItems[0] as any;
      const productId = item.product_id as string;
      const prodObj = Array.isArray(item.products) ? item.products[0] : item.products;

      if (goodsId) {
        const { data: existingLink } = await supabase
          .from('pdd_product_links')
          .select('id')
          .eq('pdd_goods_id', goodsId)
          .eq('pdd_sku_id', skuId)
          .maybeSingle();

        await supabase.from('pdd_product_links').upsert(
          {
            pdd_goods_id: goodsId,
            pdd_sku_id: skuId,
            pdd_goods_name: order.itemTitle || null,
            pdd_spec: order.spec || null,
            pdd_thumb_url: order.thumbUrl || null,
            product_id: productId,
            // Keep the last good price when this order is cancelled/refunded.
            ...(unitPhp ? { last_unit_price_cny: unitCny, last_unit_price_php: unitPhp, last_fx_rate: fxRate } : {}),
            source: 'auto_from_po',
            created_by_name: actorName,
            updated_at: nowIso,
          },
          { onConflict: 'pdd_goods_id,pdd_sku_id' }
        );
        if (!existingLink) autoLearnedLinksCount += 1;
      }

      if (unitPhp && unitPhp > 0) {
        const poUnitCost = Number(item.unit_cost || 0);
        const sheetPrice = getSupplierUnitCostFromJson(
          prodObj?.supplier_pricing,
          pddSupplier?.id || null
        );
        const refPrice = poUnitCost > 0 ? poUnitCost : Number(sheetPrice || 0);

        if (poUnitCost <= 0) {
          await supabase
            .from('purchase_order_items')
            .update({ unit_cost: unitPhp })
            .eq('id', item.id);
          if (pddSupplier && (!sheetPrice || sheetPrice <= 0)) {
            await updateProductSupplierPrice(supabase, productId, pddSupplier.id, pddSupplier.name, unitPhp);
          }
          autoFilledPricesCount += 1;
        } else if (Math.abs(refPrice - unitPhp) >= 1) {
          const queued = await queuePriceReview(supabase, {
            platform_order_no: order.platformOrderNo,
            pdd_goods_id: goodsId,
            pdd_sku_id: skuId,
            pdd_goods_name: order.itemTitle || null,
            pdd_spec: order.spec || null,
            pdd_thumb_url: order.thumbUrl || null,
            qty,
            unit_price_cny: unitCny,
            total_amount_cny: totalCny,
            fx_rate: fxRate,
            unit_price_php: unitPhp,
            po_id: po.id,
            po_item_id: item.id,
            product_id: productId,
            current_crm_price_php: refPrice,
            kind: 'price_diff',
            updated_at: nowIso,
          });
          if (queued) priceReviewsQueued += 1;
        }
      }
    }
    return {
      autoLearnedLinksCount,
      autoFilledPricesCount,
      priceReviewsQueued,
      unmatchedProductsQueued,
      newlyMissingOrdersCount,
    };
  }

  // Unmatched PO: try learned goods_id/sku_id link first
  let linkedProductId: string | null = null;
  if (goodsId) {
    const { data: exactLink } = await supabase
      .from('pdd_product_links')
      .select('product_id')
      .eq('pdd_goods_id', goodsId)
      .eq('pdd_sku_id', skuId)
      .maybeSingle();
    if (exactLink?.product_id) {
      linkedProductId = exactLink.product_id;
    } else if (skuId) {
      const { data: fallbackLink } = await supabase
        .from('pdd_product_links')
        .select('product_id')
        .eq('pdd_goods_id', goodsId)
        .eq('pdd_sku_id', '')
        .maybeSingle();
      if (fallbackLink?.product_id) linkedProductId = fallbackLink.product_id;
    }
  }

  if (linkedProductId) {
    if (unitPhp && unitPhp > 0) {
      const { data: prod } = await supabase
        .from('products')
        .select('supplier_pricing')
        .eq('id', linkedProductId)
        .maybeSingle();
      const sheetPrice = getSupplierUnitCostFromJson(
        prod?.supplier_pricing,
        pddSupplier?.id || null
      );
      if (!sheetPrice || sheetPrice <= 0) {
        if (pddSupplier) {
          await updateProductSupplierPrice(supabase, linkedProductId, pddSupplier.id, pddSupplier.name, unitPhp);
          autoFilledPricesCount += 1;
        }
      } else if (Math.abs(sheetPrice - unitPhp) >= 1) {
        const queued = await queuePriceReview(supabase, {
          platform_order_no: order.platformOrderNo,
          pdd_goods_id: goodsId,
          pdd_sku_id: skuId,
          pdd_goods_name: order.itemTitle || null,
          pdd_spec: order.spec || null,
          pdd_thumb_url: order.thumbUrl || null,
          qty,
          unit_price_cny: unitCny,
          total_amount_cny: totalCny,
          fx_rate: fxRate,
          unit_price_php: unitPhp,
          product_id: linkedProductId,
          current_crm_price_php: sheetPrice,
          kind: 'price_diff',
          updated_at: nowIso,
        });
        if (queued) priceReviewsQueued += 1;
      }
    }
  }

  // Queue missed / unencoded PDD order alert (never reopens dismissed/encoded rows)
  if (!skipPricing) {
    const { data: existingMissing } = await supabase
      .from('pdd_sync_price_reviews')
      .select('id, status')
      .eq('platform_order_no', order.platformOrderNo)
      .eq('pdd_sku_id', skuId)
      .eq('kind', 'missing_order')
      .maybeSingle();

    const missingRow = {
      platform_order_no: order.platformOrderNo,
      pdd_goods_id: goodsId,
      pdd_sku_id: skuId,
      pdd_goods_name: order.itemTitle || null,
      pdd_spec: order.spec || null,
      pdd_thumb_url: order.thumbUrl || null,
      qty,
      unit_price_cny: unitCny,
      total_amount_cny: totalCny,
      fx_rate: fxRate,
      unit_price_php: unitPhp,
      product_id: linkedProductId,
      china_tracking_nos: chinaNos,
      ph_tracking_nos: phNos,
      status_text: order.statusText || null,
      kind: 'missing_order',
      updated_at: nowIso,
    };

    if (!existingMissing) {
      const { error: insErr } = await supabase
        .from('pdd_sync_price_reviews')
        .insert({ ...missingRow, status: 'pending' });
      if (!insErr) newlyMissingOrdersCount += 1;
    } else if (existingMissing.status === 'pending') {
      await supabase
        .from('pdd_sync_price_reviews')
        .update(missingRow)
        .eq('id', existingMissing.id);
    }
  }

  // Brand-new / unmapped PDD item
  if (!linkedProductId && !skipPricing && (goodsId || order.itemTitle)) {
    const queued = await queuePriceReview(supabase, {
      platform_order_no: order.platformOrderNo,
      pdd_goods_id: goodsId,
      pdd_sku_id: skuId,
      pdd_goods_name: order.itemTitle || null,
      pdd_spec: order.spec || null,
      pdd_thumb_url: order.thumbUrl || null,
      qty,
      unit_price_cny: unitCny,
      total_amount_cny: totalCny,
      fx_rate: fxRate,
      unit_price_php: unitPhp,
      kind: 'unmatched_product',
      updated_at: nowIso,
    });
    if (queued) unmatchedProductsQueued += 1;
  }

  return {
    autoLearnedLinksCount,
    autoFilledPricesCount,
    priceReviewsQueued,
    unmatchedProductsQueued,
    newlyMissingOrdersCount,
  };
}
