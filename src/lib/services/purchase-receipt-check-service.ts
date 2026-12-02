import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  SnapReceiptCounterCheckItem,
  SnapReceiptDaysOption,
  SnapReceiptPhotoSigned,
} from '@/types';
import { RECEIPT_BUCKET } from './purchase-receipt-service';
import {
  buildReceiptCounterCheckLines,
  chunkArray,
  summarizeLines,
  type RawMovementRow,
  type RawPoItemRow,
  type RawReceiptLineRow,
} from './purchase-receipt-check-helpers';

type RawReceiptRow = {
  id: string;
  created_at: string;
  created_by_name: string | null;
  supplier_id: string | null;
  checked_at: string | null;
  checked_by_name: string | null;
  check_note: string | null;
  suppliers: { name: string | null } | null;
  purchase_receipt_photos: { id: string; status: string; error: string | null }[] | null;
  purchase_receipt_lines: RawReceiptLineRow[] | null;
};

/**
 * Loads snapped receipts with line-by-line Bought vs. Received comparison.
 * Handles parent -> child variant splits (2 levels), multi-line same-product POs
 * without double-counting, and cancelled PO short-delivery fallback movements.
 */
export async function listReceiptsForCounterCheck(
  supabase: SupabaseClient,
  days: SnapReceiptDaysOption = '14',
): Promise<SnapReceiptCounterCheckItem[]> {
  let query = supabase
    .from('purchase_receipts')
    .select(`
      id, created_at, created_by_name, supplier_id, checked_at, checked_by_name, check_note,
      suppliers(name),
      purchase_receipt_photos(id, status, error),
      purchase_receipt_lines(
        id, photo_id, created_at, raw_text, description, code, qty, unit_cost,
        status, product_id, po_id, matched_by, resolved_by_name, resolved_at,
        products(id, name, variant_name)
      )
    `)
    .order('created_at', { ascending: false });

  if (days !== 'all') {
    const numDays = Math.max(1, Number(days) || 14);
    const since = new Date(Date.now() - numDays * 86400000).toISOString();
    query = query.gte('created_at', since);
  } else {
    query = query.limit(200);
  }

  const { data, error } = await query;
  if (error) throw error;
  const receipts = (data || []) as unknown as RawReceiptRow[];
  if (receipts.length === 0) return [];

  // 1. Batch-load PO items for all linked po_ids.
  const poIds = Array.from(
    new Set(
      receipts.flatMap((r) => (r.purchase_receipt_lines || []).map((l) => l.po_id).filter((id): id is string => !!id)),
    ),
  );
  const poItemsByPo = new Map<string, RawPoItemRow[]>();
  const allPoItemIds: string[] = [];
  const parentIdsToCheck = new Set<string>();

  for (const chunk of chunkArray(poIds, 100)) {
    const { data: pois, error: poiErr } = await supabase
      .from('purchase_order_items')
      .select('id, po_id, product_id, expected_qty, received_qty, unit_cost, status, products(id, name, variant_name, parent_id)')
      .in('po_id', chunk);
    if (poiErr) throw poiErr;
    for (const poi of (pois || []) as unknown as RawPoItemRow[]) {
      const list = poItemsByPo.get(poi.po_id) || [];
      list.push(poi);
      poItemsByPo.set(poi.po_id, list);
      allPoItemIds.push(poi.id);
      if (poi.products?.parent_id) parentIdsToCheck.add(poi.products.parent_id);
    }
  }

  // 2. Resolve 2-level parent chain for PO item products (grandparent -> parent -> leaf).
  const grandparentOfParent = new Map<string, string>();
  for (const chunk of chunkArray(Array.from(parentIdsToCheck), 200)) {
    const { data: parents, error: pErr } = await supabase
      .from('products')
      .select('id, parent_id')
      .in('id', chunk);
    if (pErr) throw pErr;
    for (const p of (parents || []) as { id: string; parent_id: string | null }[]) {
      if (p.parent_id) grandparentOfParent.set(p.id, p.parent_id);
    }
  }

  // 3. Batch-load restock movements linked to those PO items.
  const movementsByPoItem = new Map<string, RawMovementRow[]>();
  for (const chunk of chunkArray(allPoItemIds, 200)) {
    const { data: mvs, error: mvErr } = await supabase
      .from('inventory_movements')
      .select('id, product_id, po_item_id, quantity_change, timestamp, performed_by_name, reason')
      .in('po_item_id', chunk)
      .ilike('movement_type', 'restock')
      .order('timestamp', { ascending: true });
    if (mvErr) throw mvErr;
    for (const m of (mvs || []) as unknown as RawMovementRow[]) {
      if (!m.po_item_id) continue;
      const list = movementsByPoItem.get(m.po_item_id) || [];
      list.push(m);
      movementsByPoItem.set(m.po_item_id, list);
    }
  }

  const matchPoItems = (poId: string, productId: string): RawPoItemRow[] => {
    const items = poItemsByPo.get(poId) || [];
    return items.filter((poi) => {
      if (poi.product_id === productId) return true;
      const pid = poi.products?.parent_id;
      if (!pid) return false;
      if (pid === productId) return true;
      return grandparentOfParent.get(pid) === productId;
    });
  };

  // 4. Identify recorded lines whose PO item no longer exists (removed/cancelled).
  const missingProductIds = new Set<string>();
  let minReceiptMs = Infinity;
  let maxReceiptMs = -Infinity;

  for (const r of receipts) {
    const rMs = new Date(r.created_at).getTime();
    for (const l of r.purchase_receipt_lines || []) {
      if (l.status !== 'recorded' || !l.product_id) continue;
      const matched = l.po_id ? matchPoItems(l.po_id, l.product_id) : [];
      if (matched.length === 0) {
        missingProductIds.add(l.product_id);
        if (rMs < minReceiptMs) minReceiptMs = rMs;
        if (rMs > maxReceiptMs) maxReceiptMs = rMs;
      }
    }
  }

  const childIdsByRoot = new Map<string, Set<string>>();
  const fallbackMovementsByRoot = new Map<string, RawMovementRow[]>();

  if (missingProductIds.size > 0) {
    const missingRoots = Array.from(missingProductIds);
    missingRoots.forEach((id) => childIdsByRoot.set(id, new Set([id])));

    const l1ToRoot = new Map<string, string>();
    for (const chunk of chunkArray(missingRoots, 100)) {
      const { data: l1 } = await supabase.from('products').select('id, parent_id').in('parent_id', chunk);
      for (const v of (l1 || []) as { id: string; parent_id: string }[]) {
        childIdsByRoot.get(v.parent_id)?.add(v.id);
        l1ToRoot.set(v.id, v.parent_id);
      }
    }
    if (l1ToRoot.size > 0) {
      for (const chunk of chunkArray(Array.from(l1ToRoot.keys()), 100)) {
        const { data: l2 } = await supabase.from('products').select('id, parent_id').in('parent_id', chunk);
        for (const v of (l2 || []) as { id: string; parent_id: string }[]) {
          const root = l1ToRoot.get(v.parent_id);
          if (root) childIdsByRoot.get(root)?.add(v.id);
        }
      }
    }

    const allFallbackProductIds = Array.from(
      new Set(Array.from(childIdsByRoot.values()).flatMap((s) => Array.from(s))),
    );
    const windowStart = new Date(minReceiptMs - 12 * 3600000).toISOString();
    const windowEnd = new Date(maxReceiptMs + 7 * 86400000).toISOString();

    const fallbackRows: RawMovementRow[] = [];
    for (const chunk of chunkArray(allFallbackProductIds, 100)) {
      const { data: mvs } = await supabase
        .from('inventory_movements')
        .select('id, product_id, po_item_id, quantity_change, timestamp, performed_by_name, reason')
        .in('product_id', chunk)
        .ilike('movement_type', 'restock')
        .gte('timestamp', windowStart)
        .lte('timestamp', windowEnd)
        .order('timestamp', { ascending: true });
      if (mvs) fallbackRows.push(...(mvs as unknown as RawMovementRow[]));
    }

    for (const [rootId, idSet] of childIdsByRoot.entries()) {
      fallbackMovementsByRoot.set(
        rootId,
        fallbackRows.filter((m) => idSet.has(m.product_id)),
      );
    }
  }

  const fallbackPoItemIds = Array.from(
    new Set(
      Array.from(fallbackMovementsByRoot.values())
        .flat()
        .map((m) => m.po_item_id)
        .filter((id): id is string => !!id && !movementsByPoItem.has(id)),
    ),
  );
  const poIdByFallbackItem = new Map<string, string>();
  for (const chunk of chunkArray(fallbackPoItemIds, 200)) {
    const { data: pois } = await supabase.from('purchase_order_items').select('id, po_id').in('id', chunk);
    for (const p of (pois || []) as { id: string; po_id: string }[]) {
      poIdByFallbackItem.set(p.id, p.po_id);
    }
  }

  // 5. Build counter-check items.
  return receipts.map((r) => {
    const lines = buildReceiptCounterCheckLines(r.purchase_receipt_lines || [], r.created_at, {
      matchPoItems,
      movementsByPoItem,
      fallbackMovementsByRoot,
      poIdByFallbackItem,
    });

    return {
      id: r.id,
      createdAt: r.created_at,
      createdBy: r.created_by_name,
      supplierId: r.supplier_id,
      supplierName: r.suppliers?.name || null,
      checkedAt: r.checked_at,
      checkedByName: r.checked_by_name,
      checkNote: r.check_note,
      photos: (r.purchase_receipt_photos || []).map((p) => ({
        id: p.id,
        status: p.status,
        error: p.error,
      })),
      lines,
      summary: summarizeLines(lines, r.checked_at),
    };
  });
}

/** Generates short-lived (15 min) signed URLs for a receipt's private photos. */
export async function getSignedReceiptPhotos(
  supabase: SupabaseClient,
  receiptId: string,
): Promise<SnapReceiptPhotoSigned[]> {
  const { data, error } = await supabase
    .from('purchase_receipt_photos')
    .select('id, storage_path, status, error')
    .eq('receipt_id', receiptId)
    .order('created_at', { ascending: true });
  if (error) throw error;

  const photos = (data || []) as { id: string; storage_path: string; status: string; error: string | null }[];
  return Promise.all(
    photos.map(async (p) => {
      const { data: signed } = await supabase.storage.from(RECEIPT_BUCKET).createSignedUrl(p.storage_path, 900);
      return {
        id: p.id,
        status: p.status,
        error: p.error,
        signedUrl: signed?.signedUrl || null,
      };
    }),
  );
}
