import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { resolveCallerAgentIds } from '@/lib/services/shop/shop-order-access';
import { listMessengerShopOrders } from '@/lib/services/shop/shop-order-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || (!caller.isManagement && !caller.isSales)) {
      return NextResponse.json({ error: 'Sales or owners only.' }, { status: 403 });
    }

    const url = new URL(req.url);
    const status = url.searchParams.get('status') || 'all';
    const customerId = url.searchParams.get('customerId') || undefined;
    const psid = url.searchParams.get('psid') || undefined;
    const search = url.searchParams.get('search') || undefined;
    const limit = Number(url.searchParams.get('limit') || 50);

    const allowedAgentIds = caller.isManagement ? undefined : await resolveCallerAgentIds(supabase, caller);
    const orders = await listMessengerShopOrders(supabase, {
      status,
      customerId,
      psid,
      search,
      limit,
      allowedAgentIds,
    });
    return NextResponse.json({ orders });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load web orders' },
      { status: 500 }
    );
  }
}
