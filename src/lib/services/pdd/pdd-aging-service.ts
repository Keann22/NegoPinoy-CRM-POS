import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import type { AgingRadarResponse, AgingRadarRow, AgingRadarTab, OnlinePlatform } from '@/types';

const DAY_MS = 86400000;

export async function getAgingRadar(supabase: SupabaseClient): Promise<AgingRadarResponse> {
  const { data: items, error } = await supabase
    .from('purchase_order_items')
    .select(`
      id, po_id, expected_qty, received_qty, unit_cost,
      products(name, variant_name),
      suppliers(name),
      purchase_orders!inner(id, created_at, notes, tracking_route, tracking_stage, platform_order_no, tracking_no, expected_arrival)
    `)
    .eq('status', 'pending_receipt')
    .in('purchase_orders.tracking_route', ['china_import', 'local'])
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) throw error;

  const poIds = Array.from(new Set((items || []).map((i: any) => i.po_id as string).filter(Boolean)));
  const { data: parcels } = poIds.length
    ? await supabase
        .from('inbound_parcels')
        .select('po_id, china_tracking_no, status, package_id, inbound_packages(ph_tracking_no, status)')
        .in('po_id', poIds)
    : { data: [] };

  const parcelsByPo = new Map<string, any[]>();
  for (const p of parcels || []) {
    if (!p.po_id) continue;
    const list = parcelsByPo.get(p.po_id) || [];
    list.push(p);
    parcelsByPo.set(p.po_id, list);
  }

  const now = Date.now();
  const todayPht = new Date(now + 8 * 3600000).toISOString().slice(0, 10);

  const grouped = new Map<string, {
    po: any;
    supplierName: string | null;
    names: string[];
    openQty: number;
    valuePhp: number;
  }>();

  for (const row of items || []) {
    const po: any = Array.isArray(row.purchase_orders) ? row.purchase_orders[0] : row.purchase_orders;
    if (!po || po.notes === 'STAFF_DRAFT') continue;
    const rem = Math.max(0, Number(row.expected_qty) - Number(row.received_qty || 0));
    if (rem <= 0) continue;

    const prod: any = Array.isArray(row.products) ? row.products[0] : row.products;
    const sup: any = Array.isArray(row.suppliers) ? row.suppliers[0] : row.suppliers;
    const prodLabel = prod?.variant_name && !String(prod?.name || '').includes(prod.variant_name)
      ? `${prod?.name} [${prod.variant_name}]`
      : prod?.name || 'Item';

    const cur: {
      po: any;
      supplierName: string | null;
      names: string[];
      openQty: number;
      valuePhp: number;
    } = grouped.get(po.id) || {
      po,
      supplierName: sup?.name || null,
      names: [],
      openQty: 0,
      valuePhp: 0,
    };
    if (!cur.supplierName && sup?.name) cur.supplierName = sup.name;
    cur.names.push(`${prodLabel} ×${rem}`);
    cur.openQty += rem;
    cur.valuePhp += rem * Number(row.unit_cost || 0);
    grouped.set(po.id, cur);
  }

  const rows: AgingRadarRow[] = [];
  const counts: Record<AgingRadarTab, number> = {
    all_open: 0,
    overdue_eta: 0,
    no_tracking_3d: 0,
    partial_split_waiting: 0,
    in_ph_bag_pending: 0,
    on_track: 0,
    box_missing: 0,
  };

  for (const [poId, g] of grouped.entries()) {
    const po = g.po;
    const poParcels = parcelsByPo.get(poId) || [];

    const chinaTrackingNos = Array.from(
      new Set(
        poParcels
          .map((p) => (p?.china_tracking_no ? String(p.china_tracking_no).trim() : ''))
          .filter(Boolean)
      )
    );
    const phPackages = poParcels
      .map((p) => (p?.inbound_packages ? (Array.isArray(p.inbound_packages) ? p.inbound_packages[0] : p.inbound_packages) : null))
      .filter(Boolean);
    const phTrackingNos = Array.from(
      new Set(phPackages.map((pkg: any) => (pkg?.ph_tracking_no ? String(pkg.ph_tracking_no).trim() : '')).filter(Boolean))
    );

    const daysWaiting = Math.max(0, Math.floor((now - new Date(po.created_at).getTime()) / DAY_MS));
    const hasChinaOrPoTracking = Boolean(
      chinaTrackingNos.length > 0 || (po.tracking_no && String(po.tracking_no).trim())
    );
    const hasPendingPhBag = phPackages.some((pkg: any) => pkg?.ph_tracking_no && pkg?.status !== 'completed');
    const isPartialSplit = poParcels.some((p) => p?.status === 'partial_split');
    const isOverdue = po.expected_arrival
      ? po.expected_arrival < todayPht
      : daysWaiting > (po.tracking_route === 'local' ? 7 : 30);
    const platform: OnlinePlatform = po.tracking_route === 'local' ? 'Shopee' : 'Pinduoduo';

    const poTrackIsBox = Boolean(po.tracking_no) && classifyTrackingCode(String(po.tracking_no)).kind === 'china_express';
    const boxMissing =
      platform === 'Pinduoduo' && Boolean(po.platform_order_no) && chinaTrackingNos.length === 0 && !poTrackIsBox;
    if (boxMissing) counts.box_missing += 1;

    let tab: Exclude<AgingRadarTab, 'all_open' | 'box_missing'> = 'on_track';
    if (isPartialSplit) tab = 'partial_split_waiting';
    else if (hasPendingPhBag) tab = 'in_ph_bag_pending';
    else if (isOverdue) tab = 'overdue_eta';
    else if (!hasChinaOrPoTracking && daysWaiting >= 3) tab = 'no_tracking_3d';

    counts[tab] += 1;
    counts.all_open += 1;

    rows.push({
      poId,
      platform,
      createdAt: po.created_at,
      expectedArrival: po.expected_arrival || null,
      daysWaiting,
      trackingStage: po.tracking_stage || null,
      platformOrderNo: po.platform_order_no || null,
      trackingNo: po.tracking_no || null,
      chinaTrackingNo: chinaTrackingNos[0] || null,
      phTrackingNo: phTrackingNos[0] || null,
      chinaTrackingNos,
      phTrackingNos,
      supplierName: g.supplierName,
      itemsSummary: g.names.slice(0, 3).join(', ') + (g.names.length > 3 ? ` +${g.names.length - 3} more` : ''),
      openQty: g.openQty,
      estimatedValuePhp: Math.round(g.valuePhp * 100) / 100,
      tab,
      boxMissing,
    });
  }

  rows.sort((a, b) => b.daysWaiting - a.daysWaiting);
  return { counts, rows };
}

