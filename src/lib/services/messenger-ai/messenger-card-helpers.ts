import type { SupabaseClient } from '@supabase/supabase-js';
import { OPEN_ORDER_STATUSES, shortOrderId } from '@/lib/shipping/ship-hold-rules';
import { maybeResumeBotAfterSensitiveCardClosed } from '@/lib/services/chatbot/chatbot-handback';
import { getHoldDetails } from '@/lib/services/shipping/ship-hold-service';
import { listActiveFlags } from '@/lib/services/supplier-stock/supplier-flag-service';
import { checkOrderAgainstFlags } from '@/lib/supplier-stock/order-flag-check';
import { HANDLED_REASONS, type CopilotOpenOrderOption, type HandledReason } from '@/types';
import { CopilotError } from './messenger-context-builder';

/**
 * Orders to post a Copilot payment to, by order # or customer name. Found 2026-11-30: 10 of 13
 * payment cards had no order because the chat sits on a customer record without orders (the
 * orders are on a second record), so Edit had nothing to pick. Not limited to open orders:
 * installments still owing after delivery take payments too.
 */
export async function searchOrdersForCopilot(
  supabase: SupabaseClient,
  term: string
): Promise<CopilotOpenOrderOption[]> {
  const q = term.trim();
  if (q.length < 2) return [];
  const select =
    'id, status, order_date, created_at, payment_method, total_amount, balance_due, is_printed, customers!inner(full_name), order_items(product_id, product_name, quantity, selling_price_at_sale)';
  const hex = q.replace(/^#/, '').toLowerCase();
  let rows: Record<string, unknown>[] = [];
  if (/^[0-9a-f]{3,8}$/.test(hex)) {
    // uuid range for the prefix (PostgREST can't filter id::text).
    const { data } = await supabase
      .from('orders')
      .select(select)
      .gte('id', `${hex.padEnd(8, '0')}-0000-0000-0000-000000000000`)
      .lte('id', `${hex.padEnd(8, 'f')}-ffff-ffff-ffff-ffffffffffff`)
      .neq('status', 'Cancelled')
      .order('created_at', { ascending: false })
      .limit(8);
    rows = (data ?? []) as Record<string, unknown>[];
  }
  if (rows.length === 0) {
    const { data } = await supabase
      .from('orders')
      .select(select)
      .ilike('customers.full_name', `%${q}%`)
      .neq('status', 'Cancelled')
      .order('created_at', { ascending: false })
      .limit(8);
    rows = (data ?? []) as Record<string, unknown>[];
  }

  return rows.map((o) => {
    const c = (Array.isArray(o.customers) ? o.customers[0] : o.customers) as { full_name?: string } | null;
    const items = ((o.order_items ?? []) as Array<Record<string, unknown>>)
      .filter((it) => Boolean(it.product_id))
      .map((it) => ({
        productId: String(it.product_id),
        productName: String(it.product_name || 'Item'),
        quantity: Number(it.quantity || 1),
        unitPrice: Number(it.selling_price_at_sale || 0),
      }));
    return {
      id: String(o.id),
      shortId: shortOrderId(String(o.id)),
      status: String(o.status || 'Processing'),
      orderDate: String(o.order_date || o.created_at).slice(0, 10),
      paymentMethod: String(o.payment_method || 'COD'),
      totalAmount: Number(o.total_amount || 0),
      balanceDue: Math.round(Number(o.balance_due || 0) * 100) / 100,
      isPrinted: Boolean(o.is_printed),
      itemsSummary: items.map((i) => `${i.quantity}x ${i.productName}`).join(', ') || 'No items',
      items,
      customerName: c?.full_name || undefined,
    };
  });
}

/**
 * Closes a card staff dealt with outside Copilot. Unlike Mali it saves no lesson and doesn't
 * count against accuracy: the AI wasn't wrong, there was just nothing for Tama to do.
 */
export async function closeCardAsHandled(
  supabase: SupabaseClient,
  actionId: string,
  reason: HandledReason,
  caller: { id: string; name: string }
): Promise<void> {
  const label = HANDLED_REASONS[reason];
  if (!label) throw new CopilotError('Pick why the card is handled.');
  const { data, error } = await supabase
    .from('messenger_ai_actions')
    .update({
      status: 'auto_superseded',
      staff_note: `Handled outside Copilot: ${label}`,
      reviewed_by_id: caller.id,
      reviewed_by_name: caller.name,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', actionId)
    .eq('status', 'pending_confirm')
    .select('id, psid, action_type');
  if (error) throw error;
  if (!data || data.length === 0) throw new CopilotError('This check was already handled.', 409);
  if (reason !== 'handed_back_to_bot' && reason !== 'agent_keeps_chat') {
    const row = data[0];
    await maybeResumeBotAfterSensitiveCardClosed(supabase, {
      psid: row.psid ? String(row.psid) : null,
      closedActionId: String(row.id),
      closedActionType: String(row.action_type || ''),
      callerName: caller.name,
    }).catch(() => undefined);
  }
}

/**
 * Out at the supplier, same rule as New Order / Edit Order. Copilot has no "customer knows and
 * agrees" tick, so any flagged item it would add is sent to Edit Order / New Order instead; a
 * stopped item over what's left is blocked as usual.
 */
export async function assertCopilotItemsNotFlagged(
  supabase: SupabaseClient,
  items: Array<{ productId: string; productName: string; quantity: number }>,
  originals: Array<{ productId: string; quantity: number }>
): Promise<void> {
  const ids = Array.from(new Set(items.map((i) => i.productId)));
  if (ids.length === 0) return;
  const flags = Object.fromEntries((await listActiveFlags(supabase, ids)).map((f) => [f.productId, f]));
  if (Object.keys(flags).length === 0) return;
  const res = checkOrderAgainstFlags(items, originals, flags);
  // Copilot lines are never ticked, so a needs-agreement flag comes back as an error too.
  if (res.error) {
    throw new CopilotError(
      `${res.error.replace(/: tick "customer knows and agrees" first\./g, '').replace(/\.\s*$/, '')}. Out at supplier: make this change in New Order / Edit Order, where you confirm the customer agrees.`
    );
  }
}

/**
 * A new order needs somewhere to send it. Found 2026-11-30: all 3 new-order cards were for
 * customers with no phone or address on file (they had only asked about an item), and Tama
 * would have made an order with blank shipping details that shows on Ready to Pick and Need to Buy.
 */
export function assertCanShipTo(cust: { mobile_number?: string | null; address_line?: string | null } | null) {
  const missing = [
    !String(cust?.mobile_number || '').trim() ? 'phone number' : null,
    !String(cust?.address_line || '').trim() ? 'address' : null,
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new CopilotError(
      `This customer has no ${missing.join(' or ')} on file. Ask for their details, then create the order in New Order (then tap Done — AI is right / Done — AI is wrong).`
    );
  }
}

const EXTRA_ORDER_SELECT =
  'id, status, order_date, created_at, payment_method, total_amount, balance_due, is_printed, sales_person_name, customers(full_name), order_items(product_id, product_name, quantity, selling_price_at_sale, unit_price)';

function mapExtraOrderOption(o: Record<string, unknown>, includeCustName: boolean): CopilotOpenOrderOption {
  const c = (Array.isArray(o.customers) ? o.customers[0] : o.customers) as { full_name?: string } | null;
  const items = ((o.order_items ?? []) as Array<Record<string, unknown>>)
    .filter((it) => Boolean(it.product_id))
    .map((it) => ({
      productId: String(it.product_id),
      productName: String(it.product_name || 'Item'),
      quantity: Number(it.quantity || 1),
      unitPrice: Number(it.selling_price_at_sale ?? it.unit_price ?? 0),
    }));
  return {
    id: String(o.id),
    shortId: shortOrderId(String(o.id)),
    status: String(o.status || 'Processing'),
    orderDate: String(o.order_date || o.created_at).slice(0, 10),
    paymentMethod: String(o.payment_method || 'COD'),
    totalAmount: Number(o.total_amount || 0),
    balanceDue: Math.round(Number(o.balance_due || 0) * 100) / 100,
    isPrinted: Boolean(o.is_printed),
    itemsSummary: items.map((i) => `${i.quantity}x ${i.productName}`).join(', ') || 'No items',
    items,
    customerName: includeCustName && c?.full_name ? String(c.full_name) : undefined,
  };
}

/**
 * Finds orders missed by the standard open-orders query:
 * 1) #XXXXXXX order IDs mentioned in the chat,
 * 2) unpaid Completed/Shipped orders (e.g. installments/COD with balance_due > 0),
 * 3) duplicate CRM customer records with the same first & last name when none were found.
 */
export async function findExtraCopilotOrders(
  supabase: SupabaseClient,
  opts: { customerId: string | null; customerName: string | null; existingIds: string[]; chatTexts: string[]; asOfIso?: string }
): Promise<{ orders: CopilotOpenOrderOption[]; salesNames: string[] }> {
  const seen = new Set(opts.existingIds);
  const orders: CopilotOpenOrderOption[] = [];
  const salesNames: string[] = [];

  const pushRows = (rows: unknown[] | null | undefined, includeCustName: boolean) => {
    for (const raw of (rows ?? []) as Array<Record<string, unknown>>) {
      const id = String(raw.id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (raw.sales_person_name) salesNames.push(String(raw.sales_person_name));
      orders.push(mapExtraOrderOption(raw, includeCustName));
    }
  };

  // 1. Short order #XXXXXXX mentioned in chat
  const hexes = Array.from(
    new Set(Array.from(opts.chatTexts.join('\n').matchAll(/#([0-9a-f]{6,8})\b/gi), (m) => m[1].toLowerCase()))
  ).slice(0, 4);
  for (const hex of hexes) {
    let q1 = supabase
      .from('orders')
      .select(EXTRA_ORDER_SELECT)
      .gte('id', `${hex.padEnd(8, '0')}-0000-0000-0000-000000000000`)
      .lte('id', `${hex.padEnd(8, 'f')}-ffff-ffff-ffff-ffffffffffff`)
      .neq('status', 'Cancelled');
    if (opts.asOfIso) q1 = q1.lte('created_at', opts.asOfIso);
    const { data } = await q1.limit(2);
    pushRows(data, true);
  }

  // 2. Unpaid Completed / Shipped orders on this customer record
  if (opts.customerId) {
    let q2 = supabase
      .from('orders')
      .select(EXTRA_ORDER_SELECT)
      .eq('customer_id', opts.customerId)
      .neq('status', 'Cancelled')
      .gt('balance_due', 0.01);
    if (opts.asOfIso) q2 = q2.lte('created_at', opts.asOfIso);
    const { data } = await q2.order('created_at', { ascending: false }).limit(6);
    pushRows(data, false);
  }

  // 3. Duplicate-customer-name fallback if still zero orders found
  if (seen.size === 0 && opts.customerName) {
    const words = opts.customerName.trim().split(/\s+/).filter((w) => w.length >= 3);
    if (words.length >= 2) {
      let q3 = supabase
        .from('orders')
        .select('id, status, order_date, created_at, payment_method, total_amount, balance_due, is_printed, sales_person_name, customers!inner(full_name), order_items(product_id, product_name, quantity, selling_price_at_sale, unit_price)')
        .ilike('customers.full_name', `%${words[0]}%${words[words.length - 1]}%`)
        .neq('status', 'Cancelled')
        .gt('balance_due', 0.01);
      if (opts.asOfIso) q3 = q3.lte('created_at', opts.asOfIso);
      const { data } = await q3.order('created_at', { ascending: false }).limit(4);
      pushRows(data, true);
    }
  }

  return { orders, salesNames };
}

/**
 * Fetches all pending `messenger_ai_actions` rows without hitting the 250-row or
 * PostgREST 1,000-row per-request cap, ordered newest first.
 */
export async function fetchAllPendingActionRows(
  supabase: SupabaseClient,
  statuses: string[] = ['pending_confirm', 'auto_applied_pending_check']
): Promise<Array<Record<string, unknown>>> {
  const pageSize = 1000;
  const all: Array<Record<string, unknown>> = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('messenger_ai_actions')
      .select('*')
      .in('status', statuses)
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

/** Scoped pending query for `/api/messenger-ai/for-order` so order pages don't scan the entire queue. */
export async function fetchPendingActionsForOrder(
  supabase: SupabaseClient,
  orderId: string,
  customerId: string | null,
  includeActionId?: string | null
): Promise<Array<Record<string, unknown>>> {
  const filters = [`order_id.eq.${orderId}`];
  if (customerId) filters.push(`customer_id.eq.${customerId}`);
  if (includeActionId) filters.push(`id.eq.${includeActionId}`);

  const [directRes, indirectRes] = await Promise.all([
    supabase
      .from('messenger_ai_actions')
      .select('*')
      .in('status', ['pending_confirm', 'auto_applied_pending_check'])
      .or(filters.join(','))
      .order('created_at', { ascending: false })
      .limit(50),
    // Also catch unlinked chats (customer_id IS NULL) or duplicate-customer cards that reference orderId in shares/withOrderIds/snapshot.
    supabase
      .from('messenger_ai_actions')
      .select('*')
      .in('status', ['pending_confirm', 'auto_applied_pending_check'])
      .in('action_type', ['payment_proof', 'order_hold_or_reschedule', 'order_cancel', 'order_edit_items', 'bus_shipping_request'])
      .order('created_at', { ascending: false })
      .limit(200),
  ]);
  if (directRes.error) throw directRes.error;
  if (indirectRes.error) throw indirectRes.error;

  const byId = new Map<string, Record<string, unknown>>();
  for (const r of (directRes.data ?? []) as Array<Record<string, unknown>>) {
    byId.set(String(r.id), r);
  }
  for (const r of (indirectRes.data ?? []) as Array<Record<string, unknown>>) {
    const id = String(r.id);
    if (byId.has(id)) continue;
    const payload = r.proposed_payload as Record<string, unknown> | null;
    const shares = Array.isArray(payload?.shares) ? (payload.shares as Array<{ orderId?: string }>) : [];
    const withIds = Array.isArray(payload?.withOrderIds) ? (payload.withOrderIds as string[]) : [];
    const orderIds = Array.isArray(payload?.orderIds) ? (payload.orderIds as string[]) : [];
    const snap = Array.isArray(r.open_orders_snapshot) ? (r.open_orders_snapshot as Array<{ id?: string }>) : [];
    const matchesOrder =
      payload?.orderId === orderId ||
      shares.some((s) => s.orderId === orderId) ||
      withIds.includes(orderId) ||
      orderIds.includes(orderId) ||
      snap.some((o) => o.id === orderId);
    if (matchesOrder) byId.set(id, r);
  }

  return Array.from(byId.values()).sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || ''))
  );
}

const TERMINAL_STATUSES = ['Shipped', 'Delivered', 'Completed', 'Payment Received (COD)', 'Returned', 'Cancelled'];

/**
 * Loads open orders for a customer. In live mode (`!asOfIso`), reads `OPEN_ORDER_STATUSES`.
 * In historical replay mode (`asOfIso`), also includes orders that closed/shipped/cancelled
 * AFTER `asOfIso` so `order_cancel`, `order_hold`, and `bus_shipping` replays see open orders.
 */
export async function loadCustomerOpenOrdersForCopilot(
  supabase: SupabaseClient,
  customerId: string | null | undefined,
  asOfIso?: string
): Promise<{ openOrders: CopilotOpenOrderOption[]; salesNames: string[] }> {
  if (!customerId) return { openOrders: [], salesNames: [] };

  const statuses = asOfIso ? [...OPEN_ORDER_STATUSES, ...TERMINAL_STATUSES] : OPEN_ORDER_STATUSES;
  let q = supabase
    .from('orders')
    .select(
      'id, status, order_date, created_at, shipped_at, payment_method, total_amount, balance_due, is_printed, sales_person_name, order_items(product_id, product_name, quantity, selling_price_at_sale, unit_price)'
    )
    .eq('customer_id', customerId)
    .in('status', statuses);
  if (asOfIso) q = q.lte('created_at', asOfIso);
  const { data: ordRows, error } = await q.order('created_at', { ascending: false }).limit(16);
  if (error) throw error;

  let visibleRows = ordRows ?? [];
  if (asOfIso) {
    const termIds = visibleRows
      .filter((o) => TERMINAL_STATUSES.includes(String(o.status)))
      .map((o) => String(o.id));
    const earliestCloseMap = new Map<string, string>();
    if (termIds.length > 0) {
      const { data: tLogs } = await supabase
        .from('order_logs')
        .select('order_id, created_at')
        .in('order_id', termIds)
        .in('status', ['Shipped', 'Delivered', 'Completed', 'Cancelled', 'Returned'])
        .order('created_at', { ascending: true });
      for (const l of tLogs ?? []) {
        const oid = String(l.order_id);
        if (!earliestCloseMap.has(oid)) earliestCloseMap.set(oid, String(l.created_at));
      }
    }
    visibleRows = visibleRows.filter((o) => {
      if (!TERMINAL_STATUSES.includes(String(o.status))) return true;
      const shippedAt = o.shipped_at ? String(o.shipped_at) : null;
      const closedAt = earliestCloseMap.get(String(o.id)) ?? shippedAt;
      return Boolean((closedAt && closedAt > asOfIso) || (shippedAt && shippedAt > asOfIso));
    });
  }

  const orderIds = visibleRows.map((o) => String(o.id));
  await getHoldDetails(supabase, orderIds).catch(() => new Map());

  const salesNames: string[] = [];
  const openOrders: CopilotOpenOrderOption[] = visibleRows.map((o) => {
    if (o.sales_person_name) salesNames.push(String(o.sales_person_name));
    const items = ((o.order_items ?? []) as Array<Record<string, unknown>>)
      .filter((it) => Boolean(it.product_id))
      .map((it) => ({
        productId: String(it.product_id),
        productName: String(it.product_name || 'Item'),
        quantity: Number(it.quantity || 1),
        unitPrice: Number(it.selling_price_at_sale ?? it.unit_price ?? 0),
      }));
    const effectiveStatus =
      asOfIso && TERMINAL_STATUSES.includes(String(o.status)) ? 'Processing' : String(o.status || 'Processing');
    return {
      id: String(o.id),
      shortId: shortOrderId(String(o.id)),
      status: effectiveStatus,
      orderDate: String(o.order_date || o.created_at).slice(0, 10),
      paymentMethod: String(o.payment_method || 'COD'),
      totalAmount: Number(o.total_amount || 0),
      balanceDue: Number(o.balance_due || 0),
      isPrinted: Boolean(o.is_printed),
      itemsSummary: items.map((i) => `${i.quantity}x ${i.productName}`).join(', ') || 'No items',
      items,
    };
  });

  return { openOrders, salesNames };
}

/** Batched lookup of each pending card's newest customer message timestamp from `conversation_logs`. */
export async function loadActionLastMessageAt(
  supabase: SupabaseClient,
  cards: Array<{ status: string; sourceLogIds: string[] }>
): Promise<(a: { sourceLogIds: string[] }) => string | null> {
  const pendingCards = cards.filter((a) => a.status === 'pending_confirm');
  const logIds = [...new Set(pendingCards.flatMap((a) => a.sourceLogIds))];
  const logTime = new Map<string, string>();
  for (let i = 0; i < logIds.length; i += 200) {
    const { data: logs } = await supabase
      .from('conversation_logs')
      .select('id, created_at')
      .in('id', logIds.slice(i, i + 200));
    for (const l of logs ?? []) logTime.set(String(l.id), String(l.created_at));
  }
  return (a: { sourceLogIds: string[] }): string | null => {
    const times = a.sourceLogIds.map((id) => logTime.get(id)).filter((t): t is string => Boolean(t));
    if (times.length === 0) return null;
    return new Date(Math.max(...times.map((t) => new Date(t).getTime()))).toISOString();
  };
}
