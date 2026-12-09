import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/services/payments/payment-discrepancy-service';
import { TransferError, ordersForTransfer, saveTransfer } from '@/lib/services/payments/gcash-transfer-service';
import {
  appendTransferShare,
  convertPaymentToTransfer,
  type AppendTransferShareInput,
  type ConvertPaymentToTransferInput,
} from '@/lib/services/payments/gcash-transfer-mutations';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import type { SaveTransferInput } from '@/types/gcash-transfer.types';

export const runtime = 'nodejs';

function fail(err: unknown) {
  if (err instanceof TransferError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error('GCash transfer error:', err);
  return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 500 });
}

/** GET ?orderId=…&includeOrderIds=… : the orders one GCash can pay (that order first, then the customer's others that owe). */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const orderId = params.get('orderId');
    if (!orderId) return NextResponse.json({ error: 'Missing orderId' }, { status: 400 });
    const includeRaw = params.get('includeOrderIds') || '';
    const includeOrderIds = includeRaw.split(',').map((s) => s.trim()).filter(Boolean);
    return NextResponse.json({ orders: await ordersForTransfer(serviceClient(), orderId, includeOrderIds) });
  } catch (err) {
    return fail(err);
  }
}

/** POST: save one GCash transfer, append a remaining share, or split a single payment into a transfer. */
export async function POST(request: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const body = (await request.json()) as Record<string, unknown>;
    const supabase = serviceClient();

    if (body.action === 'append_share') {
      const res = await appendTransferShare(supabase, {
        ...(body as unknown as Omit<AppendTransferShareInput, 'actorName'>),
        actorName: caller.name,
      });
      return NextResponse.json(res);
    }

    if (body.action === 'convert_to_transfer') {
      const res = await convertPaymentToTransfer(supabase, {
        ...(body as unknown as Omit<ConvertPaymentToTransferInput, 'isManagement' | 'actorName'>),
        isManagement: caller.isManagement,
        actorName: caller.name,
      });
      return NextResponse.json(res);
    }

    return NextResponse.json(await saveTransfer(supabase, body as unknown as SaveTransferInput));
  } catch (err) {
    return fail(err);
  }
}
