import type { SupabaseClient } from '@supabase/supabase-js';
import type { NewReturnPiece, ParcelOrderMatch, RtsDecisionPrompt, ShippingPayer } from '@/types/customer-returns.types';
import {
  createCustomerReturn,
  CustomerReturnError,
  getReturnableLines,
  isEscalated,
  isHoldActive,
  logEvent,
  setOrderStatus,
  shortOrder,
} from './customer-return-service';
import { pieceLabel } from './customer-return-parts';

/*
 * Courier returns (RTS) as the team works them (owner, 2026-11-03;
 * docs/BUSINESS_WORKFLOW.md "Courier returns in practice"):
 *   1. inventory staff log the parcel when it is in their hands (order # / name)
 *   2. the order's agent answers resend / cancel (pop-up or Returns page), or
 *      "asked customer, waiting for reply" (asked again after 4 hours);
 *      all sales see it after 2 hours, owners after 3 days
 *   3. staff check the pieces, then send it out again or put the OK pieces back
 */

const HOUR_MS = 3600 * 1000;
const ASK_AGAIN_HOURS = 4;
const ALL_SALES_AFTER_HOURS = 2;
const PHT_OFFSET_MS = 8 * HOUR_MS;
const WORK_START_HOUR = 9;
const WORK_END_HOUR = 18;

/** Four hours from now, moved to 9 AM PHT when that falls outside work hours. */
export function nextAskTime(now = Date.now()): string {
  const t = now + ASK_AGAIN_HOURS * HOUR_MS;
  const pht = new Date(t + PHT_OFFSET_MS);
  const h = pht.getUTCHours();
  if (h >= WORK_START_HOUR && h < WORK_END_HOUR) return new Date(t).toISOString();
  const day = new Date(Date.UTC(pht.getUTCFullYear(), pht.getUTCMonth(), pht.getUTCDate() + (h >= WORK_END_HOUR ? 1 : 0), WORK_START_HOUR));
  return new Date(day.getTime() - PHT_OFFSET_MS).toISOString();
}

async function guarded(supabase: SupabaseClient, r: any, patch: Record<string, unknown>) {
  const { data, error } = await supabase
    .from('customer_returns')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', r.id)
    .eq('updated_at', r.updated_at)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new CustomerReturnError('Someone else just changed this case. Refresh and try again.');
}

// ---------------------------------------------------------------------------
// 1. Log the parcel
// ---------------------------------------------------------------------------

