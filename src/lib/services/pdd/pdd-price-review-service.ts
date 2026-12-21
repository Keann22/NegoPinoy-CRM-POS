import type { SupabaseClient } from '@supabase/supabase-js';
import {
  resolvePlatformSupplier,
  updateProductSupplierPrice,
} from './platform-sync-helpers';
import { getPddFxRate } from './pdd-price-match-service';
import { closeBlankDuplicateMissingOrders } from './pdd-missing-order-helpers';
import type {
  OnlinePlatform,
  PddPriceCandidate,
  PddPriceReviewOverview,
  PddPriceReviewRow,
} from '@/types';

export async function getPddPriceReviewOverview(
  supabase: SupabaseClient
): Promise<PddPriceReviewOverview> {
  const [fxRate, { count: linksCount }, { data: rows, error }, { data: sampleRows, error: sampleErr }, { data: openPos }] = await Promise.all([
    getPddFxRate(supabase),
    supabase.from('pdd_product_links').select('id', { count: 'exact', head: true }),
    supabase
      .from('pdd_sync_price_reviews')
      .select('*, products(name, variant_name, images)')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(120),
    supabase
      .from('pdd_sync_price_reviews')
      .select('*, products(name, variant_name, images)')
      .eq('kind', 'missing_order')
      .eq('status', 'sample')
      .order('updated_at', { ascending: false })
      .limit(100),
    supabase
      .from('purchase_order_items')
      .select('po_id, product_id, expected_qty, unit_cost, products(name, variant_name), purchase_orders!inner(tracking_route, notes, platform_order_no)')
      .eq('status', 'pending_receipt')
      .in('purchase_orders.tracking_route', ['china_import', 'local'])
      .limit(180),
  ]);

  if (error) throw error;
  if (sampleErr) throw sampleErr;

  const sampleIds = (sampleRows || []).map((r: any) => r.id).filter(Boolean);
  const sampleParcelByRev = new Map<string, { status: any; scannedAt: string | null; bagPh: string | null }>();
  if (sampleIds.length > 0) {
    const { data: sParcels } = await supabase
      .from('inbound_parcels')
      .select('sample_review_id, status, scanned_at, inbound_packages(ph_tracking_no)')
      .in('sample_review_id', sampleIds);
    for (const sp of (sParcels || []) as any[]) {
      if (!sp.sample_review_id) continue;
      const pkg = Array.isArray(sp.inbound_packages) ? sp.inbound_packages[0] : sp.inbound_packages;
      const prev = sampleParcelByRev.get(sp.sample_review_id);
      if (!prev || sp.scanned_at || sp.status === 'unboxed') {
        sampleParcelByRev.set(sp.sample_review_id, {
          status: sp.status || null,
          scannedAt: sp.scanned_at || null,
          bagPh: pkg?.ph_tracking_no || null,
        });
      }
    }
  }

  // Open PDD PO lines with no PDD order # yet: the only POs a synced order can be linked to.
  const unlinkedPoIds = new Set<string>();
  const openPoCandidates: PddPriceCandidate[] = (openPos || [])
    .filter((r: any) => r.purchase_orders?.notes !== 'STAFF_DRAFT' && r.product_id)
    .map((r: any) => {
      if (!String(r.purchase_orders?.platform_order_no || '').trim()) unlinkedPoIds.add(r.po_id);
      const p = Array.isArray(r.products) ? r.products[0] : r.products;
      const candPlatform: OnlinePlatform =
        r.purchase_orders?.tracking_route === 'local' ? 'Shopee' : 'Pinduoduo';
      return {
        productId: r.product_id,
        productName: p?.name || 'Product',
        variantName: p?.variant_name || null,
        poId: r.po_id,
        platform: candPlatform,
        expectedQty: Math.round(Number(r.expected_qty || 0)),
        unitCostPhp: Number(r.unit_cost || 0),
      };
    });

  const mapRow = (r: any, candidates?: PddPriceCandidate[]): PddPriceReviewRow => {
    const prod = Array.isArray(r.products) ? r.products[0] : r.products;
    const rowPlatform: OnlinePlatform = r.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
    const unitPhp = r.unit_price_php !== null ? Number(r.unit_price_php) : null;
    const spInfo = r.status === 'sample' ? sampleParcelByRev.get(r.id) : undefined;
    return {
      id: r.id,
      platform: rowPlatform,
      platformOrderNo: r.platform_order_no,
      pddGoodsId: r.pdd_goods_id || null,
      pddSkuId: r.pdd_sku_id || '',
      pddGoodsName: r.pdd_goods_name || null,
      pddSpec: r.pdd_spec || null,
      pddThumbUrl: r.pdd_thumb_url || null,
      qty: Number(r.qty || 1),
      unitPriceCny: r.unit_price_cny !== null ? Number(r.unit_price_cny) : null,
      totalAmountCny: r.total_amount_cny !== null ? Number(r.total_amount_cny) : null,
      fxRate: Number(r.fx_rate || fxRate),
      unitPricePhp: unitPhp,
      poId: r.po_id || null,
      poItemId: r.po_item_id || null,
      productId: r.product_id || null,
      productName: prod?.name || null,
      variantName: prod?.variant_name || null,
      productImageUrl: Array.isArray(prod?.images) && prod.images[0] ? prod.images[0] : null,
      currentCrmPricePhp: r.current_crm_price_php !== null ? Number(r.current_crm_price_php) : null,
      kind: r.kind,
      status: r.status,
      chinaTrackingNos: Array.isArray(r.china_tracking_nos) ? r.china_tracking_nos : [],
      phTrackingNos: Array.isArray(r.ph_tracking_nos) ? r.ph_tracking_nos : [],
      statusText: r.status_text || null,
      orderPlacedAt: r.order_placed_at || null,
      createdAt: r.created_at,
      candidates,
      sampleParcelStatus: spInfo?.status ?? null,
      sampleScannedAt: spInfo?.scannedAt ?? null,
      sampleBagPhTrackingNo: spInfo?.bagPh ?? null,
    };
  };

  const mapped: PddPriceReviewRow[] = (rows || []).map((r: any) => {
    const rowPlatform: OnlinePlatform = r.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
    const unitPhp = r.unit_price_php !== null ? Number(r.unit_price_php) : null;
    // A missed order: unlinked POs for its memorized product, or near its qty / price when
    // the product isn't known, so the owner links instead of encoding a 2nd PO (2026-12-05).
    const samePlatform = openPoCandidates.filter((c) => c.platform === rowPlatform);
    const candidates =
      r.kind === 'missing_order'
        ? samePlatform
            .filter((c) => unlinkedPoIds.has(c.poId))
            .filter((c) =>
              r.product_id
                ? c.productId === r.product_id
                : c.expectedQty === Number(r.qty || 1) ||
                  (unitPhp && c.unitCostPhp > 0 && Math.abs(c.unitCostPhp - unitPhp) <= Math.max(30, unitPhp * 0.2))
            )
            .slice(0, 4)
        : r.kind === 'unmatched_product'
        ? samePlatform
            .filter(
              (c) =>
                c.expectedQty === Number(r.qty || 1) ||
                (unitPhp && c.unitCostPhp > 0 && Math.abs(c.unitCostPhp - unitPhp) <= Math.max(30, unitPhp * 0.2))
            )
            .slice(0, 4)
        : undefined;

    return mapRow(r, candidates);
  });

  const sampleOrders: PddPriceReviewRow[] = (sampleRows || []).map((r: any) => mapRow(r));

  return {
    fxRate,
    learnedLinksCount: linksCount || 0,
    priceDiffs: mapped.filter((m) => m.kind === 'price_diff'),
    unmatchedProducts: mapped.filter((m) => m.kind === 'unmatched_product'),
    missingOrders: mapped.filter((m) => m.kind === 'missing_order'),
    sampleOrders,
  };
}

