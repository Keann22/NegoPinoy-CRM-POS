import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/services/payments/payment-discrepancy-service';
import { runPaymentPrecheck } from '@/lib/services/payments/payment-precheck-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const body = (await request.json()) as {
      referenceNumber?: string | null;
      totalAmount?: number;
      shares?: Array<{ orderId: string; amount: number }>;
      orderId?: string | null;
      customerId?: string | null;
    };

    const supabase = serviceClient();
    let customerId = body.customerId ?? null;
    const lookupOrderId = body.orderId || body.shares?.[0]?.orderId || null;
    if (!customerId && lookupOrderId) {
      const { data: ord } = await supabase
        .from('orders')
        .select('customer_id')
        .eq('id', lookupOrderId)
        .maybeSingle();
      customerId = ord?.customer_id ? String(ord.customer_id) : null;
    }

    const outcome = await runPaymentPrecheck(supabase, {
      referenceNumber: body.referenceNumber ?? null,
      totalAmount: Number(body.totalAmount || 0),
      shares: Array.isArray(body.shares) ? body.shares : [],
      customerId,
      isManagement: caller.isManagement,
    });
    return NextResponse.json(outcome);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Precheck failed' },
      { status: 500 }
    );
  }
}