export async function quickLinkTracking(
  supabase: SupabaseClient,
  input: {
    poIds: string[];
    phTrackingNo?: string | null;
    chinaTrackingNo?: string | null;
    platformOrderNo?: string | null;
    courier?: string | null;
  },
  actorName: string
) {
  const poIds = Array.from(new Set((input.poIds || []).filter(Boolean)));
  if (poIds.length === 0) throw new Error('Select at least one purchase order.');

  const phRaw = (input.phTrackingNo || '').trim();
  const cnRaw = (input.chinaTrackingNo || '').trim();
  const orderRaw = (input.platformOrderNo || '').trim();
  if (!phRaw && !cnRaw && !orderRaw) {
    throw new Error('Enter a PH waybill, China tracking #, or PDD order #.');
  }

  let packageId: string | null = null;
  if (phRaw) {
    const cls = classifyTrackingCode(phRaw);
    const { data: u1 } = await supabase.from('warehouses').select('id').eq('code', 'UNIT1').maybeSingle();
    const { data: pkg, error: pkgErr } = await supabase
      .from('inbound_packages')
      .upsert(
        {
          ph_tracking_no: cls.normalized || phRaw,
          courier: input.courier || cls.courier || 'J&T Express',
          warehouse_id: u1?.id || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'ph_tracking_no' }
      )
      .select('id')
      .single();
    if (pkgErr) throw pkgErr;
    packageId = pkg.id;
  }

  for (const poId of poIds) {
    const { data: po } = await supabase
      .from('purchase_orders')
      .select('id, tracking_no, platform_order_no')
      .eq('id', poId)
      .single();
    if (!po) continue;

    // Never overwrite existing PO fields; only fill when blank.
    const poUpdate: Record<string, string> = {};
    if (!po.tracking_no && (phRaw || cnRaw)) poUpdate.tracking_no = phRaw || cnRaw;
    if (!po.platform_order_no && orderRaw) poUpdate.platform_order_no = orderRaw;
    if (Object.keys(poUpdate).length > 0) {
      await supabase.from('purchase_orders').update(poUpdate).eq('id', poId);
    }

    const { data: existingParcel } = await supabase
      .from('inbound_parcels')
      .select('id, china_tracking_no, platform_order_no, package_id')
      .eq('po_id', poId)
      .maybeSingle();

    let parcelId = existingParcel?.id || null;
    if (!parcelId) {
      const { data: firstItem } = await supabase
        .from('purchase_order_items')
        .select('supplier_id')
        .eq('po_id', poId)
        .not('supplier_id', 'is', null)
        .limit(1)
        .maybeSingle();

      const { data: created, error: cErr } = await supabase
        .from('inbound_parcels')
        .insert({
          po_id: poId,
          supplier_id: firstItem?.supplier_id || null,
          china_tracking_no: cnRaw || null,
          platform_order_no: orderRaw || po.platform_order_no || null,
          package_id: packageId,
          status: packageId ? 'in_bag' : 'expected',
        })
        .select('id')
        .single();
      if (cErr) throw cErr;
      parcelId = created.id;

      const { data: openPoItems } = await supabase
        .from('purchase_order_items')
        .select('id, product_id, expected_qty, received_qty')
        .eq('po_id', poId)
        .eq('status', 'pending_receipt');

      const toInsert = (openPoItems || [])
        .map((it: any) => ({
          parcel_id: parcelId,
          po_item_id: it.id,
          product_id: it.product_id,
          expected_qty: Math.max(0, Math.round(Number(it.expected_qty) - Number(it.received_qty || 0))),
          received_qty: 0,
          condition: 'pending',
        }))
        .filter((r) => r.expected_qty > 0 && r.product_id);

      if (toInsert.length > 0) {
        await supabase.from('inbound_parcel_items').insert(toInsert);
      }
    } else {
      await supabase
        .from('inbound_parcels')
        .update({
          china_tracking_no: cnRaw || existingParcel?.china_tracking_no || null,
          platform_order_no: orderRaw || existingParcel?.platform_order_no || null,
          package_id: packageId || existingParcel?.package_id || null,
          status: packageId ? 'in_bag' : undefined,
          updated_at: new Date().toISOString(),
        })
        .eq('id', parcelId);
    }

    await supabase.from('purchase_order_tracking_events').insert({
      po_id: poId,
      stage: 'note',
      note: [phRaw ? `PH bag: ${phRaw}` : '', cnRaw ? `China: ${cnRaw}` : '', orderRaw ? `Order: ${orderRaw}` : '']
        .filter(Boolean)
        .join(' · '),
      created_by_name: actorName,
    });
  }

  return { linkedCount: poIds.length, packageId };
}
