import type { SupabaseClient } from '@supabase/supabase-js';
import type { Editor } from '@/lib/services/receipt-correction-service';
import { getRecentPickerCounts } from '@/lib/services/inventory/picker-shelf-guard-service';
import { getReservations } from '@/lib/services/inventory/reservation-service';
import { leafVariantsOf, splitLineOntoVariants, type VariantCount } from '@/lib/services/variant-receive-service';
import { getAdminAndInventoryLeadNames, resolveRecipientNames, fanOutStaffNotifications } from '@/lib/services/staff-message-service';
import { warehouseLabel } from '@/lib/warehouse-labels';
import {
  addUnlinkedProductToPackage,
  findOpenPoMatchesForProduct,
  logExtraUnlinkedParcel,
  receiveProductOntoOpenPo,
  receiveSplitBoxOntoBagItem,
  scanInnerParcelInPackage,
  searchBindablePos,
  searchReceivableProducts,
  signUnboxPaths,
  uploadUnboxPhoto,
} from './pdd-photo-and-po-helpers';
import type {
  InboundPackageSummary,
  UnboxBindablePo,
  UnboxManifest,
  UnboxParcel,
  UnboxParcelItem,
  UnboxWarehouseOption,
} from '@/types';

export {
  addUnlinkedProductToPackage, findOpenPoMatchesForProduct, logExtraUnlinkedParcel,
  receiveProductOntoOpenPo, receiveSplitBoxOntoBagItem, scanInnerParcelInPackage,
  searchBindablePos, searchReceivableProducts, signUnboxPaths, uploadUnboxPhoto,
};

export async function getUnboxOverview(
  supabase: SupabaseClient,
  isManagement: boolean
): Promise<{
  packages: InboundPackageSummary[];
  warehouses: UnboxWarehouseOption[];
  bindablePos: UnboxBindablePo[];
}> {
  const pkgCols =
    'id, ph_tracking_no, courier, status, warehouse_id, handoff_status, transferred_to_3c_at, transferred_to_3c_by_name, delivered_at, unboxed_at, unboxed_by_name, completed_at';
  const [
    { data: readyPkgs, error: readyErr },
    { data: recentPkgs, error: recentErr },
    { data: whRows, error: whErr },
  ] = await Promise.all([
    supabase
      .from('inbound_packages')
      .select(pkgCols)
      .eq('handoff_status', 'ready_for_3c')
      .order('completed_at', { ascending: false }),
    supabase
      .from('inbound_packages')
      .select(pkgCols)
      .order('updated_at', { ascending: false })
      .limit(60),
    supabase
      .from('warehouses')
      .select('id, code, name, is_fulfillment_hub')
      .eq('is_active', true)
      .order('is_fulfillment_hub', { ascending: false }),
  ]);

  if (readyErr) throw readyErr;
  if (recentErr) throw recentErr;
  if (whErr) throw whErr;

  const pkgMap = new Map<string, any>();
  for (const row of [...(readyPkgs || []), ...(recentPkgs || [])]) {
    if (!pkgMap.has(row.id)) pkgMap.set(row.id, row);
  }
  const pkgs = Array.from(pkgMap.values());
  const pkgIds = pkgs.map((p) => p.id);

  const { data: parcels, error: parErr } = pkgIds.length
    ? await supabase
        .from('inbound_parcels')
        .select('id, package_id, status, inbound_parcel_items(condition, received_qty, products(name, variant_name))')
        .in('package_id', pkgIds)
    : { data: [] as any[], error: null };

  if (parErr) throw parErr;

  const whCodeById = new Map<string, string>((whRows || []).map((w: any) => [w.id, w.code]));
  const statsByPkg = new Map<string, {
    parcelCount: number;
    pendingCount: number;
    verifiedCount: number;
    discrepancyCount: number;
    goodPiecesCount: number;
    handoffItems: { productName: string; variantName: string | null; qty: number }[];
  }>();
  for (const p of parcels || []) {
    const pid = p.package_id as string;
    const cur = statsByPkg.get(pid) || {
      parcelCount: 0,
      pendingCount: 0,
      verifiedCount: 0,
      discrepancyCount: 0,
      goodPiecesCount: 0,
      handoffItems: [],
    };
    cur.parcelCount += 1;
    const items = (p.inbound_parcel_items || []) as any[];
    for (const it of items) {
      const qty = Math.max(0, Number(it.received_qty || 0));
      cur.goodPiecesCount += qty;
      if (qty > 0) {
        const prod = Array.isArray(it.products) ? it.products[0] : it.products;
        cur.handoffItems.push({
          productName: prod?.name || 'Item',
          variantName: prod?.variant_name || null,
          qty,
        });
      }
      if (it.condition === 'pending') cur.pendingCount += 1;
      else if (['short', 'damaged', 'wrong_item'].includes(it.condition)) cur.discrepancyCount += 1;
      else cur.verifiedCount += 1;
    }
    statsByPkg.set(pid, cur);
  }

  const packages: InboundPackageSummary[] = (pkgs || []).map((pkg: any) => {
    const s = statsByPkg.get(pkg.id) || {
      parcelCount: 0,
      pendingCount: 0,
      verifiedCount: 0,
      discrepancyCount: 0,
      goodPiecesCount: 0,
      handoffItems: [],
    };
    return {
      id: pkg.id,
      phTrackingNo: pkg.ph_tracking_no,
      courier: pkg.courier,
      status: pkg.status,
      warehouseId: pkg.warehouse_id,
      warehouseCode: pkg.warehouse_id ? whCodeById.get(pkg.warehouse_id) || null : null,
      handoffStatus: pkg.handoff_status || 'none',
      transferredTo3cAt: pkg.transferred_to_3c_at || null,
      transferredTo3cByName: pkg.transferred_to_3c_by_name || null,
      deliveredAt: pkg.delivered_at,
      unboxedAt: pkg.unboxed_at,
      unboxedByName: pkg.unboxed_by_name,
      completedAt: pkg.completed_at,
      ...s,
    };
  });

  const warehouses: UnboxWarehouseOption[] = (whRows || []).map((w: any) => ({
    id: w.id,
    code: w.code,
    name: w.name,
    label: warehouseLabel(w.code, w.name),
    isFulfillmentHub: Boolean(w.is_fulfillment_hub),
  }));

  const bindablePos = await searchBindablePos(supabase, '', isManagement);
  return { packages, warehouses, bindablePos };
}

