import type { SupabaseClient } from '@supabase/supabase-js';
import type { Editor } from '@/lib/services/receipt-correction-service';
import type {
  InnerBoxScanResult,
  UnboxBindablePo,
  UnboxOpenPoMatch,
  UnboxSearchProduct,
} from '@/types';

import { loadBoxCandidates, logBoxScan, matchScannedCode, normalizeBoxCode } from './pdd-box-code-matcher';

const BUCKET = 'unboxing-proofs';

export async function signUnboxPaths(supabase: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(paths.filter(Boolean)));
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(unique, 3600);
  if (error || !data) return map;
  for (const row of data) {
    if (row.path && row.signedUrl) map.set(row.path, row.signedUrl);
  }
  return map;
}

export async function uploadUnboxPhoto(
  supabase: SupabaseClient,
  input: { base64: string; folder: string; fileName?: string }
): Promise<{ path: string; signedUrl: string | null }> {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(input.base64.trim());
  const contentType = match ? match[1] : 'image/jpeg';
  const rawBase64 = match ? match[2] : input.base64.trim();
  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > 6 * 1024 * 1024) {
    throw new Error('Photo must be between 1 byte and 6 MB.');
  }
  const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
  const safeFolder = input.folder.replace(/[^a-zA-Z0-9_-]/g, '') || 'general';
  const path = `${safeFolder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const { error } = await supabase.storage.from(BUCKET).upload(path, buffer, { contentType, upsert: false });
  if (error) throw error;

  const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  return { path, signedUrl: signed?.signedUrl || null };
}

export async function searchBindablePos(
  supabase: SupabaseClient,
  query: string,
  isManagement: boolean
): Promise<UnboxBindablePo[]> {
  const { data: openItems, error } = await supabase
    .from('purchase_order_items')
    .select(`
      po_id, expected_qty, received_qty,
      products(name, variant_name),
      suppliers(name),
      purchase_orders!inner(id, created_at, notes, tracking_route, tracking_no, platform_order_no)
    `)
    .eq('status', 'pending_receipt')
    .in('purchase_orders.tracking_route', ['china_import', 'local'])
    .order('created_at', { ascending: false })
    .limit(250);

  if (error) throw error;

  const q = query.trim().toLowerCase();
  const byPo = new Map<string, UnboxBindablePo & { names: string[] }>();

  for (const row of openItems || []) {
    const po: any = Array.isArray(row.purchase_orders) ? row.purchase_orders[0] : row.purchase_orders;
    if (!po || po.notes === 'STAFF_DRAFT') continue;
    const rem = Math.max(0, Number(row.expected_qty) - Number(row.received_qty || 0));
    if (rem <= 0) continue;

    const prod: any = Array.isArray(row.products) ? row.products[0] : row.products;
    const sup: any = Array.isArray(row.suppliers) ? row.suppliers[0] : row.suppliers;
    const prodLabel = prod?.variant_name && !String(prod?.name || '').includes(prod.variant_name)
      ? `${prod?.name} [${prod.variant_name}]`
      : prod?.name || 'Item';

    const cur: UnboxBindablePo & { names: string[] } = byPo.get(po.id) || {
      poId: po.id,
      createdAt: po.created_at,
      platform: po.tracking_route === 'local' ? 'Shopee' : 'Pinduoduo',
      trackingNo: po.tracking_no || null,
      platformOrderNo: isManagement ? (po.platform_order_no || null) : null,
      supplierName: isManagement ? (sup?.name || null) : null,
      itemsSummary: '',
      openQty: 0,
      names: [],
    };
    cur.openQty += rem;
    cur.names.push(`${prodLabel} ×${rem}`);
    byPo.set(po.id, cur);
  }

  return Array.from(byPo.values())
    .map((p) => ({
      poId: p.poId,
      createdAt: p.createdAt,
      platform: p.platform,
      trackingNo: p.trackingNo,
      platformOrderNo: p.platformOrderNo,
      supplierName: p.supplierName,
      itemsSummary: p.names.slice(0, 3).join(', ') + (p.names.length > 3 ? ` +${p.names.length - 3} more` : ''),
      openQty: p.openQty,
    }))
    .filter((p) => {
      if (!q) return true;
      return (
        p.itemsSummary.toLowerCase().includes(q) ||
        (p.trackingNo || '').toLowerCase().includes(q) ||
        (isManagement && (p.platformOrderNo || '').toLowerCase().includes(q))
      );
    })
    .slice(0, 30);
}

async function callScanInnerRpc(
  supabase: SupabaseClient,
  packageId: string,
  code: string,
  staffName: string | null
): Promise<InnerBoxScanResult> {
  const { data, error } = await supabase.rpc('scan_inner_parcel_in_package', {
    p_package_id: packageId,
    p_china_tracking_no: code,
    p_staff_name: staffName,
  });
  if (error) throw error;
  const row = data as {
    outcome: 'in_bag' | 'auto_bound' | 'not_found';
    parcel_id: string | null;
    po_id: string | null;
    china_tracking_no: string;
  };
  return {
    outcome: row.outcome,
    parcelId: row.parcel_id || null,
    poId: row.po_id || null,
    chinaTrackingNo: row.china_tracking_no,
  };
}

/**
 * Inner China box scan. When the exact code isn't known, the camera may have
 * misread the barcode: try the one known box number it can only mean.
 */
export async function scanInnerParcelInPackage(
  supabase: SupabaseClient,
  input: { packageId: string; chinaTrackingNo: string; source?: 'inner_scan' | 'sticker' },
  editor: Editor
): Promise<InnerBoxScanResult> {
  const scanned = input.chinaTrackingNo.trim();
  let result = await callScanInnerRpc(supabase, input.packageId, scanned, editor.name);
  let matchedFrom: string | null = null;

  if (result.outcome === 'not_found') {
    const candidates = await loadBoxCandidates(supabase, input.packageId);
    const match = matchScannedCode(scanned, candidates);
    if (match && normalizeBoxCode(match.code) !== normalizeBoxCode(scanned)) {
      result = await callScanInnerRpc(supabase, input.packageId, match.code, editor.name);
      if (result.outcome !== 'not_found') matchedFrom = scanned;
    }
  }

  await logBoxScan(supabase, {
    packageId: input.packageId,
    scannedCode: scanned,
    matchedCode: result.outcome === 'not_found' ? null : result.chinaTrackingNo,
    outcome: result.outcome,
    source: input.source || 'inner_scan',
    staffName: editor.name,
  });
  return { ...result, matchedFrom };
}

export async function logExtraUnlinkedParcel(
  supabase: SupabaseClient,
  input: {
    packageId: string;
    chinaTrackingNo: string;
    labelPhotoPath?: string | null;
    notes?: string | null;
  },
  editor: Editor
): Promise<{ parcelId: string; chinaTrackingNo: string; isExtraUnlinked: boolean }> {
  const { data, error } = await supabase.rpc('log_extra_unlinked_parcel', {
    p_package_id: input.packageId,
    p_china_tracking_no: input.chinaTrackingNo,
    p_label_photo_path: input.labelPhotoPath || null,
    p_notes: input.notes || null,
    p_staff_name: editor.name,
  });
  if (error) throw error;
  const row = data as {
    parcel_id: string;
    china_tracking_no: string;
    is_extra_unlinked: boolean;
  };
  return {
    parcelId: row.parcel_id,
    chinaTrackingNo: row.china_tracking_no,
    isExtraUnlinked: Boolean(row.is_extra_unlinked),
  };
}

export async function searchReceivableProducts(
  supabase: SupabaseClient,
  query: string
): Promise<UnboxSearchProduct[]> {
  // Characters that break PostgREST's or=(...) filter (e.g. "rice cooker, 1.8L") are dropped.
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[,()*%\\:"']/g, ''))
    .filter(Boolean);
  let req = supabase
    .from('products')
    .select('id, name, variant_name, sku, images')
    .not('name', 'ilike', '[DELETED]%')
    .order('name', { ascending: true });

  if (tokens.length > 0) {
    const longest = [...tokens].sort((a, b) => b.length - a.length)[0];
    req = req.or(`name.ilike.%${longest}%,variant_name.ilike.%${longest}%,sku.ilike.%${longest}%`).limit(120);
  } else {
    req = req.limit(40);
  }

  const { data: rows, error } = await req;
  if (error) throw error;

  const matched = (rows || []).filter((r: any) => {
    if (tokens.length === 0) return true;
    const hay = `${r.name || ''} ${r.variant_name || ''} ${r.sku || ''}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });

  if (matched.length === 0) return [];
  const candidateIds = matched.map((r: any) => r.id);
  const { data: childRows, error: childErr } = await supabase
    .from('products')
    .select('parent_id')
    .in('parent_id', candidateIds)
    .not('name', 'ilike', '[DELETED]%');
  if (childErr) throw childErr;

  const parentIds = new Set((childRows || []).map((c: any) => c.parent_id).filter(Boolean));
  return matched
    .filter((r: any) => !parentIds.has(r.id))
    .slice(0, 25)
    .map((r: any) => ({
      id: r.id,
      name: r.name,
      variantName: r.variant_name || null,
      sku: r.sku || null,
      imageUrl: Array.isArray(r.images) && r.images[0] ? r.images[0] : null,
    }));
}

