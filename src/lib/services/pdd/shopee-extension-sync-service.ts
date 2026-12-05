import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import { detectShopeeTrackingStage, isLocalStageForward } from '@/lib/shopee-status-mapper';
import { addPoNoteOnce, resolvePlatformSupplier } from './platform-sync-helpers';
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

  for (const rawOrder of orders) {
    const orderNo = String(rawOrder.platformOrderNo || '').trim();
    if (!orderNo) continue;
    const orderItemCount = itemCountByOrder.get(orderNo.toUpperCase()) || 0;
    if (!hasItem(rawOrder) && orderItemCount > 0) continue;

    const phEntries = extractPhTrackings(rawOrder);
    const phNos = phEntries.map(([n]) => n);
    const pattern = orderNo.replace(/[%_]/g, (c) => `\\${c}`);

    const { data: poRows, error: poErr } = await supabase
      .from('purchase_orders')
      .select('id, notes, tracking_no, tracking_stage, platform_order_no, tracking_route')
      .ilike('platform_order_no', pattern);
    if (poErr) throw poErr;

    let matchedPos = (poRows || []).filter(
      (p: any) =>
        p.notes !== 'STAFF_DRAFT' &&
        String(p.platform_order_no || '').trim().toLowerCase() === orderNo.toLowerCase()
    );

    if (matchedPos.length === 0 && phNos.length > 0) {
      const { data: byTrack } = await supabase
        .from('purchase_orders')
        .select('id, notes, tracking_no, tracking_stage, platform_order_no, tracking_route')
        .eq('tracking_route', 'local')
        .is('platform_order_no', null)
        .in('tracking_no', phNos);
      const trackMatches = (byTrack || []).filter((p: any) => p.notes !== 'STAFF_DRAFT');
      for (const tm of trackMatches) {
        await supabase.from('purchase_orders').update({ platform_order_no: orderNo }).eq('id', tm.id);
        tm.platform_order_no = orderNo;
      }
      matchedPos = trackMatches;
    }

    const detected = detectShopeeTrackingStage(rawOrder, phNos);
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
      continue;
    }

    const isDeliveredNow = detected.stage === 'delivered';
    const deliveredIso = isDeliveredNow ? rawOrder.deliveredAt || new Date().toISOString() : null;

    let primaryPkgId: string | null = null;
    for (const [phNo, courier] of phEntries) {
      const { data: existingPkg } = await supabase
        .from('inbound_packages')
        .select('id, status, delivered_at')
        .eq('ph_tracking_no', phNo)
        .maybeSingle();

      if (!existingPkg) {
        const { data: createdPkg, error: pkgErr } = await supabase
          .from('inbound_packages')
          .insert({
            ph_tracking_no: phNo,
            courier,
            platform: 'Shopee',
            status: isDeliveredNow ? 'delivered' : 'in_transit',
            warehouse_id: unit1Id,
            handoff_status: 'none',
            delivered_at: deliveredIso,
          })
          .select('id')
          .single();
        if (pkgErr) throw pkgErr;
        if (!primaryPkgId) primaryPkgId = createdPkg.id;
        if (!seenPackages.has(createdPkg.id)) {
          seenPackages.add(createdPkg.id);
          linkedPackagesCount += 1;
        }
      } else {
        if (!primaryPkgId) primaryPkgId = existingPkg.id;
        if (isDeliveredNow && ['in_transit', 'delivered'].includes(existingPkg.status)) {
          await supabase
            .from('inbound_packages')
            .update({
              status: 'delivered',
              delivered_at: existingPkg.delivered_at || deliveredIso,
              updated_at: new Date().toISOString(),
            })
            .eq('id', existingPkg.id);
        }
        if (!seenPackages.has(existingPkg.id)) {
          seenPackages.add(existingPkg.id);
          linkedPackagesCount += 1;
        }
      }
    }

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
        await supabase.from('purchase_order_tracking_events').insert({
          po_id: po.id,
          stage: eventStage,
          note: note || 'Synced from Shopee browser extension',
          created_by_name: actorName,
        });
      }
    }
  }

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