export async function lookupOrStartPackageUnbox(
  supabase: SupabaseClient,
  params: { trackingNo: string; warehouseId?: string | null },
  editor: Editor
): Promise<UnboxManifest> {
  const { data, error } = await supabase.rpc('lookup_or_start_package_unbox', {
    p_tracking_no: params.trackingNo,
    p_warehouse_id: params.warehouseId || null,
    p_staff_id: editor.id,
    p_staff_name: editor.name,
    p_include_confidential: editor.isManagement,
  });
  if (error) throw error;

  const raw = data as { package: any; is_new_unlinked: boolean; parcels: any[] };
  const allProductIds: string[] = [];
  const allPaths: string[] = [];
  if (raw.package?.outer_photo_path) allPaths.push(raw.package.outer_photo_path);

  for (const parcel of raw.parcels || []) {
    if (parcel.label_photo_path) allPaths.push(parcel.label_photo_path);
    for (const item of parcel.items || []) {
      if (item.product_id) allProductIds.push(item.product_id);
      for (const p of item.unbox_photo_paths || []) allPaths.push(p);
    }
  }

  const [pickerCounts, reservations, variantsMap, signedUrls, whRes] = await Promise.all([
    getRecentPickerCounts(supabase, allProductIds),
    getReservations(supabase, { productIds: allProductIds }),
    leafVariantsOf(supabase, allProductIds),
    signUnboxPaths(supabase, allPaths),
    raw.package?.warehouse_id
      ? supabase.from('warehouses').select('code').eq('id', raw.package.warehouse_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const parcels: UnboxParcel[] = (raw.parcels || []).map((p: any) => ({
    id: p.id,
    poId: p.po_id || null,
    chinaTrackingNo: p.china_tracking_no || null,
    platform: p.platform || 'Pinduoduo',
    platformOrderNo: editor.isManagement ? (p.platform_order_no || null) : null,
    supplierName: editor.isManagement ? (p.supplier_name || null) : null,
    status: p.status,
    labelPhotoPath: p.label_photo_path || null,
    labelPhotoUrl: p.label_photo_path ? (signedUrls.get(p.label_photo_path) || null) : null,
    scannedAt: p.scanned_at || null,
    isExtraUnlinked: Boolean(p.is_extra_unlinked),
    extraNotes: p.extra_notes || null,
    items: (p.items || []).map((it: any): UnboxParcelItem => {
      const blindCount = !editor.isManagement && it.condition === 'pending';
      const res = reservations.get(it.product_id);
      const firstRes = res?.orders?.[0];
      const pc = pickerCounts.get(it.product_id);
      return {
        id: it.id,
        parcelId: it.parcel_id,
        poItemId: it.po_item_id || null,
        productId: it.product_id,
        productName: it.product_name,
        variantName: it.variant_name || null,
        sku: it.sku || null,
        imageUrl: it.image_url || null,
        expectedQty: blindCount ? null : Number(it.expected_qty || 0),
        blindCount,
        receivedQty: Number(it.received_qty || 0),
        damagedQty: Number(it.damaged_qty || 0),
        wrongItemQty: Number(it.wrong_item_qty || 0),
        condition: it.condition,
        isSplitWaiting: Boolean(it.is_split_waiting),
        unboxPhotoPaths: it.unbox_photo_paths || [],
        unboxPhotoUrls: (it.unbox_photo_paths || []).map((path: string) => signedUrls.get(path) || '').filter(Boolean),
        notes: it.notes || null,
        verifiedByName: it.verified_by_name || null,
        verifiedAt: it.verified_at || null,
        unitCost: editor.isManagement && it.unit_cost !== null ? Number(it.unit_cost) : null,
        hasVariants: Boolean(it.has_variants),
        variants: variantsMap.get(it.product_id) || null,
        pickerCount: pc ? { at: pc.at, unit1: pc.unit1, byName: pc.byName } : null,
        reservedFor: firstRes ? { orderNumber: firstRes.shortId, customerName: firstRes.customerName } : null,
      };
    }),
  }));

  return {
    package: {
      id: raw.package.id,
      phTrackingNo: raw.package.ph_tracking_no,
      courier: raw.package.courier,
      status: raw.package.status,
      warehouseId: raw.package.warehouse_id || null,
      warehouseCode: whRes?.data?.code || null,
      handoffStatus: raw.package.handoff_status || 'none',
      transferredTo3cAt: raw.package.transferred_to_3c_at || null,
      transferredTo3cByName: raw.package.transferred_to_3c_by_name || null,
      outerPhotoPath: raw.package.outer_photo_path || null,
      outerPhotoUrl: raw.package.outer_photo_path ? (signedUrls.get(raw.package.outer_photo_path) || null) : null,
      deliveredAt: raw.package.delivered_at || null,
      unboxedByName: raw.package.unboxed_by_name || null,
      unboxedAt: raw.package.unboxed_at || null,
      completedAt: raw.package.completed_at || null,
      notes: raw.package.notes || null,
    },
    isNewUnlinked: Boolean(raw.is_new_unlinked),
    parcels,
  };
}

export async function bindParcelToPackage(
  supabase: SupabaseClient,
  input: { packageId: string; trackingOrOrder?: string | null; poId?: string | null; labelPhotoPath?: string | null },
  editor: Editor
) {
  const { data, error } = await supabase.rpc('bind_parcel_to_package', {
    p_package_id: input.packageId,
    p_tracking_or_order: input.trackingOrOrder || null,
    p_po_id: input.poId || null,
    p_label_photo_path: input.labelPhotoPath || null,
    p_staff_name: editor.name,
  });
  if (error) throw error;
  return data;
}

export async function reconcileParcelItem(
  supabase: SupabaseClient,
  input: {
    parcelItemId: string;
    receivedQty: number;
    damagedQty?: number;
    wrongItemQty?: number;
    isSplitWaiting?: boolean;
    photoPaths?: string[] | null;
    notes?: string | null;
    warehouseId?: string | null;
    variantCounts?: VariantCount[];
  },
  editor: Editor
) {
  if (Array.isArray(input.variantCounts) && input.variantCounts.some((v) => Number(v.qty) > 0)) {
    const { data: itemRow, error: itemErr } = await supabase
      .from('inbound_parcel_items')
      .select('id, parcel_id, po_item_id, product_id')
      .eq('id', input.parcelItemId)
      .single();
    if (itemErr || !itemRow) throw new Error('Parcel item not found');
    if (!itemRow.po_item_id) throw new Error('Cannot split variants without a linked PO item.');

    const variantsMap = await leafVariantsOf(supabase, [itemRow.product_id]);
    const allowed = variantsMap.get(itemRow.product_id);
    if (!allowed || allowed.length === 0) throw new Error('No variants found for this product.');

    const split = await splitLineOntoVariants(supabase, itemRow.po_item_id, input.variantCounts, allowed);
    const { data: createdPoItems } = await supabase
      .from('purchase_order_items')
      .select('id, product_id, expected_qty')
      .in('id', split.lines.map((l) => l.itemId));

    const results = [];
    for (const poLine of createdPoItems || []) {
      const { data: newParcelItem, error: insErr } = await supabase
        .from('inbound_parcel_items')
        .insert({
          parcel_id: itemRow.parcel_id,
          po_item_id: poLine.id,
          product_id: poLine.product_id,
          expected_qty: Math.round(Number(poLine.expected_qty) || 0),
          received_qty: 0,
          condition: 'pending',
        })
        .select('id')
        .single();
      if (insErr) throw insErr;

      const { data: rec, error: recErr } = await supabase.rpc('reconcile_parcel_item', {
        p_parcel_item_id: newParcelItem.id,
        p_received_qty: Math.round(Number(poLine.expected_qty) || 0),
        p_damaged_qty: 0,
        p_wrong_item_qty: 0,
        p_is_split_waiting: false,
        p_photo_paths: input.photoPaths || null,
        p_notes: input.notes || 'Split onto variant during PDD unbox',
        p_warehouse_id: input.warehouseId || null,
        p_staff_id: editor.id,
        p_staff_name: editor.name,
      });
      if (recErr) throw recErr;
      results.push(rec);
    }

    const remainingOnParent = Math.max(0, split.parentLine.expected - split.parentLine.received - split.parentLine.total);
    if (remainingOnParent === 0) {
      await supabase.from('inbound_parcel_items').delete().eq('id', itemRow.id);
    } else {
      await supabase.from('inbound_parcel_items').update({ expected_qty: remainingOnParent }).eq('id', itemRow.id);
    }
    return { split: true, results };
  }

  const { data, error } = await supabase.rpc('reconcile_parcel_item', {
    p_parcel_item_id: input.parcelItemId,
    p_received_qty: Math.round(Number(input.receivedQty) || 0),
    p_damaged_qty: Math.round(Number(input.damagedQty) || 0),
    p_wrong_item_qty: Math.round(Number(input.wrongItemQty) || 0),
    p_is_split_waiting: Boolean(input.isSplitWaiting),
    p_photo_paths: input.photoPaths || null,
    p_notes: input.notes || null,
    p_warehouse_id: input.warehouseId || null,
    p_staff_id: editor.id,
    p_staff_name: editor.name,
  });
  if (error) throw error;
  return data;
}

export async function completePackageUnbox(
  supabase: SupabaseClient,
  input: { packageId: string; notes?: string | null },
  editor: Editor
) {
  const { data, error } = await supabase.rpc('complete_package_unbox', {
    p_package_id: input.packageId,
    p_staff_name: editor.name,
    p_notes: input.notes || null,
  });
  if (error) throw error;

  const result = data as {
    package_id: string;
    status: string;
    missing_parcels_count: number;
    short_lines_count?: number;
    created_claim_ids: string[];
  };
  // Only when this Complete opened new claims: tapping Complete again on a bag that
  // already has claims must not ring the owners' bell again.
  if ((result.created_claim_ids || []).length > 0) {
    const recipients = resolveRecipientNames(await getAdminAndInventoryLeadNames(supabase), editor.name);
    if (recipients.length > 0) {
      await fanOutStaffNotifications(supabase, recipients, {
        senderName: editor.name,
        title: 'PDD Unbox Discrepancy Flagged',
        message: result.missing_parcels_count > 0
          ? `${result.missing_parcels_count} parcel(s) missing from PH bag — 7-day Refund Guard claim opened.`
          : 'Unbox completed with shortage/damage — check PDD Refund Guard.',
        link: '/dashboard/inventory/pdd-disputes',
      }).catch((e) => console.error('PDD unbox notification failed:', e));
    }
  }
  return result;
}

export async function transferPackage4aTo3c(
  supabase: SupabaseClient,
  packageId: string,
  editor: Editor
) {
  const { data, error } = await supabase.rpc('transfer_package_4a_to_3c', {
    p_package_id: packageId,
    p_staff_name: editor.name,
  });
  if (error) throw error;
  return data as { package_id: string; transfer_id: string | null; total_pieces: number; item_count: number };
}
