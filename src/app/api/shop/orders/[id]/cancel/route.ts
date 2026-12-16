import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { cancelMessengerShopOrder, ShopOrderError } from '@/lib/services/shop/shop-order-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await getTaskCaller();
    if (!caller || (!caller.isManagement && !caller.isSales)) {
      return NextResponse.json({ error: 'Sales or owners only.' }, { status: 403 });
    }

    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as { reason?: string };
    const order = await cancelMessengerShopOrder(supabase, id, caller, body.reason);
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    const status = err instanceof ShopOrderError ? err.status : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to cancel order' },
      { status }
    );
  }
}
