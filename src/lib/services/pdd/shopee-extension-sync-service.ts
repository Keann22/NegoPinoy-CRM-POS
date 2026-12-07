import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import { detectShopeeTrackingStage, isLocalStageForward } from '@/lib/shopee-status-mapper';
import {
  addPoEventOnce,
  addPoNoteOnce,
  prefetchInboundPackages,
  prefetchPurchaseOrdersByOrderNo,
  resolvePlatformSupplier,
  runWithConcurrency,
} from './platform-sync-helpers';
import { checkShopeeOrderPricing } from './shopee-price-match-service';
import type { CapturedPddOrder, PddExtensionSyncResult } from '@/types';

function extractPhTrackings(order: CapturedPddOrder): [string, string][] {
  const phMap = new Map<string, string>();
  for (const raw of order.phTrackingNos || []) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const cls = classifyTrackingCode(clean);
    if (cls.kind === 'ph_waybill') {
      phMap.set(cls.normalized, order.courier || cls.courier || 'Shopee Xpress');
    } else if (/^[A-Za-z0-9-]{6,32}$/.test(clean) && clean.replace(/\D/g, '').length >= 4) {
      phMap.set(clean.toUpperCase(), order.courier || 'Shopee Xpress');
    }
  }
  return Array.from(phMap.entries());
}

