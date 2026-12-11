import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createServerSupabaseClient } from '@/lib/supabase/server';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { getPaymentAuditData } from '@/lib/services/payments/payment-audit-service';
import { resolveOpenOrderIssues, STATUSES_THAT_CLEAR_ORDER_ISSUES } from '@/lib/services/order-issues-service';
import { codSettleSkipReason } from '@/lib/payments/cod-complete-guard';

export const dynamic = 'force-dynamic';

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

async function requireManagement() {
  const authClient = await createServerSupabaseClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user) return null;
  const roles = staffRolesOf(user);
  return roles.includes('owner') || roles.includes('admin') ? user : null;
}

export async function GET() {
  try {
    const user = await requireManagement();
    if (!user) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return NextResponse.json(await getPaymentAuditData(adminSupabase));
  } catch (err) {
    console.error('payment-audit GET error:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to load audit' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireManagement();
    if (!user) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const body = await req.json();
    if (body?.action !== 'batch_settle_cod' || !Array.isArray(body.orders)) {
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    let settled = 0;
    const skipped: Array<{ orderId: string; reason: string }> = [];
    for (const item of body.orders as Array<{ orderId: string; amountCollected: number; amountRemitted: number; courierNote?: string }>) {
      const { data: order, error: fetchErr } = await adminSupabase
        .from('orders')
        .select('id, status, amount_paid, balance_due')
        .eq('id', item.orderId)
        .single();
      if (fetchErr || !order) continue;

      const collected = Math.max(0, Number(item.amountCollected) || 0);
      const remitted = Math.max(0, Number(item.amountRemitted) || 0);

      // Never log COD twice (double tap, two tabs) or on an order already paid.
      const { data: codRows } = await adminSupabase
        .from('payments')
        .select('amount, created_at, status')
        .eq('order_id', order.id)
        .eq('payment_method', 'COD Payed');
      const skipReason = codSettleSkipReason({
        balanceDue: Number(order.balance_due || 0),
        collected,
        existingCod: (codRows ?? [])
          .filter((p) => p.status !== 'Rejected')
          .map((p) => ({ amount: Number(p.amount || 0), createdAt: p.created_at ?? null })),
      });
      if (skipReason) {
        skipped.push({ orderId: order.id, reason: skipReason });
        continue;
      }
      const fee = Math.max(0, collected - remitted);
      const newPaid = Number(order.amount_paid || 0) + collected;
      const newBalance = Math.max(0, Number(order.balance_due || 0) - collected);
      const newStatus = newBalance <= 0.01 ? 'Payment Received (COD)' : order.status;

      const { error: payErr } = await adminSupabase.from('payments').insert({
        order_id: order.id,
        payment_date: new Date().toISOString(),
        amount: collected,
        payment_method: 'COD Payed',
        status: 'Verified',
        notes: [item.courierNote, fee > 0 ? `Remitted: ₱${remitted.toFixed(2)}, Fee: ₱${fee.toFixed(2)}` : 'Batch Settled'].filter(Boolean).join(' · '),
      });
      if (payErr) throw payErr;

      const { error: ordErr } = await adminSupabase
        .from('orders')
        .update({ amount_paid: newPaid, balance_due: newBalance, status: newStatus })
        .eq('id', order.id);
      if (ordErr) throw ordErr;

      if (STATUSES_THAT_CLEAR_ORDER_ISSUES.includes(newStatus)) {
        await resolveOpenOrderIssues(adminSupabase, order.id);
      }
      if (fee > 0) {
        await adminSupabase.from('expenses').insert({
          expense_date: new Date().toISOString(),
          amount: fee,
          category: 'Processing Fee',
          description: `Courier Fee for Order #${order.id.substring(0, 7).toUpperCase()}`,
        });
      }
      settled++;
    }

    return NextResponse.json({ ok: true, settled, skipped });
  } catch (err) {
    console.error('payment-audit POST error:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Batch settle failed' }, { status: 500 });
  }
}