export async function applyPriceReview(
  supabase: SupabaseClient,
  input: { reviewId: string; customPhpPrice?: number | null; actorName: string }
) {
  const { data: rev, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('*')
    .eq('id', input.reviewId)
    .single();
  if (error || !rev) throw new Error('Review row not found');

  const finalPhp = Number(input.customPhpPrice ?? rev.unit_price_php ?? 0);
  if (!(finalPhp > 0)) throw new Error('Price must be greater than 0.');

  const rowPlatform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  if (rev.po_item_id) {
    await supabase.from('purchase_order_items').update({ unit_cost: finalPhp }).eq('id', rev.po_item_id);
  }
  const supplier = await resolvePlatformSupplier(supabase, rowPlatform);
  if (rev.product_id && supplier) {
    await updateProductSupplierPrice(supabase, rev.product_id, supplier.id, supplier.name, finalPhp);
  }
  if (rev.pdd_goods_id) {
    await supabase
      .from('pdd_product_links')
      .update({ last_unit_price_php: finalPhp, updated_at: new Date().toISOString() })
      .eq('platform', rowPlatform)
      .eq('pdd_goods_id', rev.pdd_goods_id)
      .eq('pdd_sku_id', rev.pdd_sku_id || '');
  }

  await supabase
    .from('pdd_sync_price_reviews')
    .update({
      status: 'applied',
      resolved_by_name: input.actorName,
      resolved_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', rev.id);
}

/**
 * Puts a PDD order # on an open PO the owner picked, so its tracking syncs. Refuses
 * a PO already linked to another PDD order; a PO with the same # is left as is.
 */
export async function attachPddOrderNoToPo(
  supabase: SupabaseClient,
  poId: string,
  platformOrderNo: string,
  actorName: string
): Promise<void> {
  const { data: po } = await supabase
    .from('purchase_orders')
    .select('id, platform_order_no')
    .eq('id', poId)
    .maybeSingle();
  if (!po) throw new Error('That PO no longer exists.');
  const existingNo = String(po.platform_order_no || '').trim();
  if (existingNo && existingNo.toLowerCase() !== String(platformOrderNo).toLowerCase()) {
    throw new Error(
      `That PO is already linked to PDD order ${existingNo}. Search for the product instead of using the suggestion.`
    );
  }
  if (existingNo) return;
  const { error: poErr } = await supabase
    .from('purchase_orders')
    .update({ platform_order_no: platformOrderNo })
    .eq('id', poId);
  if (poErr) throw poErr;
  await supabase.from('purchase_order_tracking_events').insert({
    po_id: poId,
    stage: 'note',
    note: `Linked to PDD order ${platformOrderNo} from PDD Prices & Match`,
    created_by_name: actorName,
  });
}

export async function linkUnmatchedPddProduct(
  supabase: SupabaseClient,
  input: {
    reviewId: string;
    productId: string;
    applyPrice?: boolean;
    customPhpPrice?: number | null;
    /** A suggested open PO the owner picked: gets this PDD order # so tracking syncs. */
    poId?: string | null;
    actorName: string;
  }
) {
  const { data: rev, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('*')
    .eq('id', input.reviewId)
    .single();
  if (error || !rev) throw new Error('Review row not found');

  const finalPhp = Number(input.customPhpPrice ?? rev.unit_price_php ?? 0);
  const nowIso = new Date().toISOString();

  const rowPlatform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';

  // Check the PO first so nothing is saved when it belongs to another order.
  if (input.poId) {
    await attachPddOrderNoToPo(supabase, input.poId, rev.platform_order_no, input.actorName);
  }

  if (rev.pdd_goods_id) {
    await supabase.from('pdd_product_links').upsert(
      {
        platform: rowPlatform,
        pdd_goods_id: rev.pdd_goods_id,
        pdd_sku_id: rev.pdd_sku_id || '',
        pdd_goods_name: rev.pdd_goods_name,
        pdd_spec: rev.pdd_spec,
        pdd_thumb_url: rev.pdd_thumb_url,
        product_id: input.productId,
        last_unit_price_cny: rev.unit_price_cny,
        last_unit_price_php: finalPhp > 0 ? finalPhp : rev.unit_price_php,
        last_fx_rate: rev.fx_rate,
        source: 'manual_match',
        created_by_name: input.actorName,
        updated_at: nowIso,
      },
      { onConflict: 'platform,pdd_goods_id,pdd_sku_id' }
    );
  }

  if (input.applyPrice && finalPhp > 0) {
    const supplier = await resolvePlatformSupplier(supabase, rowPlatform);
    if (supplier) {
      await updateProductSupplierPrice(supabase, input.productId, supplier.id, supplier.name, finalPhp);
    }
  }

  await supabase
    .from('pdd_sync_price_reviews')
    .update({
      product_id: input.productId,
      ...(input.poId ? { po_id: input.poId } : {}),
      status: 'matched',
      resolved_by_name: input.actorName,
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', rev.id);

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

export async function dismissPriceReview(
  supabase: SupabaseClient,
  input: { reviewId: string; actorName: string }
) {
  const nowIso = new Date().toISOString();
  const { data: updated } = await supabase
    .from('pdd_sync_price_reviews')
    .update({
      status: 'dismissed',
      resolved_by_name: input.actorName,
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', input.reviewId)
    .select('id, platform, platform_order_no, kind')
    .maybeSingle();

  if (updated?.kind === 'missing_order' && updated.platform_order_no) {
    const platform: OnlinePlatform = updated.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
    await closeBlankDuplicateMissingOrders(supabase, {
      platform,
      platformOrderNo: updated.platform_order_no,
      excludeReviewId: updated.id,
      status: 'dismissed',
      actorName: input.actorName,
      nowIso,
    });
  }
}
