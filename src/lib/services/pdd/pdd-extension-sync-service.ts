import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import type { CapturedPddOrder, PddExtensionSyncResult } from '@/types';

function classifyOrderTrackings(order: CapturedPddOrder) {
  const phMap = new Map<string, string>();
  const chinaSet = new Set<string>();

  for (const raw of [...(order.phTrackingNos || []), ...(order.chinaTrackingNos || [])]) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const cls = classifyTrackingCode(clean);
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
  actorName: string
): Promise<PddExtensionSyncResult> {
  const { data: u1 } = await supabase.from('warehouses').select('id').eq('code', 'UNIT1').maybeSingle();
  const defaultWarehouseId = u1?.id || null;

  let matchedPoCount = 0;
  let linkedPackagesCount = 0;
  let linkedParcelsCount = 0;
  let splitBoxesAdded = 0;
  const unmatchedOrders: { platformOrderNo: string; itemTitle: string | null }[] = [];
  const seenPackages = new Set<string>();

  for (const rawOrder of orders) {
    const orderNo = String(rawOrder.platformOrderNo || '').trim();
    if (!orderNo) continue;

    const pattern = orderNo.replace(/[%_]/g, (c) => `\\${c}`);
    const { data: poRows, error: poErr } = await supabase
      .from('purchase_orders')
      .select('id, notes, tracking_no, tracking_stage, platform_order_no')
      .ilike('platform_order_no', pattern);
    if (poErr) throw poErr;

    const matchedPos = (poRows || []).filter(
      (p: any) =>
        p.notes !== 'STAFF_DRAFT' &&
        String(p.platform_order_no || '').trim().toLowerCase() === orderNo.toLowerCase()
    );

    if (matchedPos.length === 0) {
      unmatchedOrders.push({ platformOrderNo: orderNo, itemTitle: rawOrder.itemTitle || null });
      continue;
    }

    const { phEntries, chinaNos } = classifyOrderTrackings(rawOrder);
    const deliveredIso = rawOrder.isDelivered ? rawOrder.deliveredAt || new Date().toISOString() : null;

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
            status: rawOrder.isDelivered ? 'delivered' : 'in_transit',
            warehouse_id: defaultWarehouseId,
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
        if (rawOrder.isDelivered && ['in_transit', 'delivered'].includes(existingPkg.status)) {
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
      matchedPoCount += 1;
      let changed = false;

      const { data: existingParcels, error: parErr } = await supabase
        .from('inbound_parcels')
        .select('id, china_tracking_no, package_id, status')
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
          const nextPkgId = primaryPkgId || target.package_id || null;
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
          if (insErr) throw insErr;
          if (!primaryParcelId) primaryParcelId = createdParcel.id;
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
      if (rawOrder.isDelivered && po.tracking_stage !== 'delivered') {
        poUpdate.tracking_stage = 'delivered';
        poUpdate.tracking_stage_at = deliveredIso!;
        changed = true;
      }
      if (Object.keys(poUpdate).length > 0) {
        await supabase.from('purchase_orders').update(poUpdate).eq('id', po.id);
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

        await supabase.from('purchase_order_tracking_events').insert({
          po_id: po.id,
          stage: rawOrder.isDelivered ? 'delivered' : 'note',
          note: note || 'Synced from PDD browser extension',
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
    splitBoxesAdded,
    unmatchedOrders,
  };
}
