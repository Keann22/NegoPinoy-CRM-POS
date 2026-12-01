import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages, layawayItemsPaid } from './procurement-demand-service';
import { staffNotes } from './order-trail-service';
import { getOwedReplacements } from './supplier-return-service';
import { applyOwedReplacements } from '@/lib/priority/owed-replacements';
import { getShipContexts } from './order-ship-context-service';
import { getShelfShortages, shortageToMissing, type ShelfShortage } from './priority-shelf-service';
import { isPickDeferred } from '@/lib/shipping/ship-hold-rules';
import {
  PRIORITY_RULES, rankOrder, compareRows, phtDate, shipsBeforePaid,
  type PriorityOrderInput, type PriorityRow,
} from '@/lib/priority/priority-rules';
import {
  PRIORITY_EVENTS_TABLE,
  addPriorityEvent,
  groupBy,
  inChunks,
  loadBorrows,
  loadEvents,
  maxIso,
  missingItems,
  negativeStockLines,
  openOsOrderIds,
  sendTodayOrderIds,
  summarizeEvents,
  urgentOrderIds,
  type PriorityEditor,
  type PriorityEventKind,
  type PriorityIssueRow,
  type PriorityOrderLineRow,
  type PriorityPoiRow,
  type PrioritySourceRow,
  type ProductRefRow,
} from './priority-list-helpers';

export {
  PRIORITY_EVENTS_TABLE,
  addPriorityEvent,
  type PriorityEditor,
  type PriorityEventKind,
};

/**
 * Builds the order priority list: every open order the shop owes the customer
 * (fully paid, COD, installment, a nearly-paid lay-away, or a lay-away with
 * an OS item), with what is blocking it,
 * who owns the next step, and its rank. See priority-rules.ts for the rules.
 */

/** Open statuses that still need someone to act. For Pick-up = booked (done). */
const PRIORITY_STATUSES = [
  'Pending Payment', 'Processing', 'Picked', 'Picked (with issue)', 'Photo',
  'Packed', 'For Shipping', 'On-Hold', 'Waiting for Stock',
];

/** Items aren't off the shelf yet in these statuses, so negative stock may mean this order comes up short. */
const NOT_PICKED_STATUSES = ['Processing', 'Pending Payment', 'Waiting for Stock', 'On-Hold'];

/** How many of an order's latest notes the list shows. */
const RECENT_NOTES = 3;
const ORDER_COLUMNS = 'id, status, payment_method, total_amount, subtotal, total_discount, amount_paid, balance_due, order_date, created_at, packed_at, sales_person_name, notes, customers(full_name)';

interface PriorityOrderQueryRow {
  id: string;
  status: string;
  payment_method: string | null;
  total_amount: number | null;
  subtotal: number | null;
  total_discount: number | null;
  amount_paid: number | null;
  balance_due: number | null;
  order_date: string | null;
  created_at: string;
  packed_at: string | null;
  sales_person_name: string | null;
  notes: string | null;
  customers: { full_name?: string | null } | null;
}

export interface PriorityListResult {
  rows: PriorityRow[];
  generatedAt: string;
  /** False until scripts/migrations/add_order_priority_events.sql has been run. */
  eventsReady: boolean;
}

