import { NextResponse } from 'next/server';
import { getPddCaller, serviceSupabase } from '@/lib/services/pdd/pdd-auth';
import { getAgingRadar, quickLinkTracking } from '@/lib/services/pdd/pdd-aging-service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const caller = await getPddCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Owners/Admin access only.' }, { status: 403 });
    }
    const data = await getAgingRadar(serviceSupabase);
    return NextResponse.json(data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load aging radar';
    console.error('PDD aging GET failed:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Owners/Admin access only.' }, { status: 403 });
    }
    const body = await req.json();
    const res = await quickLinkTracking(
      serviceSupabase,
      {
        poIds: Array.isArray(body?.poIds) ? body.poIds : [],
        phTrackingNo: body?.phTrackingNo || null,
        chinaTrackingNo: body?.chinaTrackingNo || null,
        platformOrderNo: body?.platformOrderNo || null,
        courier: body?.courier || null,
      },
      caller.editor.name
    );
    return NextResponse.json(res);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to link tracking';
    console.error('PDD aging POST failed:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
