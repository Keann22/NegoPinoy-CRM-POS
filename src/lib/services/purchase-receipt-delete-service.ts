import type { SupabaseClient } from '@supabase/supabase-js';
import { RECEIPT_BUCKET } from './purchase-receipt-service';
import { PoItemConflictError, productFamilyIds, returnItemToStaffRequests } from './receipt-line-reopen-helpers';

const ACTIVE_READING_WINDOW_MS = 120_000;
const CONFLICT_MSG = 'Stock on this receipt was just received or updated. Refresh the page and try again.';

export function isActiveReadingPhoto(
  photo: { status?: string | null; created_at?: string | null },
  nowMs = Date.now(),
): boolean {
  if (photo.status !== 'reading' || !photo.created_at) return false;
  const createdMs = new Date(photo.created_at).getTime();
  return Number.isFinite(createdMs) && nowMs - createdMs < ACTIVE_READING_WINDOW_MS;
}

function isInvalidUuidError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: string }).code === '22P02');
}

function applyUnreceivedGuard<T extends { eq: (col: string, val: unknown) => T; is: (col: string, val: null) => T }>(
  query: T,
  item: { id: string; received_qty: number | string | null },
): T {
  const guarded = query.eq('id', item.id).eq('status', 'pending_receipt');
  return item.received_qty == null ? guarded.is('received_qty', null) : guarded.eq('received_qty', item.received_qty);
}

export class ReceiptDeleteError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ReceiptDeleteError';
    this.status = status;
  }
}

export type DeleteReceiptResult = {
  deletedReceipt: boolean;
  deletedPhotos: number;
  deletedLines: number;
  deletedPoItems: number;
  restoredStaffRequests: number;
};

type TargetPhotoRow = {
  id: string;
  receipt_id: string;
  storage_path: string | null;
  status?: string | null;
  created_at?: string | null;
};

type TargetLineRow = {
  id: string;
  photo_id: string | null;
  status: string;
  product_id: string | null;
  po_id: string | null;
  qty: number | string;
};

type PoItemRow = {
  id: string;
  po_id: string;
  product_id: string;
  expected_qty: number | string | null;
  received_qty: number | string | null;
  manual_qty: number | string | null;
  status: string | null;
  products: { parent_id: string | null } | null;
};

export type BlockerInput = {
  linkedPoItems: Pick<PoItemRow, 'id' | 'product_id' | 'received_qty' | 'status'>[];
  movementPoItemIds: Set<string>;
  hasSiblingLines: boolean;
  hasVariantSplits: boolean;
  hasPartialShortRemoval: boolean;
};

/**
 * Pure check deciding whether a receipt line group can be deleted safely.
 * Returns a human-readable error message when blocked, or `null` if safe.
 */
export function findReceiptDeleteBlocker({
  linkedPoItems,
  movementPoItemIds,
  hasSiblingLines,
  hasVariantSplits,
  hasPartialShortRemoval,
}: BlockerInput): string | null {
  if (linkedPoItems.length === 0) {
    return hasPartialShortRemoval
      ? 'Cannot delete — part of this receipt was already received before removal.'
      : null;
  }

  const totalReceived = linkedPoItems.reduce((sum, item) => sum + Math.max(0, Number(item.received_qty) || 0), 0);
  if (totalReceived > 0) {
    return `Cannot delete — stock has already been received (${totalReceived} pcs). Adjust or return the stock first.`;
  }

  if (linkedPoItems.some((item) => item.status === 'received')) {
    return 'Cannot delete — a line on this receipt was already received or closed short.';
  }

  if (linkedPoItems.some((item) => movementPoItemIds.has(item.id))) {
    return 'Cannot delete — inventory movements already exist for this receipt.';
  }

  if (hasSiblingLines && hasVariantSplits) {
    return 'Cannot delete — another photo on this receipt shares a variant split for this item.';
  }

  return null;
}

type GroupPlan = {
  poId: string;
  productId: string;
  direct: PoItemRow | null;
  linked: PoItemRow[];
  siblingQty: number;
  hasSiblingLines: boolean;
};

