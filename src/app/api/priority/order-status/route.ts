import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getPriorityCaller } from '@/lib/priority/priority-auth';
import { getOrderPriorityIssueContext } from '@/lib/services/order-priority-status-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Single-order Priority List issue resolution status (To buy, Bought/ETA,
 * Arrived, live shelf stock, OS decision & comments). Signed-in staff only.
 */
export async function GET(req: Request) {
  try {
    const caller = await getPriorityCaller();
    if (!caller) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

    const orderId = new URL(req.url).searchParams.get('orderId') || '';
    if (!UUID.test(orderId)) return NextResponse.json({ error: 'Invalid order' }, { status: 400 });

    const ctx = await getOrderPriorityIssueContext(supabase, orderId);
    if (!ctx) return NextResponse.json({ error: 'Order not found' }, { status: 404 });

    return NextResponse.json({
      ...ctx,
      canDecide: caller.canDecide,
    });
  } catch (error) {
    console.error('Error in priority order-status GET:', error);
    const message = error instanceof Error ? error.message : 'Failed to load order priority status';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