export async function addUnlinkedProductToPackage(
  supabase: SupabaseClient,
  input: {
    packageId: string;
    chinaTrackingNo?: string | null;
    productId: string;
    qty: number;
    warehouseId?: string | null;
    labelPhotoPath?: string | null;
    notes?: string | null;
  },
  editor: Editor
): Promise<{
  parcelId: string;
  parcelItemId: string;
  productId: string;
  receivedQty: number;
  chinaTrackingNo: string | null;
}> {
  const { data, error } = await supabase.rpc('add_unlinked_product_to_package', {
    p_package_id: input.packageId,
    p_china_tracking_no: input.chinaTrackingNo || null,
    p_product_id: input.productId,
    p_qty: Math.round(Number(input.qty) || 0),
    p_warehouse_id: input.warehouseId || null,
    p_label_photo_path: input.labelPhotoPath || null,
    p_notes: input.notes || null,
    p_staff_id: editor.id,
    p_staff_name: editor.name,
  });
  if (error) throw error;
  const row = data as {
    parcel_id: string;
    parcel_item_id: string;
    product_id: string;
    received_qty: number;
    china_tracking_no: string | null;
  };
  return {
    parcelId: row.parcel_id,
    parcelItemId: row.parcel_item_id,
    productId: row.product_id,
    receivedQty: Number(row.received_qty || 0),
    chinaTrackingNo: row.china_tracking_no || null,
  };
}

