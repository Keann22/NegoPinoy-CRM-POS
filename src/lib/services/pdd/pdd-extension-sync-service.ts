import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import { detectPddTrackingStage, isStageForward } from '@/lib/pdd-status-mapper';
import {
  addPoEventOnce,
  addPoNoteOnce,
  collectPackageInputs,
  prefetchInboundPackages,
  prefetchPurchaseOrdersByOrderNo,
  runWithConcurrency,
} from './platform-sync-helpers';
import {
  getPddFxRate,
  learnAndCheckPddPrice,
  resolvePindoudouSupplier,
  setPddFxRate,
} from './pdd-price-match-service';
import { notifyOwnersOfMissingPddOrders } from './pdd-missing-order-service';
import { syncCapturedConsolidatedBags } from './pdd-bag-sync-service';
import { syncCapturedShopeeOrders } from './shopee-extension-sync-service';
import type { CapturedConsolidatedBag, CapturedPddOrder, PddExtensionSyncResult } from '@/types';

function classifyOrderTrackings(order: CapturedPddOrder) {
  const phMap = new Map<string, string>();
  const chinaSet = new Set<string>();

  for (const raw of [...(order.phTrackingNos || []), ...(order.chinaTrackingNos || [])]) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const cls = classifyTrackingCode(clean);
    // A consolidator number (12-digit 98…) is shared by boxes from different days and J&T bags:
    // never a bag, never a dispatch stage (2026-12-07: 980332297729 was on Nov 5, 14 and 23 orders).
    if (cls.kind === 'ph_waybill' && cls.courier === 'Consolidator') continue;
    if (cls.kind === 'ph_waybill') {
      phMap.set(cls.normalized, order.courier || cls.courier || 'J&T Express');
    } else if (cls.kind === 'china_express') {
      chinaSet.add(cls.normalized);
    } else if (
      cls.kind !== 'pdd_order' &&
      /^[A-Za-z0-9-]{6,32}$/.test(clean) &&
      clean.replace(/\D/g, '').length >= 6
    ) {
      if ((order.phTrackingNos || []).includes(raw)) {
        phMap.set(clean, order.courier || 'J&T Express');
      } else {
        chinaSet.add(clean);
      }
    }
  }

  return {
    phEntries: Array.from(phMap.entries()),
    chinaNos: Array.from(chinaSet),
  };
}