export async function getPriorityList(
  supabase: SupabaseClient,
  now = new Date(),
  opts: { onlyOrderIds?: string[] } = {}
): Promise<PriorityListResult> {
  // 1. Open orders, paginated past the 1000-row cap.
  const [orders, markedIds, urgentIds] = await Promise.all([
    opts.onlyOrderIds
      ? inChunks(opts.onlyOrderIds, (c) => fetchAllPages<PriorityOrderQueryRow>((from, to) =>
          supabase.from('orders').select(ORDER_COLUMNS).in('status', PRIORITY_STATUSES).in('id', c).order('id').range(from, to) as unknown as PromiseLike<{ data: PriorityOrderQueryRow[] | null; error: unknown }>))
      : fetchAllPages<PriorityOrderQueryRow>((from, to) =>
          supabase.from('orders').select(ORDER_COLUMNS).in('status', PRIORITY_STATUSES).order('id').range(from, to) as unknown as PromiseLike<{ data: PriorityOrderQueryRow[] | null; error: unknown }>),
    sendTodayOrderIds(supabase, now),
    urgentOrderIds(supabase),
  ]);

  // A lay-away with only insurance or shipping fee left counts as paid (owner
  // rule 2026-11-04, same as Need to Buy). Found 2026-11-09: #31FDD36, #5F16CF5
  // and #E5478FD sat in "Prep now" over ₱31-₱106 of insurance.
  const itemsPaid = (o: PriorityOrderQueryRow) => o.payment_method === 'Lay-away' && layawayItemsPaid(o);
  const isFullyPaid = (o: PriorityOrderQueryRow) => Number(o.balance_due || 0) < 1 || itemsPaid(o);
  const isPrep = (o: PriorityOrderQueryRow) =>
    o.payment_method === 'Lay-away' && !isFullyPaid(o) &&
    Number(o.total_amount) > 0 && Number(o.amount_paid || 0) / Number(o.total_amount) >= PRIORITY_RULES.prepPaidRatio;
  // Anything sales marked "send today" or "urgent" is on the list even if it still owes.
  const listed = (o: PriorityOrderQueryRow) =>
    isFullyPaid(o) || shipsBeforePaid(o.payment_method) || isPrep(o) || markedIds.has(o.id) || urgentIds.has(o.id);

  // Lay-aways still being paid off join the list while they have an OS item, so
  // sales decides (wait or remove) early instead of when the last payment lands.
  const osLayawayIds = await openOsOrderIds(supabase,
    orders.filter((o) => o.payment_method === 'Lay-away' && !listed(o)).map((o) => o.id));
  const eligible = orders.filter((o) => listed(o) || osLayawayIds.has(o.id));
  const ids = eligible.map((o) => o.id);

  // 2. Everything else, keyed by order.
  const [payments, issues, sources, events, borrows, logs, lines, shipContexts, okAnswers] = await Promise.all([
    inChunks(ids, (c) => fetchAllPages<{ order_id: string; payment_date: string | null; created_at: string }>((f, t) =>
      supabase.from('payments').select('order_id, payment_date, created_at').in('order_id', c).order('id').range(f, t))),
    inChunks(ids, (c) => fetchAllPages<PriorityIssueRow>((f, t) =>
      supabase.from('order_issues').select('order_id, product_id, status, out_of_stock_qty, created_at')
        .eq('issue_type', 'order').in('order_id', c).order('id').range(f, t))),
    inChunks(ids, (c) => fetchAllPages<PrioritySourceRow>((f, t) =>
      supabase.from('procurement_request_sources').select('order_id, purchase_order_item_id, created_at').in('order_id', c).order('id').range(f, t))),
    loadEvents(supabase, ids),
    loadBorrows(supabase, ids),
    inChunks(ids, (c) => fetchAllPages<{ order_id: string; created_at: string }>((f, t) =>
      supabase.from('order_logs').select('order_id, created_at').in('order_id', c).order('id').range(f, t))),
    inChunks(ids, (c) => fetchAllPages<PriorityOrderLineRow>((f, t) =>
      supabase.from('order_items').select('order_id, product_id, product_name, quantity, is_packed, products(name, variant_name, shelf_stock, stock_level, assembly_recipe)').in('order_id', c).order('id').range(f, t) as unknown as PromiseLike<{ data: PriorityOrderLineRow[] | null; error: unknown }>)),
    getShipContexts(supabase, ids),
    // Sales' OK to ship answers on tasks (task-answer-service.ts).
    inChunks(ids, (c) => fetchAllPages<{ order_id: string; done_by_name: string | null; done_at: string }>((f, t) =>
      supabase.from('staff_tasks').select('order_id, done_by_name, done_at').in('order_id', c)
        .eq('status', 'done').is('kind', null).like('done_note', 'OK to ship%').order('id').range(f, t))),
  ]);

  const okToShip = new Map<string, { byName: string | null; at: string }>();
  for (const a of okAnswers) {
    const prev = okToShip.get(a.order_id);
    if (!prev || prev.at < a.done_at) okToShip.set(a.order_id, { byName: a.done_by_name || null, at: a.done_at });
  }
  const lineCount = new Map<string, number>();
  lines.forEach((l) => lineCount.set(l.order_id, (lineCount.get(l.order_id) || 0) + 1));
  const linesByOrder = groupBy(lines, (l) => l.order_id);

  const poiIds = Array.from(new Set(sources.map((s) => s.purchase_order_item_id).filter((x): x is string => Boolean(x))));
  const openProductIds = Array.from(new Set(issues.filter((i) => i.status === 'open' && i.product_id).map((i) => i.product_id as string)));

  const [pois, receipts, products, owed] = await Promise.all([
    inChunks(poiIds, (c) => fetchAllPages<PriorityPoiRow>((f, t) =>
      supabase.from('purchase_order_items')
        .select('id, product_id, expected_qty, received_qty, status, created_at, purchase_orders(notes, created_at, tracking_route, tracking_stage, expected_arrival)')
        .in('id', c).order('id').range(f, t) as unknown as PromiseLike<{ data: PriorityPoiRow[] | null; error: unknown }>)),
    inChunks(poiIds, (c) => fetchAllPages<{ po_item_id: string; timestamp: string }>((f, t) =>
      supabase.from('inventory_movements').select('po_item_id, timestamp').eq('movement_type', 'RESTOCK').in('po_item_id', c).order('id').range(f, t))),
    inChunks(openProductIds, (c) => fetchAllPages<ProductRefRow>((f, t) =>
      supabase.from('products').select('id, name, variant_name').in('id', c).order('id').range(f, t))),
    getOwedReplacements(supabase, openProductIds),
  ]);

  const poiById = new Map(pois.map((p) => [p.id, p]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const receivedAt = new Map<string, string>();
  receipts.forEach((r) => receivedAt.set(r.po_item_id, maxIso(receivedAt.get(r.po_item_id) || null, r.timestamp)!));

  const lastPayment = new Map<string, string>();
  payments.forEach((p) => {
    const at = p.payment_date || p.created_at;
    if (at) lastPayment.set(p.order_id, maxIso(lastPayment.get(p.order_id) || null, at)!);
  });

  const lastActivity = new Map<string, string>();
  const touch = (orderId: string, at: string | null) => {
    if (at) lastActivity.set(orderId, maxIso(lastActivity.get(orderId) || null, at)!);
  };
  logs.forEach((l) => touch(l.order_id, l.created_at));
  payments.forEach((p) => touch(p.order_id, p.created_at));
  issues.forEach((i) => touch(i.order_id, i.created_at));
  events.rows.forEach((e) => touch(e.order_id, e.created_at));

  // Orders not picked yet: what the shelf can't cover (paid first, then oldest).
  // Skipped for the send-today pop-up (a few orders can't share out the shelf).
  const shortages = opts.onlyOrderIds ? new Map<string, ShelfShortage[]>() : await getShelfShortages(supabase,
    eligible.map((o) => ({
      id: o.id,
      status: o.status,
      paid: isFullyPaid(o),
      orderDate: o.order_date || o.created_at,
      pickDeferred: isPickDeferred(shipContexts.get(o.id)?.hold?.detail, o.status, phtDate(now)),
    })),
    lines, issues);

  const issuesByOrder = groupBy(issues, (i) => i.order_id);
  const sourcesByOrder = groupBy(sources, (s) => s.order_id);
  const eventsByOrder = groupBy(events.rows, (e) => e.order_id);
  const borrowsByOrder = groupBy(borrows, (b) => b.from_order_id);

  const rows = eligible.map((o) => {
    // COD and installments still owing are due from the day they were ordered.
    const paidAt = o.payment_method === 'COD' || (shipsBeforePaid(o.payment_method) && !isFullyPaid(o))
      ? o.order_date || o.created_at
      : isFullyPaid(o) ? maxIso(lastPayment.get(o.id) || null, o.order_date || o.created_at) : null;

    const orderIssues = issuesByOrder.get(o.id) || [];
    const osMissing = applyOwedReplacements(
      missingItems(orderIssues, sourcesByOrder.get(o.id) || [], poiById, receivedAt, productById, eventsByOrder.get(o.id) || [], borrowsByOrder.get(o.id) || [], now),
      owed,
    );
    // Shelf shortages only once the order is due (paid, COD or installment):
    // a lay-away still being paid off isn't bought for.
    const osIds = new Set(osMissing.map((m) => m.productId));
    const shelfMissing = paidAt && NOT_PICKED_STATUSES.includes(o.status)
      ? (shortages.get(o.id) || []).filter((s) => !osIds.has(s.productId)).map((s) => shortageToMissing(s, paidAt, now))
      : [];
    const missing = [...osMissing, ...shelfMissing];
    const osRounds = new Set(orderIssues.map((i) => String(i.created_at).slice(0, 16))).size;
    const { followUps, lastFollowUp, hold, sendToday, sendTodayBlock, urgent, reserved } = summarizeEvents(eventsByOrder.get(o.id) || [], now);
    const itemCount = lineCount.get(o.id) || 0;
    const mayBeOs = NOT_PICKED_STATUSES.includes(o.status)
      ? negativeStockLines(linesByOrder.get(o.id) || [], new Set(missing.map((m) => m.productId)))
      : [];
    const notes = staffNotes(o.notes);

    const input: PriorityOrderInput = {
      id: o.id,
      status: o.status,
      paymentMethod: o.payment_method,
      totalAmount: Number(o.total_amount || 0),
      amountPaid: Number(o.amount_paid || 0),
      balanceDue: Number(o.balance_due || 0),
      itemsPaid: itemsPaid(o),
      orderDate: o.order_date || o.created_at,
      packedAt: o.packed_at,
      lastActivityAt: maxIso(lastActivity.get(o.id) || null, o.packed_at),
      salesPersonName: o.sales_person_name,
      customerName: o.customers?.full_name || null,
      paidAt,
      missing,
      osRounds,
      followUps,
      lastFollowUp,
      hold,
      shipHold: shipContexts.get(o.id)?.hold || null,
      otherOpenOrders: shipContexts.get(o.id)?.others || [],
      sendToday,
      sendTodayBlock,
      urgent,
      reserved,
      okToShip: okToShip.get(o.id) || null,
      recentNotes: notes.slice(-RECENT_NOTES).reverse(),
      noteCount: notes.length,
      itemCount,
      mayBeOs,
      readyCount: Math.max(0, itemCount - missing.length),
    };
    return rankOrder(input, now);
  });

  rows.sort(compareRows);
  return { rows, generatedAt: now.toISOString(), eventsReady: events.ready };
}

/** Just the orders due to go out today (for the warehouse reminder pop-up). */
export async function getSendTodayList(supabase: SupabaseClient, now = new Date()): Promise<PriorityRow[]> {
  const ids = Array.from(await sendTodayOrderIds(supabase, now));
  if (ids.length === 0) return [];
  const { rows } = await getPriorityList(supabase, now, { onlyOrderIds: ids });
  return rows.filter((r) => r.group === 'send_today');
}
