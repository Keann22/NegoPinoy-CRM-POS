import { NextResponse } from 'next/server';
import { getPddCaller, serviceSupabase } from '@/lib/services/pdd/pdd-auth';
import { syncCapturedPddOrders } from '@/lib/services/pdd/pdd-extension-sync-service';
import type { CapturedPddOrder } from '@/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const caller = await getPddCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Owners/Admin access only.' }, { status: 403 });
    }
    return NextResponse.json({
      ok: true,
      user: caller.editor.name,
      isManagement: caller.isManagement,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Auth check failed';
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
    const rawOrders = Array.isArray(body?.orders) ? body.orders : [];
    if (rawOrders.length === 0) {
      return NextResponse.json({ error: 'No captured orders provided.' }, { status: 400 });
    }
    if (rawOrders.length > 200) {
      return NextResponse.json({ error: 'Max 200 orders per sync batch.' }, { status: 400 });
    }

    const orders: CapturedPddOrder[] = rawOrders.map((o: any) => ({
      platformOrderNo: String(o?.platformOrderNo || '').trim(),
      chinaTrackingNos: Array.isArray(o?.chinaTrackingNos) ? o.chinaTrackingNos.map(String) : [],
      phTrackingNos: Array.isArray(o?.phTrackingNos) ? o.phTrackingNos.map(String) : [],
      courier: o?.courier ? String(o.courier) : null,
      statusText: o?.statusText ? String(o.statusText) : null,
      itemTitle: o?.itemTitle ? String(o.itemTitle) : null,
      isDelivered: Boolean(o?.isDelivered),
      deliveredAt: o?.deliveredAt ? String(o.deliveredAt) : null,
      latestEvent: o?.latestEvent ? String(o.latestEvent) : null,
    }));

    const result = await syncCapturedPddOrders(serviceSupabase, orders, caller.editor.name);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Extension sync failed';
    console.error('PDD extension-sync POST failed:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