export async function syncCapturedPddOrders(
  supabase: SupabaseClient,
  orders: CapturedPddOrder[],
  actorName: string,
  fxRateOverride?: number | null,
  bags: CapturedConsolidatedBag[] = []
): Promise<PddExtensionSyncResult> {
  const [{ data: u1 }, pddSupplier, resolvedFxRate] = await Promise.all([
    supabase.from('warehouses').select('id').eq('code', 'UNIT1').maybeSingle(),
    resolvePindoudouSupplier(supabase),
    fxRateOverride && fxRateOverride > 0
      ? setPddFxRate(supabase, fxRateOverride, actorName)
      : getPddFxRate(supabase),
  ]);
  const defaultWarehouseId = u1?.id || null;

  let matchedPoCount = 0;
  let linkedPackagesCount = 0;
  let linkedParcelsCount = 0;
  let splitBoxesAdded = 0;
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

  const pddOrders = orders.filter((o) => o.platform !== 'Shopee');
  const shopeeOrders = orders.filter((o) => o.platform === 'Shopee');

  const pddPrepared = pddOrders
    .map((rawOrder) => {
      const orderNo = String(rawOrder.platformOrderNo || '').trim();
      if (!orderNo) return null;
      const { phEntries, chinaNos } = classifyOrderTrackings(rawOrder);
      const detected = detectPddTrackingStage(
        rawOrder,
        phEntries.map(([n]) => n),
        chinaNos
      );
      return { rawOrder, orderNo, phEntries, chinaNos, detected };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const poByOrderNo = await prefetchPurchaseOrdersByOrderNo(
    supabase,
    pddPrepared.map((p) => p.orderNo)
  );
  // Bags only for orders with a PO (the old per-order loop skipped the rest too).
  const phPackageInputs = collectPackageInputs(pddPrepared, (item) =>
    poByOrderNo.has(item.orderNo.toLowerCase())
  );
  const pkgIdByPh = await prefetchInboundPackages(
    supabase,
    phPackageInputs,
    'Pinduoduo',
    defaultWarehouseId
  );

  for (const [phNo, pkgId] of pkgIdByPh.entries()) {
    if (phPackageInputs.has(phNo) && !seenPackages.has(pkgId)) {
      seenPackages.add(pkgId);
      linkedPackagesCount += 1;
    }
  }

  await runWithConcurrency(pddPrepared, 8, async ({ rawOrder, orderNo, phEntries, chinaNos, detected }) => {
    const matchedPos = poByOrderNo.get(orderNo.toLowerCase()) || [];

    const priceRes = await learnAndCheckPddPrice(supabase, {
      order: rawOrder,
      matchedPos,
      fxRate: resolvedFxRate,
      pddSupplier,
      actorName,
      // A cancelled or refunded order's price isn't what we paid for the goods.
      skipPricing: detected.isCancelled || detected.isRefunded,
      isCancelled: detected.isCancelled,
      chinaNos,
      phNos: phEntries.map(([n]) => n),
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
      matchedPoCount += 1;
      let changed = false;

      const { data: existingParcels, error: parErr } = await supabase
        .from('inbound_parcels')
        .select('id, china_tracking_no, package_id, status, inbound_packages(status)')
        .eq('po_id', po.id)
        .order('created_at', { ascending: true });
      if (parErr) throw parErr;

      const parcels = existingParcels || [];
      const { data: firstSup } = await supabase
        .from('purchase_order_items')
        .select('supplier_id')
        .eq('po_id', po.id)
        .not('supplier_id', 'is', null)
        .limit(1)
        .maybeSingle();

      const targets = chinaNos.length > 0 ? chinaNos : [null];
      let primaryParcelId: string | null = parcels[0]?.id || null;

      for (const cnNo of targets) {
        const exact = cnNo
          ? parcels.find((p: any) => String(p.china_tracking_no || '').trim().toLowerCase() === cnNo.toLowerCase())
          : parcels[0];
        const blank = !exact && cnNo ? parcels.find((p: any) => !p.china_tracking_no) : null;
        const target = exact || blank;

        if (target) {
          // A box in a bag that was opened (unboxing, completed, at 3C) stays there: it was counted there.
          const curPkg = Array.isArray(target.inbound_packages) ? target.inbound_packages[0] : target.inbound_packages;
          const inOpenedBag = Boolean(target.package_id) && !['in_transit', 'delivered'].includes(curPkg?.status || '');
          const nextPkgId = inOpenedBag ? target.package_id : primaryPkgId || target.package_id || null;
          const nextStatus =
            target.status === 'expected' && nextPkgId ? 'in_bag' : target.status;
          const needsUpdate =
            (cnNo && target.china_tracking_no !== cnNo) ||
            (nextPkgId && target.package_id !== nextPkgId) ||
            nextStatus !== target.status;

          if (needsUpdate) {
            await supabase
              .from('inbound_parcels')
              .update({
                china_tracking_no: cnNo || target.china_tracking_no,
                package_id: nextPkgId,
                status: nextStatus,
                updated_at: new Date().toISOString(),
              })
              .eq('id', target.id);
            if (cnNo && !target.china_tracking_no) target.china_tracking_no = cnNo;
            if (nextPkgId) target.package_id = nextPkgId;
            changed = true;
          }
          if (!primaryParcelId) primaryParcelId = target.id;
          linkedParcelsCount += 1;
        } else {
          const { data: createdParcel, error: insErr } = await supabase
            .from('inbound_parcels')
            .insert({
              po_id: po.id,
              supplier_id: firstSup?.supplier_id || null,
              china_tracking_no: cnNo,
              platform: 'Pinduoduo',
              platform_order_no: orderNo,
              package_id: primaryPkgId,
              status: primaryPkgId ? 'in_bag' : 'expected',
            })
            .select('id')
            .single();
          const newParcelId = createdParcel?.id as string | undefined;
          if (insErr) {
            // Another sync saved this box a moment ago (unique po + China #): use that one.
            if (insErr.code !== '23505' || !cnNo) throw insErr;
            const { data: other } = await supabase
              .from('inbound_parcels')
              .select('id')
              .eq('po_id', po.id)
              .ilike('china_tracking_no', cnNo)
              .limit(1)
              .maybeSingle();
            if (!other) throw insErr;
            if (!primaryParcelId) primaryParcelId = other.id;
            linkedParcelsCount += 1;
            continue;
          }
          if (!newParcelId) continue;
          if (!primaryParcelId) primaryParcelId = newParcelId;
          else if (cnNo) splitBoxesAdded += 1;
          linkedParcelsCount += 1;
          changed = true;
        }
      }

      if (primaryParcelId) {
        const { data: openPoItems } = await supabase
          .from('purchase_order_items')
          .select('id, product_id, expected_qty, received_qty')
          .eq('po_id', po.id)
          .eq('status', 'pending_receipt');

        const { data: existingItems } = await supabase
          .from('inbound_parcel_items')
          .select('po_item_id')
          .eq('parcel_id', primaryParcelId)
          .not('po_item_id', 'is', null);

        const existingSet = new Set((existingItems || []).map((i: any) => i.po_item_id));
        const toInsert = (openPoItems || [])
          .filter((it: any) => !existingSet.has(it.id) && it.product_id)
          .map((it: any) => ({
            parcel_id: primaryParcelId,
            po_item_id: it.id,
            product_id: it.product_id,
            expected_qty: Math.max(0, Math.round(Number(it.expected_qty) - Number(it.received_qty || 0))),
            received_qty: 0,
            condition: 'pending',
          }))
          .filter((r) => r.expected_qty > 0);

        if (toInsert.length > 0) {
          const { error: itemsErr } = await supabase.from('inbound_parcel_items').insert(toInsert);
          if (itemsErr) throw itemsErr;
        }
      }

      const poUpdate: Record<string, string> = {};
      if (!po.tracking_no && (phEntries[0]?.[0] || chinaNos[0])) {
        poUpdate.tracking_no = phEntries[0]?.[0] || chinaNos[0];
      }
      const nextStage = detected.stage;
      let eventStage = 'note';
      if (nextStage && isStageForward(po.tracking_stage, nextStage)) {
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
          `PDD warning: order cancelled / closed on PDD (${detected.reason || 'no status text'})`,
          actorName
        );
        if (added) cancelledCount += 1;
        continue;
      }
      if (detected.isRefunded) {
        await addPoNoteOnce(
          supabase,
          po.id,
          `PDD refund: ${String(rawOrder.statusText || 'refund on PDD').slice(0, 120)}. Tracking continues; check PDD Refund Guard.`,
          actorName
        );
      }
      if (changed) {
        const note = [
          phEntries.length ? `PH bag: ${phEntries.map(([n]) => n).join(', ')}` : '',
          chinaNos.length ? `China: ${chinaNos.join(', ')}` : '',
          rawOrder.latestEvent || rawOrder.statusText || '',
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 280);

        await addPoEventOnce(
          supabase,
          po.id,
          eventStage,
          note || 'Synced from PDD browser extension',
          actorName
        );
      }
    }
  });

  const shopeeRes =
    shopeeOrders.length > 0
      ? await syncCapturedShopeeOrders(supabase, shopeeOrders, actorName)
      : null;

  const bagRes =
    bags.length > 0
      ? await syncCapturedConsolidatedBags(supabase, bags, actorName, defaultWarehouseId)
      : null;

  const totalNewlyMissing = newlyMissingOrdersCount + (shopeeRes?.newlyMissingOrdersCount || 0);
  const { count: pendingMissingCount } = await supabase
    .from('pdd_sync_price_reviews')
    .select('id', { count: 'exact', head: true })
    .eq('kind', 'missing_order')
    .eq('status', 'pending');

  if (totalNewlyMissing > 0) {
    await notifyOwnersOfMissingPddOrders(supabase, totalNewlyMissing, actorName);
  }

  return {
    receivedCount: orders.length,
    matchedPoCount: matchedPoCount + (shopeeRes?.matchedPoCount || 0) + (bagRes?.matchedPoCount || 0),
    linkedPackagesCount: linkedPackagesCount + (shopeeRes?.linkedPackagesCount || 0) + (bagRes?.linkedPackagesCount || 0),
    linkedParcelsCount: linkedParcelsCount + (shopeeRes?.linkedParcelsCount || 0) + (bagRes?.linkedParcelsCount || 0),
    splitBoxesAdded: splitBoxesAdded + (shopeeRes?.splitBoxesAdded || 0) + (bagRes?.splitBoxesAdded || 0),
    statusUpdatedCount: statusUpdatedCount + (shopeeRes?.statusUpdatedCount || 0) + (bagRes?.statusUpdatedCount || 0),
    deliveredCount: deliveredCount + (shopeeRes?.deliveredCount || 0) + (bagRes?.deliveredCount || 0),
    cancelledCount: cancelledCount + (shopeeRes?.cancelledCount || 0),
    autoLearnedLinksCount: autoLearnedLinksCount + (shopeeRes?.autoLearnedLinksCount || 0),
    autoFilledPricesCount: autoFilledPricesCount + (shopeeRes?.autoFilledPricesCount || 0),
    priceReviewsQueued: priceReviewsQueued + (shopeeRes?.priceReviewsQueued || 0),
    unmatchedProductsQueued: unmatchedProductsQueued + (shopeeRes?.unmatchedProductsQueued || 0),
    newlyMissingOrdersCount: totalNewlyMissing,
    pendingMissingOrdersTotal: pendingMissingCount || 0,
    consolidatedBagsMatched: bagRes?.consolidatedBagsMatched || 0,
    fxRate: resolvedFxRate,
    unmatchedOrders: [...unmatchedOrders, ...(shopeeRes?.unmatchedOrders || [])],
  };
}
