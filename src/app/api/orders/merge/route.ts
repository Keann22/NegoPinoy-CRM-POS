import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/services/payments/payment-discrepancy-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { mergeOrders, OrderMergeError } from '@/lib/services/orders/order-merge-service';
import type { MergePaymentMethod } from '@/types/order-merge.types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** POST: atomically merge same-customer pre-shipping orders into one surviving order. */
export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const targetOrderId = String(body.targetOrderId || '').trim();
    const sourceOrderIds = Array.isArray(body.sourceOrderIds)
      ? body.sourceOrderIds.map((id) => String(id || '').trim()).filter(Boolean)
      : [];
    const paymentMethod = String(body.paymentMethod || '') as MergePaymentMethod;

    let installmentMonths: number | null = null;
    if (body.installmentMonths != null && body.installmentMonths !== '') {
      const parsed = Number(body.installmentMonths);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 60) {
        return NextResponse.json(
          { error: 'Installment months must be a whole number between 1 and 60.' },
          { status: 400 }
        );
      }
      installmentMonths = parsed;
    }

    const result = await mergeOrders(
      serviceClient(),
      { targetOrderId, sourceOrderIds, paymentMethod, installmentMonths },
      caller
    );

    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    const status = e instanceof OrderMergeError ? e.status : 500;
    if (status === 500) console.error('order merge error:', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status }
    );
  }
}
