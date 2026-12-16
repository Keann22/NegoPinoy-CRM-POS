import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { approveMessengerShopOrder } from '@/lib/services/shop/shop-order-approve-service';
import { ShopOrderError } from '@/lib/services/shop/shop-order-service';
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
    const body = (await req.json().catch(() => ({}))) as {
      ackSupplierFlags?: boolean;
      ackPriceChange?: boolean;
      sendMessengerConfirmation?: boolean;
    };

    const result = await approveMessengerShopOrder(supabase, id, caller, {
      ackSupplierFlags: Boolean(body.ackSupplierFlags),
      ackPriceChange: Boolean(body.ackPriceChange),
      sendMessengerConfirmation: body.sendMessengerConfirmation !== false,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const status = err instanceof ShopOrderError ? err.status : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to approve order' },
      { status }
    );
  }
}
