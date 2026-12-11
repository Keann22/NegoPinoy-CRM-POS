import { NextResponse } from 'next/server';
import {
  createServiceRoleClient,
  getManagementCaller,
  parseJsonBody,
} from '@/lib/auth/management-caller';
import { refundCustomerStoreCredit, RefundError } from '@/lib/services/payments/refund-service';
import type { RefundPaymentMethod } from '@/types/store-credit.types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const supabase = createServiceRoleClient();

export async function POST(req: Request) {
  try {
    const caller = await getManagementCaller();
    if (!caller) {
      return NextResponse.json({ error: 'Only Owners and Admins can refund store credit.' }, { status: 403 });
    }
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const result = await refundCustomerStoreCredit(supabase, {
      customerId: String(body.customerId || ''),
      amount: Number(body.amount || 0),
      method: String(body.method || '') as RefundPaymentMethod,
      referenceNumber: String(body.referenceNumber || ''),
      note: body.note ? String(body.note) : undefined,
      actorName: caller.name,
      actorId: caller.id,
      actorEmail: caller.email,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof RefundError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Server error' },
      { status: 500 },
    );
  }
}