export async function findOpenPoMatchesForProduct(
  supabase: SupabaseClient,
  productId: string,
  excludePoItemIds: string[],
  isManagement: boolean
): Promise<UnboxOpenPoMatch[]> {
  const { data: rows, error } = await supabase
    .from('purchase_order_items')
    .select(`
      id, po_id, product_id, expected_qty, received_qty, created_at,
      purchase_orders!inner(id, created_at, notes, tracking_route, tracking_no, platform_order_no)
    `)
    .eq('status', 'pending_receipt')
    .eq('product_id', productId)
    .in('purchase_orders.tracking_route', ['china_import', 'local'])
    .order('created_at', { ascending: true })
    .limit(20);

  if (error) throw error;

  const excluded = new Set(excludePoItemIds.filter(Boolean));
  const matches: UnboxOpenPoMatch[] = [];
  for (const r of rows || []) {
    const po: any = Array.isArray(r.purchase_orders) ? r.purchase_orders[0] : r.purchase_orders;
    if (!po || po.notes === 'STAFF_DRAFT') continue;
    if (excluded.has(r.id)) continue;
    const expected = Math.round(Number(r.expected_qty || 0));
    const received = Math.round(Number(r.received_qty || 0));
    const remaining = Math.max(0, expected - received);
    if (remaining <= 0) continue;
    matches.push({
      poId: po.id,
      poItemId: r.id,
      productId: r.product_id,
      expectedQty: expected,
      receivedQty: received,
      remainingQty: remaining,
      trackingNo: po.tracking_no || null,
      platformOrderNo: isManagement ? (po.platform_order_no || null) : null,
      createdAt: po.created_at,
    });
  }
  return matches.slice(0, 5);
}

export async function receiveSplitBoxOntoBagItem(
  supabase: SupabaseClient,
  input: {
    parcelItemId: string;
    chinaTrackingNo?: string | null;
    qty: number;
    warehouseId?: string | null;
    labelPhotoPath?: string | null;
    notes?: string | null;
  },
  editor: Editor
) {
  const { data, error } = await supabase.rpc('receive_split_box_onto_bag_item', {
    p_parcel_item_id: input.parcelItemId,
    p_china_tracking_no: input.chinaTrackingNo || null,
    p_qty: Math.round(Number(input.qty) || 0),
    p_warehouse_id: input.warehouseId || null,
    p_label_photo_path: input.labelPhotoPath || null,
    p_notes: input.notes || null,
    p_staff_id: editor.id,
    p_staff_name: editor.name,
  });
  if (error) throw error;
  return data as {
    parcel_id: string;
    parcel_item_id: string;
    received_qty: number;
    expected_qty: number;
    condition: string;
    china_tracking_no: string | null;
  };
}

export async function receiveProductOntoOpenPo(
  supabase: SupabaseClient,
  input: {
    packageId: string;
    poItemId: string;
    chinaTrackingNo?: string | null;
    qty: number;
    warehouseId?: string | null;
    labelPhotoPath?: string | null;
    notes?: string | null;
  },
  editor: Editor
) {
  const { data, error } = await supabase.rpc('receive_product_onto_open_po', {
    p_package_id: input.packageId,
    p_po_item_id: input.poItemId,
    p_china_tracking_no: input.chinaTrackingNo || null,
    p_qty: Math.round(Number(input.qty) || 0),
    p_warehouse_id: input.warehouseId || null,
    p_label_photo_path: input.labelPhotoPath || null,
    p_notes: input.notes || null,
    p_staff_id: editor.id,
    p_staff_name: editor.name,
  });
  if (error) throw error;
  return data as {
    parcel_id: string;
    parcel_item_id: string;
    po_id: string;
    po_item_id: string;
    received_qty: number;
    china_tracking_no: string | null;
    condition: string;
  };
}
