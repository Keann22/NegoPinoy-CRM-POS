import type { SupabaseClient } from '@supabase/supabase-js';
import { getProductsWithPendingDelivery, getShelfForProducts, syncUnit2AfterPick } from './picker-shelf-guard-service';
import { getReservations } from './reservation-service';
import { classifyInContext, loadOrderContext } from './picker-product-lookup-service';
import { sameExpected } from '@/lib/inventory/pick-eligibility';
import type { PickFinishRequest, PickFinishResult } from '@/types/picker-by-product.types';

/*
 * The Finish tap on Picker → Find by product (owner, 2026-12-12).
 * Same shelf rules as the Picker's Found (docs/BUSINESS_WORKFLOW.md, "Picking when the
 * shelf says there's not enough"):
 *   - shelf short → blind 3C count first (a waiting delivery is asked about first);
 *   - pieces reserved for a replacement → blocked unless an owner gave them (logged);
 * then public.picker_finish_order does the pick in one transaction and refuses it if the
 * order changed since the list was loaded.
 */

const CHANGED_PREFIX = 'ORDER_CHANGED:';

export async function finishOrderFromPhone(
  supabase: SupabaseClient,
  req: PickFinishRequest,
  caller: { name: string; isManagement: boolean }
): Promise<PickFinishResult> {
  const { orderId, productId } = req;
  const ctx = await loadOrderContext(supabase, [orderId]);
  const r = classifyInContext(ctx, orderId, productId);
  if (!r || r.kind !== 'finish_now' || !r.expected) {
    return { kind: 'changed', message: r?.reason ? `Can't finish from here: ${r.reason}.` : 'This order no longer needs this item. Refresh the list.' };
  }
  if (!sameExpected(r.expected, req.expected)) {
    return { kind: 'changed', message: 'This order changed since the list loaded. Refresh and check it again.' };
  }

  const needed = r.need;
  const [shelf, pending, reserved] = await Promise.all([
    getShelfForProducts(supabase, [productId]),
    getProductsWithPendingDelivery(supabase, [productId]),
    getReservations(supabase, { productIds: [productId], excludeOrderId: orderId }),
  ]);
  const info = shelf[productId];
  if (info) {
    if (info.unallocated < needed) {
      if (req.afterCount) return { kind: 'short', needed, counted: info.unallocated };
      return { kind: 'needs_count', needed, unit2: info.unit2, deliveryWaiting: pending.has(productId) };
    }
    const res = reserved.get(productId);
    const released = req.reservedReleased && caller.isManagement;
    if (res && !released && info.unallocated - res.qty < needed) {
      return { kind: 'reserved', needed, free: Math.max(0, info.unallocated - res.qty), orders: res.orders };
    }
  }

  const { data, error } = await supabase.rpc('picker_finish_order', {
    p_order_id: orderId,
    p_product_id: productId,
    p_expected_status: r.expected.status,
    p_expected_line_ids: r.expected.lineIds,
    p_expected_qty: r.expected.qty,
    p_expected_issue_ids: r.expected.issueIds,
    p_actor: caller.name,
  });
  if (error) {
    const msg = String(error.message || '');
    if (msg.includes(CHANGED_PREFIX)) {
      return { kind: 'changed', message: `Not saved: ${msg.split(CHANGED_PREFIX)[1].trim()}. Refresh and check the order.` };
    }
    throw error;
  }

  // Pieces taken from 4A lower its number too (4A can't hold more than the whole shelf).
  await syncUnit2AfterPick(supabase, [productId], orderId, caller.name).catch((e) => console.error('4A sync after phone pick failed:', e));
  return { kind: 'done', orderId, orderNo: orderId.slice(0, 7).toUpperCase(), needsPrint: !(data as { is_printed?: boolean } | null)?.is_printed };
}

/** The form of an order finished on a phone was printed (first print, not a reprint). */
export async function markFormsPrinted(supabase: SupabaseClient, orderIds: string[]): Promise<number> {
  const ids = Array.from(new Set(orderIds.filter(Boolean))).slice(0, 50);
  if (ids.length === 0) return 0;
  const { data, error } = await supabase.from('orders').update({ is_printed: true }).in('id', ids).select('id');
  if (error) throw error;
  return data?.length || 0;
}