async function deleteTargetReceiptScope(
  supabase: SupabaseClient,
  { receiptId, photoId }: { receiptId: string; photoId?: string },
): Promise<DeleteReceiptResult> {
  const { data: receipt, error: rErr } = await supabase
    .from('purchase_receipts')
    .select('id, created_at')
    .eq('id', receiptId)
    .maybeSingle();
  if (rErr) {
    if (isInvalidUuidError(rErr)) throw new ReceiptDeleteError('Invalid receipt ID.', 400);
    throw rErr;
  }
  if (!receipt) {
    throw new ReceiptDeleteError('Receipt not found.', 404);
  }

  let photosQuery = supabase
    .from('purchase_receipt_photos')
    .select('id, receipt_id, storage_path, status, created_at')
    .eq('receipt_id', receiptId);
  if (photoId) photosQuery = photosQuery.eq('id', photoId);
  const { data: rawPhotos, error: phErr } = await photosQuery;
  if (phErr) throw phErr;
  const targetPhotos = (rawPhotos || []) as TargetPhotoRow[];
  if (photoId && targetPhotos.length === 0) {
    throw new ReceiptDeleteError('Receipt photo not found.', 404);
  }
  if (targetPhotos.some((p) => isActiveReadingPhoto(p))) {
    throw new ReceiptDeleteError('A photo on this receipt is still being read. Wait a few seconds and try again.', 409);
  }

  let linesQuery = supabase
    .from('purchase_receipt_lines')
    .select('id, photo_id, status, product_id, po_id, qty')
    .eq('receipt_id', receiptId);
  if (photoId) linesQuery = linesQuery.eq('photo_id', photoId);
  const { data: rawLines, error: lnErr } = await linesQuery;
  if (lnErr) throw lnErr;
  const targetLines = (rawLines || []) as TargetLineRow[];
  const targetLineIds = new Set(targetLines.map((l) => l.id));

  // Phase 1: Read & validate ALL target recorded lines before mutating anything.
  const groupKeys = new Map<string, { poId: string; productId: string }>();
  for (const l of targetLines) {
    if (l.status === 'recorded' && l.po_id && l.product_id) {
      const k = `${l.po_id}::${l.product_id}`;
      if (!groupKeys.has(k)) groupKeys.set(k, { poId: l.po_id, productId: l.product_id });
    }
  }

  const poIds = Array.from(new Set(Array.from(groupKeys.values()).map((g) => g.poId)));
  const poItemsByPo = new Map<string, PoItemRow[]>();
  const grandparentMap = new Map<string, string>();
  const allPoItemIds: string[] = [];

  if (poIds.length > 0) {
    const { data: rawPois, error: poiErr } = await supabase
      .from('purchase_order_items')
      .select('id, po_id, product_id, expected_qty, received_qty, manual_qty, status, products(parent_id)')
      .in('po_id', poIds);
    if (poiErr) throw poiErr;
    const allPois = (rawPois || []) as unknown as PoItemRow[];
    const parentIds = Array.from(
      new Set(allPois.map((p) => p.products?.parent_id).filter((id): id is string => !!id)),
    );
    if (parentIds.length > 0) {
      const { data: parents, error: parErr } = await supabase.from('products').select('id, parent_id').in('id', parentIds);
      if (parErr) throw parErr;
      for (const p of (parents || []) as { id: string; parent_id: string | null }[]) {
        if (p.parent_id) grandparentMap.set(p.id, p.parent_id);
      }
    }
    for (const poi of allPois) {
      const list = poItemsByPo.get(poi.po_id) || [];
      list.push(poi);
      poItemsByPo.set(poi.po_id, list);
      allPoItemIds.push(poi.id);
    }
  }

  const movementPoItemIds = new Set<string>();
  if (allPoItemIds.length > 0) {
    const { data: mvs, error: mvErr } = await supabase
      .from('inventory_movements')
      .select('id, po_item_id')
      .in('po_item_id', allPoItemIds);
    if (mvErr) throw mvErr;
    for (const m of (mvs || []) as { id: string; po_item_id: string | null }[]) {
      if (m.po_item_id) movementPoItemIds.add(m.po_item_id);
    }
  }

  const siblingsByKey = new Map<string, number>();
  if (poIds.length > 0) {
    const { data: rawSibs, error: sibErr } = await supabase
      .from('purchase_receipt_lines')
      .select('id, po_id, product_id, qty')
      .in('po_id', poIds)
      .eq('status', 'recorded');
    if (sibErr) throw sibErr;
    for (const s of (rawSibs || []) as { id: string; po_id: string | null; product_id: string | null; qty: number | string }[]) {
      if (targetLineIds.has(s.id) || !s.po_id || !s.product_id) continue;
      const k = `${s.po_id}::${s.product_id}`;
      siblingsByKey.set(k, (siblingsByKey.get(k) || 0) + Math.max(0, Math.round(Number(s.qty) || 0)));
    }
  }

  const receiptMs = new Date(receipt.created_at).getTime();
  const plans: GroupPlan[] = [];

  for (const [k, { poId, productId }] of groupKeys.entries()) {
    const poList = poItemsByPo.get(poId) || [];
    const direct = poList.find((p) => p.product_id === productId) || null;
    const variants = poList.filter((p) => {
      const pid = p.products?.parent_id;
      return pid === productId || (pid ? grandparentMap.get(pid) === productId : false);
    });
    const linked = [...(direct ? [direct] : []), ...variants];
    const hasSiblingLines = siblingsByKey.has(k);
    const siblingQty = siblingsByKey.get(k) || 0;

    let hasPartialShortRemoval = false;
    if (linked.length === 0) {
      const family = await productFamilyIds(supabase, productId);
      const { data: partialShort, error: psErr } = await supabase
        .from('inventory_movements')
        .select('id')
        .in('product_id', family)
        .is('po_item_id', null)
        .ilike('reason', 'Short delivery%')
        .gt('quantity_change', 0)
        .gte('timestamp', new Date(receiptMs - 12 * 3600000).toISOString())
        .lte('timestamp', new Date(receiptMs + 7 * 86400000).toISOString())
        .limit(1);
      if (psErr) throw psErr;
      hasPartialShortRemoval = Boolean(partialShort && partialShort.length > 0);
    }

    const blocker = findReceiptDeleteBlocker({
      linkedPoItems: linked,
      movementPoItemIds,
      hasSiblingLines,
      hasVariantSplits: variants.length > 0,
      hasPartialShortRemoval,
    });
    if (blocker) {
      throw new ReceiptDeleteError(blocker, 409);
    }

    plans.push({ poId, productId, direct, linked, siblingQty, hasSiblingLines });
  }

  // Phase 2: Apply database updates & deletions safely.
  let deletedPoItems = 0;
  let restoredStaffRequests = 0;
  const handledPoItemIds = new Set<string>();

  for (const plan of plans) {
    if (plan.hasSiblingLines && plan.direct) {
      if (handledPoItemIds.has(plan.direct.id)) continue;
      handledPoItemIds.add(plan.direct.id);
      const nextExpected = Math.max(1, plan.siblingQty);
      const { data: updated, error: updErr } = await applyUnreceivedGuard(
        supabase.from('purchase_order_items').update({ expected_qty: nextExpected, status: 'pending_receipt' }),
        plan.direct,
      ).select('id');
      if (updErr) throw updErr;
      if (!updated || updated.length === 0) throw new ReceiptDeleteError(CONFLICT_MSG, 409);
      continue;
    }

    for (const item of plan.linked) {
      if (handledPoItemIds.has(item.id)) continue;
      handledPoItemIds.add(item.id);
      let restored = false;
      try {
        restored = await returnItemToStaffRequests(supabase, item, { requireUnreceived: true });
      } catch (err) {
        if (err instanceof PoItemConflictError) throw new ReceiptDeleteError(CONFLICT_MSG, 409);
        throw err;
      }
      if (restored) {
        restoredStaffRequests += 1;
      } else {
        const { data: deleted, error: delErr } = await applyUnreceivedGuard(
          supabase.from('purchase_order_items').delete(),
          item,
        ).select('id');
        if (delErr) throw delErr;
        if (!deleted || deleted.length === 0) throw new ReceiptDeleteError(CONFLICT_MSG, 409);
        deletedPoItems += 1;
      }
    }
  }

  // Delete snapshot lines, guarding non-recorded lines against concurrent staff matching.
  const recordedIds = targetLines.filter((l) => l.status === 'recorded').map((l) => l.id);
  const nonRecordedIds = targetLines.filter((l) => l.status !== 'recorded').map((l) => l.id);
  if (recordedIds.length > 0) {
    const { error: delRecLnErr } = await supabase.from('purchase_receipt_lines').delete().in('id', recordedIds);
    if (delRecLnErr) throw delRecLnErr;
  }
  if (nonRecordedIds.length > 0) {
    const { data: delNonRec, error: delNonRecErr } = await supabase
      .from('purchase_receipt_lines')
      .delete()
      .in('id', nonRecordedIds)
      .neq('status', 'recorded')
      .select('id');
    if (delNonRecErr) throw delNonRecErr;
    if ((delNonRec || []).length !== nonRecordedIds.length) {
      throw new ReceiptDeleteError('A line on this receipt was just matched by staff. Refresh the page and try again.', 409);
    }
  }

  let deletedReceipt = false;
  if (photoId) {
    const { error: delPhotoErr } = await supabase.from('purchase_receipt_photos').delete().eq('id', photoId);
    if (delPhotoErr) throw delPhotoErr;

    const [{ count: remPhotos, error: remPhErr }, { count: remLines, error: remLnErr }] = await Promise.all([
      supabase.from('purchase_receipt_photos').select('id', { count: 'exact', head: true }).eq('receipt_id', receiptId),
      supabase.from('purchase_receipt_lines').select('id', { count: 'exact', head: true }).eq('receipt_id', receiptId),
    ]);
    if (remPhErr) throw remPhErr;
    if (remLnErr) throw remLnErr;
    if (remPhotos === 0 && remLines === 0) {
      const { error: delRecErr } = await supabase.from('purchase_receipts').delete().eq('id', receiptId);
      if (delRecErr) throw delRecErr;
      deletedReceipt = true;
    }
  } else {
    const { count: remLines, error: remLnErr } = await supabase
      .from('purchase_receipt_lines')
      .select('id', { count: 'exact', head: true })
      .eq('receipt_id', receiptId);
    if (remLnErr) throw remLnErr;
    if (remLines !== 0) {
      throw new ReceiptDeleteError('A line on this receipt was just added or matched. Refresh the page and try again.', 409);
    }
    const { error: delPhotosErr } = await supabase.from('purchase_receipt_photos').delete().eq('receipt_id', receiptId);
    if (delPhotosErr) throw delPhotosErr;
    const { error: delRecErr } = await supabase.from('purchase_receipts').delete().eq('id', receiptId);
    if (delRecErr) throw delRecErr;
    deletedReceipt = true;
  }

  // Delete emptied purchase orders only when no items, no order_issues, and not STAFF_DRAFT.
  for (const poId of poIds) {
    const [
      { data: poRow, error: poRowErr },
      { count: remItems, error: remItemsErr },
      { count: refIssues, error: refIssuesErr },
    ] = await Promise.all([
      supabase.from('purchase_orders').select('id, notes').eq('id', poId).maybeSingle(),
      supabase.from('purchase_order_items').select('id', { count: 'exact', head: true }).eq('po_id', poId),
      supabase.from('order_issues').select('id', { count: 'exact', head: true }).eq('po_id', poId),
    ]);
    if (poRowErr || remItemsErr || refIssuesErr) {
      console.warn('Skipping empty PO cleanup due to query error:', { poId, poRowErr, remItemsErr, refIssuesErr });
      continue;
    }
    if (poRow && poRow.notes !== 'STAFF_DRAFT' && remItems === 0 && refIssues === 0) {
      const { error: delPoErr } = await supabase.from('purchase_orders').delete().eq('id', poId);
      if (delPoErr) console.warn('Could not delete emptied PO (non-fatal):', delPoErr.message);
    }
  }

  // Phase 3: Remove private Storage files (non-fatal after DB cleanup succeeds).
  const storagePaths = targetPhotos
    .map((p) => p.storage_path)
    .filter((path): path is string => typeof path === 'string' && path.trim().length > 0);
  if (storagePaths.length > 0) {
    try {
      const { error: stErr } = await supabase.storage.from(RECEIPT_BUCKET).remove(storagePaths);
      if (stErr) console.warn('Could not delete receipt photo(s) from storage (non-fatal):', stErr.message);
    } catch (stErr) {
      console.warn('Storage remove failed for receipt photo(s) (non-fatal):', stErr);
    }
  }

  return {
    deletedReceipt,
    deletedPhotos: targetPhotos.length,
    deletedLines: targetLines.length,
    deletedPoItems,
    restoredStaffRequests,
  };
}

/** Delete an entire snapped receipt, its photos/lines, and any unreceived purchase items it created. */
export async function deleteReceipt(
  supabase: SupabaseClient,
  receiptId: string,
): Promise<DeleteReceiptResult> {
  return deleteTargetReceiptScope(supabase, { receiptId });
}

/** Delete a single snapped receipt photo, its lines, and any unreceived purchase items it created. */
export async function deleteReceiptPhoto(
  supabase: SupabaseClient,
  photoId: string,
): Promise<DeleteReceiptResult & { receiptId: string }> {
  const { data: photo, error } = await supabase
    .from('purchase_receipt_photos')
    .select('id, receipt_id')
    .eq('id', photoId)
    .maybeSingle();
  if (error) {
    if (isInvalidUuidError(error)) throw new ReceiptDeleteError('Invalid photo ID.', 400);
    throw error;
  }
  if (!photo) {
    throw new ReceiptDeleteError('Receipt photo not found.', 404);
  }
  const result = await deleteTargetReceiptScope(supabase, { receiptId: photo.receipt_id, photoId });
  return { ...result, receiptId: photo.receipt_id };
}
