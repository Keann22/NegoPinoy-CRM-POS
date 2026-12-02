import { NextResponse } from 'next/server';
import { getPddCaller, serviceSupabase } from '@/lib/services/pdd/pdd-auth';
import { listPddDisputes, updatePddDispute } from '@/lib/services/pdd/pdd-dispute-service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const caller = await getPddCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Owners/Admin access only.' }, { status: 403 });
    }
    const data = await listPddDisputes(serviceSupabase);
    return NextResponse.json(data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load PDD disputes';
    console.error('PDD disputes GET failed:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Owners/Admin access only.' }, { status: 403 });
    }
    const body = await req.json();
    const id = String(body?.id || '').trim();
    if (!id) return NextResponse.json({ error: 'Missing claim id.' }, { status: 400 });

    await updatePddDispute(serviceSupabase, id, {
      status: body?.status,
      faultParty: body?.faultParty,
      refundedAmountPhp: body?.refundedAmountPhp,
      disputeNotes: body?.disputeNotes,
    });
    const data = await listPddDisputes(serviceSupabase);
    return NextResponse.json(data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to update dispute claim';
    console.error('PDD disputes PATCH failed:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