/** Orders matching an order # (first characters) or a customer name. */
export async function searchOrdersForParcel(supabase: SupabaseClient, query: string): Promise<ParcelOrderMatch[]> {
  const q = query.trim().replace(/^#/, '');
  if (q.length < 3) return [];
  let orders: any[] = [];
  const select = 'id, status, order_date, created_at, tracking_number, boxes_config, customers(full_name), order_items(product_name, quantity)';
  if (/^[0-9a-f]{4,8}$/i.test(q)) {
    // Order # prefix: a uuid range (no ::text casts in PostgREST).
    const p = q.toLowerCase();
    const { data } = await supabase.from('orders').select(select)
      .gte('id', `${p.padEnd(8, '0')}-0000-0000-0000-000000000000`)
      .lte('id', `${p.padEnd(8, 'f')}-ffff-ffff-ffff-ffffffffffff`)
      .limit(10);
    orders = data || [];
  }
  if (orders.length === 0) {
    const { data: customers } = await supabase.from('customers').select('id').ilike('full_name', `%${q}%`).limit(25);
    const ids = (customers || []).map((c: any) => c.id);
    if (ids.length > 0) {
      const { data } = await supabase.from('orders').select(select)
        .in('customer_id', ids).neq('status', 'Cancelled')
        .order('created_at', { ascending: false }).limit(10);
      orders = data || [];
    }
  }
  if (orders.length === 0) return [];
  const { data: open } = await supabase.from('customer_returns').select('order_id, case_no')
    .in('order_id', orders.map((o) => o.id)).eq('status', 'open');
  const openByOrder = new Map((open || []).map((c: any) => [c.order_id, Number(c.case_no)]));
  return orders.map((o) => ({
    orderId: o.id,
    shortId: shortOrder(o.id),
    customerName: o.customers?.full_name || 'Customer',
    status: o.status,
    orderDate: o.order_date || o.created_at,
    trackingNumber: o.tracking_number || null,
    items: (o.order_items || []).map((i: any) => `${i.quantity}× ${i.product_name}`).join(', '),
    openCaseNo: openByOrder.get(o.id) ?? null,
    boxes: boxesOf(o.boxes_config).map((b) => ({ id: b.id, name: b.name, items: b.items.map((i) => `${i.qty}× ${i.name}`).join(', ') })),
  }));
}

interface OrderBox { id: string; name: string; items: { orderItemId: string; qty: number; name: string }[] }

/** The order's boxes when it shipped as more than one parcel (else none). */
function boxesOf(config: unknown): OrderBox[] {
  if (!Array.isArray(config) || config.length < 2) return [];
  return config.map((b: any, i: number) => ({
    id: String(b.id || `box-${i + 1}`),
    name: String(b.name || `Box ${i + 1}`),
    items: (Array.isArray(b.items) ? b.items : []).map((it: any) => ({ orderItemId: it.id, qty: Number(it.quantity) || 0, name: it.product_name || 'item' })),
  }));
}

const DELIVERY_STATUSES = ['Packed', 'For Shipping', 'For Pick-up', 'Shipped', 'Delivered', 'Completed', 'Payment Received (COD)'];

/**
 * Courier sync (before 2026-11-04) or an RTS case marked the whole order Returned,
 * but only one box came back: put back the status it had before.
 */
async function undoWholeOrderReturned(supabase: SupabaseClient, orderId: string, actorName: string) {
  const { data: order } = await supabase.from('orders').select('status').eq('id', orderId).single();
  if (order?.status !== 'Returned') return;
  const { data: logs } = await supabase.from('order_logs').select('status, created_at')
    .eq('order_id', orderId).order('created_at', { ascending: false }).limit(30);
  const before = (logs || []).find((l: any) => DELIVERY_STATUSES.includes(l.status))?.status || 'Shipped';
  await setOrderStatus(supabase, orderId, before, `${actorName} (only one box came back)`);
}

/**
 * The parcel is in staff's hands. Opens a courier-return case with the parcel
 * here (the order is marked Returned), or marks an existing open courier-return
 * case (e.g. from courier sync) as arrived.
 */
export async function logReturnedParcel(
  supabase: SupabaseClient, orderId: string, reason: string, actorName: string, boxIds: string[] = []
) {
  const { data: order } = await supabase.from('orders').select('boxes_config').eq('id', orderId).single();
  const boxes = boxesOf(order?.boxes_config);
  // Several boxes: staff say which came back. All of them = the whole order.
  let chosen: OrderBox[] = [];
  if (boxes.length > 0) {
    chosen = boxes.filter((b) => boxIds.includes(b.id));
    if (chosen.length === 0) throw new CustomerReturnError('This order shipped as more than one box: pick which box came back.');
    if (chosen.length === boxes.length) chosen = [];
  }
  const boxNames = chosen.map((b) => b.name).join(', ');
  const boxQty = new Map<string, number>();
  chosen.forEach((b) => b.items.forEach((i) => boxQty.set(i.orderItemId, (boxQty.get(i.orderItemId) || 0) + i.qty)));

  const { data: existing } = await supabase.from('customer_returns').select('*')
    .eq('order_id', orderId).eq('status', 'open').limit(1).maybeSingle();
  if (existing) {
    if (existing.source !== 'rts') {
      throw new CustomerReturnError(`This order already has return #${existing.case_no} from the customer. Under "Who sent it back?" choose "Customer" instead.`);
    }
    if (chosen.length > 0 && !existing.checked_at && !existing.partial) {
      // A whole-order case (e.g. from courier sync) for what is really one box: narrow it.
      const lines = await getReturnableLines(supabase, orderId);
      await supabase.from('customer_return_items').delete().eq('return_id', existing.id);
      await supabase.from('customer_return_items').insert(lines.filter((l) => boxQty.has(l.orderItemId)).map((l) => ({
        return_id: existing.id, order_item_id: l.orderItemId, product_id: l.productId, product_name: l.productName,
        qty: Math.min(boxQty.get(l.orderItemId) || 0, l.orderedQty),
      })).filter((i) => i.qty > 0));
      await guarded(supabase, existing, {
        partial: true, box_names: boxNames,
        ...(existing.arrived_at ? {} : { arrived_at: new Date().toISOString(), arrived_by_name: actorName }),
      });
      await logEvent(supabase, existing.id, 'arrived', actorName, `Only ${boxNames} came back`);
      await undoWholeOrderReturned(supabase, orderId, actorName);
    } else if (!existing.arrived_at) {
      await guarded(supabase, existing, { arrived_at: new Date().toISOString(), arrived_by_name: actorName });
      await logEvent(supabase, existing.id, 'arrived', actorName);
    }
    return { id: existing.id as string, caseNo: Number(existing.case_no), existed: true };
  }
  const lines = await getReturnableLines(supabase, orderId);
  const items = lines
    .map((l) => ({
      orderItemId: l.orderItemId,
      qty: Math.min(l.orderedQty - l.inOpenCaseQty, chosen.length > 0 ? boxQty.get(l.orderItemId) || 0 : Infinity),
    }))
    .filter((i) => i.qty > 0);
  if (items.length === 0) throw new CustomerReturnError('This order has no items to return.');
  const out = await createCustomerReturn(supabase, {
    orderId, source: 'rts', reason: reason || 'Returned by courier', parcelHere: true, items,
    boxNames: boxNames || undefined,
  }, actorName);
  if (chosen.length > 0) await undoWholeOrderReturned(supabase, orderId, actorName);
  return { ...out, existed: false };
}

/**
 * The customer sent items back themselves (damaged, defective, wrong item): not a
 * failed delivery, so the order is not voided and the owners decide what the
 * customer gets (owner, 2026-11-05; found on return #7, a leaking jar logged as
 * a courier return). If the order already has a case that asked for the item
 * back (e.g. a damage report), the parcel is just marked as arrived.
 */
export async function logCustomerParcel(
  supabase: SupabaseClient, orderId: string, reason: string, actorName: string, items: NewReturnPiece[]
) {
  const { data: existing } = await supabase.from('customer_returns').select('*')
    .eq('order_id', orderId).eq('status', 'open').limit(1).maybeSingle();
  if (existing) {
    if (!existing.ask_back) {
      throw new CustomerReturnError(`Return #${existing.case_no} for this order says the customer keeps the item. Ask the owners before logging this parcel.`);
    }
    if (!existing.arrived_at) {
      await guarded(supabase, existing, { arrived_at: new Date().toISOString(), arrived_by_name: actorName });
      await logEvent(supabase, existing.id, 'arrived', actorName, 'Parcel from the customer arrived');
    }
    return { id: existing.id as string, caseNo: Number(existing.case_no), existed: true };
  }
  const picked = (items || []).filter((i) => i.orderItemId && Number(i.qty) > 0);
  if (picked.length === 0) throw new CustomerReturnError('Pick which items the customer sent back.');
  const out = await createCustomerReturn(supabase, {
    orderId, source: 'shipped_back', reason: reason || 'Defective / not working', parcelHere: true, items: picked,
  }, actorName);
  return { ...out, existed: false };
}

// ---------------------------------------------------------------------------
// 2. Sales: resend / cancel / waiting for the customer
// ---------------------------------------------------------------------------

export async function decideRts(
  supabase: SupabaseClient, r: any, choice: 'resend' | 'cancel', note: string | undefined, actorName: string, allowed: boolean,
  shippingPayer?: ShippingPayer
) {
  if (!allowed) throw new CustomerReturnError('Only sales and the owners can decide resend or cancel.');
  if (r.source !== 'rts') throw new CustomerReturnError('Resend / cancel is for parcels the courier sent back.');
  if (r.outcome_done_at || r.restocked_at || r.replacement_order_id) throw new CustomerReturnError('This case is already being carried out; the decision can no longer change.');
  if (choice !== 'resend' && choice !== 'cancel') throw new CustomerReturnError('Pick resend or cancel.');
  // One box re-sent as its own order: sales picks who pays its shipping fee.
  const payer = choice === 'resend' && r.partial ? shippingPayer : undefined;
  if (choice === 'resend' && r.partial && payer !== 'us' && payer !== 'customer') {
    throw new CustomerReturnError('Pick who pays the shipping fee for the re-sent box.');
  }
  await guarded(supabase, r, {
    outcome: choice === 'resend' ? 'reship' : 'cancel_order',
    ...(payer ? { shipping_payer: payer } : {}),
    ask_back: true,
    replacement_timing: null,
    decision_note: note?.trim() || null,
    decided_at: new Date().toISOString(),
    decided_by_name: actorName,
    ask_again_at: null,
  });
  await logEvent(supabase, r.id, 'decided', actorName,
    [choice === 'resend' ? 'Resend to the customer' : r.partial ? "Customer doesn't want this box" : 'Order cancelled',
      payer ? (payer === 'us' ? 'free shipping' : 'customer pays shipping') : '', note?.trim()].filter(Boolean).join(' · '));
}

export async function waitForCustomer(
  supabase: SupabaseClient, r: any, note: string | undefined, actorName: string, allowed: boolean
) {
  if (!allowed) throw new CustomerReturnError('Only sales and the owners can answer this.');
  if (r.source !== 'rts' || r.decided_at) throw new CustomerReturnError('This case is already decided.');
  const askAt = nextAskTime();
  await guarded(supabase, r, {
    waiting_customer_at: r.waiting_customer_at || new Date().toISOString(),
    waiting_customer_by_name: r.waiting_customer_by_name || actorName,
    ask_again_at: askAt,
  });
  const when = new Date(askAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  await logEvent(supabase, r.id, 'waiting_customer', actorName, [`Asked the customer; ask again ${when}`, note?.trim()].filter(Boolean).join(' · '));
}

// ---------------------------------------------------------------------------
// The pop-up & delivered-order safeguard
// ---------------------------------------------------------------------------

export const DELIVERED_ORDER_STATUSES = new Set(['Delivered', 'Completed', 'Payment Received (COD)']);

/**
 * True when an open whole-order courier RTS case has had no physical parcel
 * arrival, inspection, decision, or stock/order action, while its order is
 * already delivered/paid (e.g. rebooked under a new waybill and delivered).
 * Never matches partial multi-box RTS cases or non-RTS customer returns.
 */
export function isSupersededWholeOrderRts(
  r: {
    status?: string | null;
    source?: string | null;
    partial?: boolean | null;
    arrived_at?: string | null;
    checked_at?: string | null;
    decided_at?: string | null;
    restocked_at?: string | null;
    outcome_done_at?: string | null;
    replacement_order_id?: string | null;
  },
  orderStatus?: string | null
): boolean {
  return (
    r.status === 'open' &&
    r.source === 'rts' &&
    !r.partial &&
    !r.arrived_at &&
    !r.checked_at &&
    !r.decided_at &&
    !r.restocked_at &&
    !r.outcome_done_at &&
    !r.replacement_order_id &&
    !!orderStatus &&
    DELIVERED_ORDER_STATUSES.has(orderStatus)
  );
}

/**
 * Closes open, un-arrived whole-order RTS cases whose orders have since
 * synced as Delivered, Completed, or Payment Received (COD).
 */
export async function closeDeliveredCourierRtsCases(
  supabase: SupabaseClient,
  orderIds: string[],
  actorName: string
): Promise<number> {
  const uniqueIds = Array.from(new Set(orderIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)));
  if (uniqueIds.length === 0) return 0;

  let closed = 0;
  for (let i = 0; i < uniqueIds.length; i += 200) {
    const chunk = uniqueIds.slice(i, i + 200);
    const { data, error } = await supabase
      .from('customer_returns')
      .select('id, order_id, status, source, partial, arrived_at, checked_at, decided_at, restocked_at, outcome_done_at, replacement_order_id, orders!customer_returns_order_id_fkey(status)')
      .in('order_id', chunk)
      .eq('status', 'open')
      .eq('source', 'rts');
    if (error) throw error;

    for (const r of (data || []) as any[]) {
      const orderStatus = r.orders?.status ?? null;
      if (!isSupersededWholeOrderRts(r, orderStatus)) continue;
      const now = new Date().toISOString();
      const { data: updated, error: uErr } = await supabase
        .from('customer_returns')
        .update({ status: 'closed', closed_at: now, hold_until: null, updated_at: now })
        .eq('id', r.id)
        .eq('status', 'open')
        .eq('source', 'rts')
        .eq('partial', false)
        .is('arrived_at', null)
        .is('checked_at', null)
        .is('decided_at', null)
        .is('restocked_at', null)
        .is('outcome_done_at', null)
        .is('replacement_order_id', null)
        .select('id');
      if (!uErr && updated && updated.length > 0) {
        await logEvent(supabase, r.id, 'cancelled', actorName, `Auto-closed: order synced as ${orderStatus} (rebooked / delivered)`);
        closed++;
      }
    }
  }
  return closed;
}

export async function listRtsPrompts(
  supabase: SupabaseClient,
  caller: { name: string; isManagement: boolean; isSales: boolean }
): Promise<RtsDecisionPrompt[]> {
  const { data, error } = await supabase
    .from('customer_returns')
    .select('*, customer_return_items(product_name, qty), orders!customer_returns_order_id_fkey(status, sales_person_name, customers(full_name, assigned_agent_name))')
    .eq('status', 'open').eq('source', 'rts').is('decided_at', null);
  if (error) throw error;
  const now = Date.now();
  const me = caller.name.trim().toLowerCase();
  return (data || [])
    .filter((r: any) => !isHoldActive(r, now))
    .filter((r: any) => !isSupersededWholeOrderRts(r, r.orders?.status))
    .filter((r: any) => !r.ask_again_at || new Date(r.ask_again_at).getTime() <= now)
    .filter((r: any) => {
      const agent = String(r.orders?.customers?.assigned_agent_name || r.orders?.sales_person_name || '').trim().toLowerCase();
      // Clock runs from when sales was first asked (the case opening), not from a later "parcel here".
      const askedAt = new Date(r.created_at).getTime();
      if (agent && agent === me) return true;
      if (caller.isSales && now - askedAt >= ALL_SALES_AFTER_HOURS * HOUR_MS) return true;
      return caller.isManagement && isEscalated(r, now);
    })
    .map((r: any) => ({
      id: r.id,
      caseNo: Number(r.case_no),
      orderId: r.order_id,
      customerName: r.orders?.customers?.full_name || 'Customer',
      salesPersonName: r.orders?.customers?.assigned_agent_name || r.orders?.sales_person_name || null,
      items: (r.customer_return_items || []).map((i: any) => `${i.qty}× ${pieceLabel(i)}`).join(', '),
      loggedAt: r.arrived_at || r.created_at,
      arrived: !!r.arrived_at,
      waitingCustomerAt: r.waiting_customer_at,
      escalated: isEscalated(r, now),
      partial: !!r.partial,
      boxNames: r.box_names || null,
    }));
}

/**
 * Strips failed courier tracking numbers and stale remittance metadata from
 * `boxes_config` before a whole-order RTS resend moves back to `For Shipping`.
 */
export function stripBoxTrackingAndRemittance(boxesConfig: unknown): {
  nextBoxesConfig: unknown;
  boxesChanged: boolean;
  archived: string[];
} {
  const archived = new Set<string>();
  let boxesChanged = false;
  if (!Array.isArray(boxesConfig)) {
    return { nextBoxesConfig: boxesConfig, boxesChanged: false, archived: [] };
  }

  const nextBoxesConfig = boxesConfig.map((box: unknown) => {
    if (!box || typeof box !== 'object') return box;
    const rec = box as Record<string, unknown>;
    const tn = typeof rec.tracking_number === 'string' ? rec.tracking_number.trim() : '';
    const hasStaleMeta =
      tn !== '' ||
      'tracking_number' in rec ||
      'remittance_status' in rec ||
      'cod_remitted' in rec ||
      'sf_refunded' in rec;
    if (!hasStaleMeta) return box;
    if (tn !== '') archived.add(tn);
    boxesChanged = true;
    const {
      tracking_number: _tn,
      remittance_status: _rs,
      cod_remitted: _cr,
      sf_refunded: _sr,
      ...rest
    } = rec;
    return rest;
  });

  return { nextBoxesConfig, boxesChanged, archived: Array.from(archived) };
}

/**
 * Moves a whole-order RTS resend back to `For Shipping` and clears any old
 * failed courier tracking numbers (archiving them in order_logs) so the
 * order can be re-booked or merged with a new order.
 */
export async function prepareOrderForReship(
  supabase: SupabaseClient,
  orderId: string,
  actorName: string
): Promise<string[]> {
  const { data: ord, error: fetchErr } = await supabase
    .from('orders')
    .select('tracking_number, boxes_config')
    .eq('id', orderId)
    .single();
  if (fetchErr) throw fetchErr;

  const archived = new Set<string>();
  if (typeof ord?.tracking_number === 'string' && ord.tracking_number.trim() !== '') {
    archived.add(ord.tracking_number.trim());
  }

  const stripped = stripBoxTrackingAndRemittance(ord?.boxes_config);
  for (const tn of stripped.archived) archived.add(tn);

  const archivedList = Array.from(archived);
  const patch: Record<string, unknown> = {
    status: 'For Shipping',
    tracking_number: null,
    shipped_at: null,
  };
  if (stripped.boxesChanged) {
    patch.boxes_config = stripped.nextBoxesConfig;
  }

  const { error: updErr } = await supabase.from('orders').update(patch).eq('id', orderId);
  if (updErr) throw updErr;

  const logUser = archivedList.length > 0
    ? `${actorName} (cleared RTS tracking: ${archivedList.join(', ')})`
    : actorName;
  const { error: logErr } = await supabase
    .from('order_logs')
    .insert({ order_id: orderId, status: 'For Shipping', user_name: logUser });
  if (logErr) console.error('prepareOrderForReship order_logs insert failed:', logErr.message);

  return archivedList;
}
