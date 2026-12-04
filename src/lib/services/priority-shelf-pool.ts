import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages, layawayItemsPaid } from './procurement-demand-service';
import { getShelfCoverage, type ShelfCoverage, type ShelfPoolIssue, type ShelfPoolLine } from './priority-shelf-service';
import { getDeferredPicks } from './shipping/pick-skip-service';
import { inChunks, openOsOrderIds, sendTodayOrderIds, urgentOrderIds } from './priority-list-helpers';
import { PRIORITY_RULES, shipsBeforePaid } from '@/lib/priority/priority-rules';

/**
 * Which open orders are on the Priority List, and who counts as paid. Shared by
 * the Priority List and the Order Detail page so both share the shelf out over
 * the same orders (paid first, then oldest).
 */

export interface PriorityPaymentFields {
  id: string;
  payment_method: string | null;
  total_amount: number | null;
  subtotal: number | null;
  total_discount: number | null;
  amount_paid: number | null;
  balance_due: number | null;
}

export function priorityOrderFlags(markedIds: Set<string>, urgentIds: Set<string>) {
  // A lay-away with only insurance or shipping fee left counts as paid (owner
  // rule 2026-11-04, same as Need to Buy). Found 2026-11-09: #31FDD36, #5F16CF5
  // and #E5478FD sat in "Prep now" over ₱31-₱106 of insurance.
  const itemsPaid = (o: PriorityPaymentFields) => o.payment_method === 'Lay-away' && layawayItemsPaid(o);
  const isFullyPaid = (o: PriorityPaymentFields) => Number(o.balance_due || 0) < 1 || itemsPaid(o);
  const isPrep = (o: PriorityPaymentFields) =>
    o.payment_method === 'Lay-away' && !isFullyPaid(o) &&
    Number(o.total_amount) > 0 && Number(o.amount_paid || 0) / Number(o.total_amount) >= PRIORITY_RULES.prepPaidRatio;
  // Anything sales marked "send today" or "urgent" is on the list even if it still owes.
  const listed = (o: PriorityPaymentFields) =>
    isFullyPaid(o) || shipsBeforePaid(o.payment_method) || isPrep(o) || markedIds.has(o.id) || urgentIds.has(o.id);
  return { itemsPaid, isFullyPaid, isPrep, listed };
}

/**
 * The Priority List's orders: listed ones, plus lay-aways still being paid off
 * that have an OS item (sales decides early instead of at the last payment).
 */
export async function priorityEligibleOrders<T extends PriorityPaymentFields>(
  supabase: SupabaseClient,
  orders: T[],
  listed: (o: T) => boolean
): Promise<T[]> {
  const osLayawayIds = await openOsOrderIds(supabase,
    orders.filter((o) => o.payment_method === 'Lay-away' && !listed(o)).map((o) => o.id));
  return orders.filter((o) => listed(o) || osLayawayIds.has(o.id));
}

/** Statuses that take shelf pieces (priority-shelf-service POOL_STATUSES + Picked (with issue)). */
const SHELF_POOL_STATUSES = ['Pending Payment', 'Processing', 'Waiting for Stock', 'Picked (with issue)'];
const POOL_COLUMNS = 'id, status, payment_method, total_amount, subtotal, total_discount, amount_paid, balance_due, order_date, created_at';

interface PoolOrderRow extends PriorityPaymentFields {
  status: string;
  order_date: string | null;
  created_at: string;
}

/**
 * The shelf shared out over the whole Priority List pool, without the rest of
 * the list (Order Detail: about a second instead of the full list). Same
 * orders, same rules, so it matches the Priority List.
 */
export async function loadShelfPoolCoverage(supabase: SupabaseClient, now = new Date()): Promise<ShelfCoverage> {
  const [orders, markedIds, urgentIds, deferred] = await Promise.all([
    fetchAllPages<PoolOrderRow>((f, t) =>
      supabase.from('orders').select(POOL_COLUMNS).in('status', SHELF_POOL_STATUSES).order('id').range(f, t) as unknown as PromiseLike<{ data: PoolOrderRow[] | null; error: unknown }>),
    sendTodayOrderIds(supabase, now),
    urgentOrderIds(supabase),
    getDeferredPicks(supabase),
  ]);
  const flags = priorityOrderFlags(markedIds, urgentIds);
  const eligible = await priorityEligibleOrders(supabase, orders, flags.listed);
  const ids = eligible.map((o) => o.id);
  const pwiIds = eligible.filter((o) => o.status === 'Picked (with issue)').map((o) => o.id);

  const [lines, issues] = await Promise.all([
    inChunks(ids, (c) => fetchAllPages<ShelfPoolLine>((f, t) =>
      supabase.from('order_items').select('order_id, product_id, quantity, is_packed, products(name, variant_name, shelf_stock, stock_level, assembly_recipe)')
        .in('order_id', c).order('id').range(f, t) as unknown as PromiseLike<{ data: ShelfPoolLine[] | null; error: unknown }>)),
    inChunks(pwiIds, (c) => fetchAllPages<ShelfPoolIssue>((f, t) =>
      supabase.from('order_issues').select('order_id, product_id, status, out_of_stock_qty')
        .eq('issue_type', 'order').eq('status', 'open').in('order_id', c).order('id').range(f, t))),
  ]);

  return getShelfCoverage(supabase,
    eligible.map((o) => ({
      id: o.id,
      status: o.status,
      paid: flags.isFullyPaid(o),
      orderDate: o.order_date || o.created_at,
      pickDeferred: deferred.has(o.id),
    })),
    lines, issues, { withIncoming: false });
}
