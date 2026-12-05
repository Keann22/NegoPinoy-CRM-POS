import type { SupabaseClient } from '@supabase/supabase-js';
import { detectPddTrackingStage } from '@/lib/pdd-status-mapper';
import { detectShopeeTrackingStage } from '@/lib/shopee-status-mapper';
import { fanOutStaffNotifications, resolveRecipientNames } from '@/lib/services/staff-message-service';
import {
  resolvePlatformSupplier,
  updateProductSupplierPrice,
} from './platform-sync-helpers';
import { attachPddOrderNoToPo } from './pdd-price-review-service';
import type { OnlinePlatform } from '@/types';
import type { OwnerTodoItem } from '@/types/owner-todo.types';

async function getOwnerAdminNames(supabase: SupabaseClient): Promise<string[]> {
  const { data } = await supabase.auth.admin.listUsers({ perPage: 200 });
  const names = (data?.users || [])
    .filter((u: any) => {
      const roles: string[] = Array.isArray(u.app_metadata?.roles) ? u.app_metadata.roles : [];
      return roles.some((r) => r === 'owner' || r === 'admin');
    })
    .map((u: any) => {
      const meta = u.user_metadata || {};
      return `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || u.email || '';
    })
    .filter(Boolean);
  return Array.from(new Set(names));
}

export async function notifyOwnersOfMissingPddOrders(
  supabase: SupabaseClient,
  newlyMissingCount: number,
  actorName: string
) {
  if (newlyMissingCount <= 0) return;
  try {
    const owners = await getOwnerAdminNames(supabase);
    const recipients = resolveRecipientNames(owners);
    if (recipients.length === 0) return;
    await fanOutStaffNotifications(supabase, recipients, {
      senderName: actorName || 'Online Sync',
      title: 'Missed Online Orders Found',
      message: `${newlyMissingCount} unencoded order(s) from Pinduoduo / Shopee are not in the CRM yet — review or encode PO.`,
      link: '/dashboard/inventory/pdd-prices?tab=missing',
    });
  } catch (e) {
    console.error('Missing PDD order bell notification failed (non-fatal):', e);
  }
}

export async function pddMissingOrdersTodoRow(
  supabase: SupabaseClient
): Promise<OwnerTodoItem | null> {
  const { data, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('id, platform, qty, unit_price_php')
    .eq('kind', 'missing_order')
    .eq('status', 'pending');

  if (error) throw error;
  const rows = (data || []) as { id: string; platform: string | null; qty: number | null; unit_price_php: number | null }[];
  if (rows.length === 0) return null;

  const estTotal = rows.reduce(
    (s, r) => s + Math.max(1, Number(r.qty || 1)) * Number(r.unit_price_php || 0),
    0
  );
  const peso = estTotal > 0 ? ` (~₱${Math.round(estTotal).toLocaleString('en-PH')})` : '';
  const shopeeCount = rows.filter((r) => r.platform === 'Shopee').length;
  const pddCount = rows.length - shopeeCount;
  const breakdown =
    shopeeCount > 0 && pddCount > 0
      ? `${pddCount} PDD · ${shopeeCount} Shopee orders`
      : shopeeCount > 0
      ? `${shopeeCount} Shopee order${shopeeCount === 1 ? '' : 's'}`
      : `${pddCount} PDD order${pddCount === 1 ? '' : 's'}`;

  return {
    key: 'pdd_missing_orders',
    title: shopeeCount > 0 ? 'Encode missed online orders' : 'Encode missed Pinduoduo orders',
    detail: `${breakdown} not in the CRM yet${peso}.`,
    count: rows.length,
    amount: estTotal > 0 ? Math.round(estTotal) : null,
    level: 'amber',
    href: '/dashboard/inventory/pdd-prices?tab=missing',
    actionLabel: 'Review Missed Orders',
  };
}

type MissingReviewRow = Record<string, any> & { id: string; platform_order_no: string };

async function loadPendingMissingReview(supabase: SupabaseClient, reviewId: string): Promise<MissingReviewRow> {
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

function trackingNosOf(rev: MissingReviewRow) {
  return {
    cnNos: (Array.isArray(rev.china_tracking_nos) ? rev.china_tracking_nos : []) as string[],
    phNos: (Array.isArray(rev.ph_tracking_nos) ? rev.ph_tracking_nos : []) as string[],
  };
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
async function syncReviewOrder(supabase: SupabaseClient, rev: MissingReviewRow, qty: number, actorName: string) {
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

  if (rev.pdd_goods_id) {
    const rowPlatform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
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
  input: { reviewId: string; poId: string; productId: string; actorName: string }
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
  await syncReviewOrder(supabase, rev, Math.max(1, Math.round(Number(poItem.expected_qty || rev.qty || 1))), input.actorName);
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
    actorName: string;
  }
) {
  const rev = await loadPendingMissingReview(supabase, input.reviewId);
  const rowPlatform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  const qty = Math.max(1, Math.round(Number(input.qty || rev.qty || 1)));
  const unitCostPhp = Math.max(0, Math.round(Number(input.unitCostPhp || 0) * 100) / 100);
  const nowIso = new Date().toISOString();
  const supplier = await resolvePlatformSupplier(supabase, rowPlatform);

  // A PO with this order # already exists (e.g. its other item was encoded first):
  // add this item to it when it isn't on it yet, never a second PO.
  const { data: existingPos } = await supabase
    .from('purchase_orders')
    .select('id, notes')
    .eq('platform_order_no', rev.platform_order_no);
  const existingPo = (existingPos || []).find((p: any) => p.notes !== 'STAFF_DRAFT');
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
      const { data: added, error: addErr } = await supabase
        .from('purchase_order_items')
        .insert({
          po_id: existingPo.id,
          product_id: input.productId,
          supplier_id: supplier?.id || null,
          expected_qty: qty,
          received_qty: 0,
          unit_cost: unitCostPhp,
          status: 'pending_receipt',
        })
        .select('id')
        .single();
      if (addErr) throw addErr;
      poItemId = added?.id || null;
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
    return { alreadyExists: true, itemAdded: !onPo, poId: existingPo.id };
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
      created_by: input.actorName,
      notes: `Encoded from ${rowPlatform === 'Shopee' ? 'Shopee' : 'PDD'} Sync missed order`,
    })
    .select('id')
    .single();
  if (poErr || !createdPo) throw poErr || new Error('Failed to create PO');

  const { data: createdPoItem, error: itemErr } = await supabase
    .from('purchase_order_items')
    .insert({
      po_id: createdPo.id,
      product_id: input.productId,
      supplier_id: supplier?.id || null,
      expected_qty: qty,
      received_qty: 0,
      unit_cost: unitCostPhp,
      status: 'pending_receipt',
    })
    .select('id')
    .single();
  if (itemErr) throw itemErr;

  await learnProductLink(supabase, rev, input.productId, unitCostPhp, input.actorName, nowIso);
  if (input.updateSupplierPrice && unitCostPhp > 0 && supplier) {
    await updateProductSupplierPrice(supabase, input.productId, supplier.id, supplier.name, unitCostPhp);
  }
  await markMissingReviewDone(
    supabase,
    rev,
    { poId: createdPo.id, poItemId: createdPoItem?.id || null, productId: input.productId, actorName: input.actorName },
    nowIso
  );
  await syncReviewOrder(supabase, rev, qty, input.actorName);

  return { alreadyExists: false, poId: createdPo.id };
}
