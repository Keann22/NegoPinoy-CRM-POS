import type { SupabaseClient } from '@supabase/supabase-js';
import type { TaskCaller } from '@/lib/services/staff-tasks/staff-task-service';
import { round2 } from '@/lib/services/payments/order-payment-rules';
import { OrderSplitError } from './order-split-service';
import type { SplitContext } from '@/types/order-split.types';

// What the Split Items dialog needs besides the order's money: the payments behind it
// (same rules as public.split_order) and the original's bus mark / ship hold, so staff
// decide whether the new order keeps them.

interface PaymentRow {
  amount: number | string | null;
  status: string | null;
  fee_type: string | null;
  fee_amount: number | string | null;
}

/** Item part of a payment: a payment that also paid SF / a penalty keeps that part. */
export function movablePartOf(p: PaymentRow): number {
  const amount = Number(p.amount || 0);
  const fee = Number(p.fee_amount || 0);
  if (p.fee_type && fee <= 0) return 0;
  return Math.max(0, round2(amount - fee));
}

export async function getSplitContext(
  supabase: SupabaseClient,
  orderId: string,
  caller: TaskCaller,
): Promise<SplitContext> {
  if (!caller.isManagement && !caller.isSales) {
    throw new OrderSplitError('Only Sales and Owners can split orders.', 403);
  }
  const id = String(orderId || '').trim();
  if (!id) throw new OrderSplitError('Order is required.');

  const [orderRes, payRes, busRes, holdRes] = await Promise.all([
    supabase
      .from('orders')
      .select('id, not_for_shipping_reason, customers(assigned_agent_id, assigned_agent_name)')
      .eq('id', id)
      .maybeSingle(),
    supabase.from('payments').select('amount, status, fee_type, fee_amount').eq('order_id', id),
    supabase.from('bus_ship_requests').select('bus_company, destination').eq('order_id', id).maybeSingle(),
    supabase
      .from('order_ship_holds')
      .select('kind, ship_via, group_id, created_at')
      .eq('order_id', id)
      .is('released_at', null)
      .order('created_at', { ascending: false })
      .limit(1),
  ]);
  for (const r of [orderRes, payRes, busRes, holdRes]) if (r.error) throw r.error;
  const order = orderRes.data as unknown as {
    not_for_shipping_reason: string | null;
    customers: { assigned_agent_id: string | null; assigned_agent_name: string | null } | { assigned_agent_id: string | null; assigned_agent_name: string | null }[] | null;
  } | null;
  if (!order) throw new OrderSplitError('Order not found.', 404);
  const cust = Array.isArray(order.customers) ? order.customers[0] ?? null : order.customers;
  if (!caller.isManagement && cust?.assigned_agent_id && cust.assigned_agent_id !== caller.id) {
    throw new OrderSplitError(`This customer belongs to ${cust.assigned_agent_name || 'another sales agent'}.`, 403);
  }

  const payments = ((payRes.data || []) as PaymentRow[]).filter(
    (p) => (p.status || '') !== 'Rejected' && Number(p.amount || 0) > 0,
  );
  const bus = busRes.data as { bus_company: string; destination: string } | null;
  const hold = ((holdRes.data || []) as { kind: string; ship_via: string | null; group_id: string | null }[])[0];

  return {
    movablePaid: round2(payments.reduce((s, p) => s + movablePartOf(p), 0)),
    backedPaid: round2(payments.reduce((s, p) => s + Number(p.amount || 0), 0)),
    bus: bus ? { busCompany: bus.bus_company, destination: bus.destination } : null,
    hold: hold
      ? {
          kind: hold.kind,
          text: order.not_for_shipping_reason || hold.kind,
          shipVia: hold.ship_via || 'courier',
          grouped: Boolean(hold.group_id),
        }
      : null,
  };
}
