import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/services/payments/payment-discrepancy-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import {
  getMovePaymentContext,
  moveOrderPayment,
  PaymentMoveError,
} from '@/lib/services/payments/payment-move-service';
import type { MovePaymentInput } from '@/types/payment-move.types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function errorResponse(e: unknown) {
  const status = e instanceof PaymentMoveError ? e.status : 500;
  if (status === 500) console.error('move payment error:', e);
  return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status });
}

/** GET ?orderId= : movable payment amount on the source order and same-customer unpaid target orders. */
export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    const orderId = new URL(req.url).searchParams.get('orderId') || '';
    return NextResponse.json(await getMovePaymentContext(serviceClient(), orderId, caller));
  } catch (e) {
    return errorResponse(e);
  }
}

/** POST: move part or all of an order's logged item payments directly to another order of the same customer. */
export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    let body: MovePaymentInput;
    try {
      body = (await req.json()) as MovePaymentInput;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const result = await moveOrderPayment(serviceClient(), body, caller);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return errorResponse(e);
  }
}
