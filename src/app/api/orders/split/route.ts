import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/services/payments/payment-discrepancy-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { OrderSplitError, splitOrder } from '@/lib/services/orders/order-split-service';
import type { SplitOrderInput } from '@/types/order-split.types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** POST: split selected items (and optionally a paid deposit share) from an order into a new order. */
export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    let body: SplitOrderInput;
    try {
      body = (await req.json()) as SplitOrderInput;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const result = await splitOrder(serviceClient(), body, caller);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    const status = e instanceof OrderSplitError ? e.status : 500;
    if (status === 500) console.error('order split error:', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status },
    );
  }
}