export async function syncCapturedShopeeOrders(
  supabase: SupabaseClient,
  orders: CapturedPddOrder[],
  actorName: string
): Promise<Omit<PddExtensionSyncResult, 'fxRate' | 'pendingMissingOrdersTotal'>> {
  const [{ data: u1 }, shopeeSupplier] = await Promise.all([
    supabase.from('warehouses').select('id').eq('code', 'UNIT1').maybeSingle(),
    resolvePlatformSupplier(supabase, 'Shopee'),
  ]);
  const unit1Id = u1?.id || null;

  let matchedPoCount = 0;
  let linkedPackagesCount = 0;
  let linkedParcelsCount = 0;
  let statusUpdatedCount = 0;
  let deliveredCount = 0;
  let cancelledCount = 0;
  let autoLearnedLinksCount = 0;
  let autoFilledPricesCount = 0;
  let priceReviewsQueued = 0;
  let unmatchedProductsQueued = 0;
  let newlyMissingOrdersCount = 0;
  const unmatchedOrders: { platformOrderNo: string; itemTitle: string | null }[] = [];
  const seenPackages = new Set<string>();
  const syncedPoIds = new Set<string>();

  // One Shopee order (cart) arrives as one row per item. A tracking/detail page
  // without items leaves a placeholder row: skip it when the order's items are here,
  // or it becomes a blank "missed order" next to the real ones.
  const hasItem = (o: CapturedPddOrder) => Boolean(o.goodsId || o.itemTitle);
  const itemCountByOrder = new Map<string, number>();
  for (const o of orders) {
    const no = String(o.platformOrderNo || '').trim().toUpperCase();
    if (no && hasItem(o)) itemCountByOrder.set(no, (itemCountByOrder.get(no) || 0) + 1);
  }

  const prepared = orders
    .map((rawOrder) => {
      const orderNo = String(rawOrder.platformOrderNo || '').trim();
      if (!orderNo) return null;
      const orderItemCount = itemCountByOrder.get(orderNo.toUpperCase()) || 0;
      if (!hasItem(rawOrder) && orderItemCount > 0) return null;
      const phEntries = extractPhTrackings(rawOrder);
      const phNos = phEntries.map(([n]) => n);
      const detected = detectShopeeTrackingStage(rawOrder, phNos);
      return { rawOrder, orderNo, orderItemCount, phEntries, phNos, detected };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const phPackageInputs = new Map<string, { courier: string; isDelivered: boolean; deliveredIso: string | null }>();
  const allPhNos = new Set<string>();
  for (const item of prepared) {
    const isDeliveredNow = item.detected.stage === 'delivered';
    const deliveredIso = isDeliveredNow ? item.rawOrder.deliveredAt || new Date().toISOString() : null;
    for (const [phNo, courier] of item.phEntries) {
      allPhNos.add(phNo);
      const prev = phPackageInputs.get(phNo);
      phPackageInputs.set(phNo, {
        courier: prev?.courier || courier,
        isDelivered: Boolean(prev?.isDelivered || isDeliveredNow),
        deliveredIso: prev?.deliveredIso || deliveredIso,
      });
    }
  }

  const [poByOrderNo, pkgIdByPh, trackFallbackRes] = await Promise.all([
    prefetchPurchaseOrdersByOrderNo(supabase, prepared.map((p) => p.orderNo)),
    prefetchInboundPackages(supabase, phPackageInputs, 'Shopee', unit1Id),
    allPhNos.size > 0
      ? supabase
          .from('purchase_orders')
          .select('id, notes, tracking_no, tracking_stage, platform_order_no, tracking_route')
          .eq('tracking_route', 'local')
          .is('platform_order_no', null)
          .in('tracking_no', Array.from(allPhNos))
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const fallbackByTrack = new Map<string, any[]>();
  for (const tm of trackFallbackRes.data || []) {
    if (tm.notes === 'STAFF_DRAFT' || !tm.tracking_no) continue;
    const key = String(tm.tracking_no).trim().toUpperCase();
    const list = fallbackByTrack.get(key) || [];
    list.push(tm);
    fallbackByTrack.set(key, list);
  }

  for (const [phNo, pkgId] of pkgIdByPh.entries()) {
    if (phPackageInputs.has(phNo) && !seenPackages.has(pkgId)) {
      seenPackages.add(pkgId);
      linkedPackagesCount += 1;
    }
  }

  await runWithConcurrency(prepared, 8, async ({ rawOrder, orderNo, orderItemCount, phEntries, phNos, detected }) => {
    let matchedPos = poByOrderNo.get(orderNo.toLowerCase()) || [];

    if (matchedPos.length === 0 && phNos.length > 0) {
      const trackMatches = phNos.flatMap((n) => fallbackByTrack.get(n.toUpperCase()) || []);
      for (const tm of trackMatches) {
        if (!tm.platform_order_no) {
          await supabase.from('purchase_orders').update({ platform_order_no: orderNo }).eq('id', tm.id);
          tm.platform_order_no = orderNo;
        }
      }
      matchedPos = trackMatches;
    }

    const priceRes = await checkShopeeOrderPricing(supabase, {
      order: rawOrder,
      matchedPos,
      shopeeSupplier,
      actorName,
      skipPricing: detected.isCancelled || detected.isRefunded,
      isCancelled: detected.isCancelled,
      phNos,
      orderItemCount,
    });
    autoLearnedLinksCount += priceRes.autoLearnedLinksCount;
    autoFilledPricesCount += priceRes.autoFilledPricesCount;
    priceReviewsQueued += priceRes.priceReviewsQueued;
    unmatchedProductsQueued += priceRes.unmatchedProductsQueued;
    newlyMissingOrdersCount += priceRes.newlyMissingOrdersCount;

    if (matchedPos.length === 0) {
      unmatchedOrders.push({ platformOrderNo: orderNo, itemTitle: rawOrder.itemTitle || null });
      return;
    }

    const isDeliveredNow = detected.stage === 'delivered';
    const deliveredIso = isDeliveredNow ? rawOrder.deliveredAt || new Date().toISOString() : null;
    const primaryPkgId = phEntries.map(([phNo]) => pkgIdByPh.get(phNo)).find(Boolean) || null;

    for (const po of matchedPos) {
      if (syncedPoIds.has(po.id)) continue;
      syncedPoIds.add(po.id);
      matchedPoCount += 1;
      let changed = false;

      const { data: existingParcel } = await supabase
        .from('inbound_parcels')
        .select('id, package_id, status')
        .eq('po_id', po.id)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      let parcelId = existingParcel?.id || null;
      if (existingParcel) {
        const nextPkgId = primaryPkgId || existingParcel.package_id || null;
        const nextStatus = existingParcel.status === 'expected' && nextPkgId ? 'in_bag' : existingParcel.status;
        if (nextPkgId !== existingParcel.package_id || nextStatus !== existingParcel.status) {
          await supabase
            .from('inbound_parcels')
            .update({ package_id: nextPkgId, status: nextStatus, updated_at: new Date().toISOString() })
            .eq('id', existingParcel.id);
          changed = true;
        }
        linkedParcelsCount += 1;
      } else {
        const { data: firstSup } = await supabase
          .from('purchase_order_items')
          .select('supplier_id')
          .eq('po_id', po.id)
          .not('supplier_id', 'is', null)
          .limit(1)
          .maybeSingle();
        const { data: createdParcel, error: insErr } = await supabase
          .from('inbound_parcels')
          .insert({
            po_id: po.id,
            supplier_id: firstSup?.supplier_id || shopeeSupplier?.id || null,
            china_tracking_no: null,
            platform: 'Shopee',
            platform_order_no: orderNo,
            package_id: primaryPkgId,
            status: primaryPkgId ? 'in_bag' : 'expected',
          })
          .select('id')
          .single();
        if (insErr) throw insErr;
        parcelId = createdParcel.id;
        linkedParcelsCount += 1;
        changed = true;
      }

      if (parcelId) {
        const { data: openPoItems } = await supabase
          .from('purchase_order_items')
          .select('id, product_id, expected_qty, received_qty')
          .eq('po_id', po.id)
          .eq('status', 'pending_receipt');
        const { data: existingItems } = await supabase
          .from('inbound_parcel_items')
          .select('po_item_id')
          .eq('parcel_id', parcelId)
          .not('po_item_id', 'is', null);
        const existingSet = new Set((existingItems || []).map((i: any) => i.po_item_id));
        const toInsert = (openPoItems || [])
          .filter((it: any) => !existingSet.has(it.id) && it.product_id)
          .map((it: any) => ({
            parcel_id: parcelId,
            po_item_id: it.id,
            product_id: it.product_id,
            expected_qty: Math.max(0, Math.round(Number(it.expected_qty) - Number(it.received_qty || 0))),
            received_qty: 0,
            condition: 'pending',
          }))
          .filter((r) => r.expected_qty > 0);
        if (toInsert.length > 0) {
          await supabase.from('inbound_parcel_items').insert(toInsert);
        }
      }

      const poUpdate: Record<string, string> = {};
      if (!po.tracking_no && phNos[0]) poUpdate.tracking_no = phNos[0];
      const nextStage = detected.stage;
      let eventStage = 'note';
      if (nextStage && isLocalStageForward(po.tracking_stage, nextStage)) {
        poUpdate.tracking_stage = nextStage;
        poUpdate.tracking_stage_at = nextStage === 'delivered' ? deliveredIso! : new Date().toISOString();
        eventStage = nextStage;
        statusUpdatedCount += 1;
        if (nextStage === 'delivered') deliveredCount += 1;
        changed = true;
      }
      if (Object.keys(poUpdate).length > 0) {
        await supabase.from('purchase_orders').update(poUpdate).eq('id', po.id);
      }

      if (detected.isCancelled) {
        const added = await addPoNoteOnce(
          supabase,
          po.id,
          `Shopee warning: order cancelled on Shopee (${detected.reason || 'no status text'})`,
          actorName
        );
        if (added) cancelledCount += 1;
        continue;
      }
      if (detected.isRefunded) {
        await addPoNoteOnce(
          supabase,
          po.id,
          `Shopee return/refund: ${String(rawOrder.statusText || 'refund on Shopee').slice(0, 120)}. Check Refund Guard.`,
          actorName
        );
      }
      if (changed) {
        const note = [
          phNos.length ? `Waybill: ${phNos.join(', ')}` : '',
          rawOrder.latestEvent || rawOrder.statusText || '',
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 280);
        await addPoEventOnce(
          supabase,
          po.id,
          eventStage,
          note || 'Synced from Shopee browser extension',
          actorName
        );
      }
    }
  });

  return {
    receivedCount: orders.length,
    matchedPoCount,
    linkedPackagesCount,
    linkedParcelsCount,
    splitBoxesAdded: 0,
    statusUpdatedCount,
    deliveredCount,
    cancelledCount,
    autoLearnedLinksCount,
    autoFilledPricesCount,
    priceReviewsQueued,
    unmatchedProductsQueued,
    newlyMissingOrdersCount,
    unmatchedOrders,
  };
}
