import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getPickerCaller } from '@/lib/auth/picker-caller';
import { finishOrderFromPhone, markFormsPrinted } from '@/lib/services/inventory/picker-finish-service';
import type { PickFinishExpected } from '@/types/picker-by-product.types';

export const dynamic = 'force-dynamic';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

function parseExpected(raw: unknown): PickFinishExpected | null {
  const v = (raw || {}) as { status?: unknown; lineIds?: unknown; qty?: unknown; issueIds?: unknown };
  if (typeof v.status !== 'string') return null;
  const ids = (x: unknown) => (Array.isArray(x) ? x.map(String) : []);
  const qty = Math.round(Number(v.qty));
  if (!(qty > 0)) return null;
  return { status: v.status, lineIds: ids(v.lineIds), qty, issueIds: ids(v.issueIds) };
}

// Finish an order from Picker → Find by product (inventory, owners, admins), or mark
// the forms of phone-finished orders as printed ({ action: 'mark_printed', orderIds }).
export async function POST(req: Request) {
  try {
    const caller = await getPickerCaller();
    if (!caller) return NextResponse.json({ error: 'Only inventory staff and owners can pick.' }, { status: 403 });
    const body = await req.json().catch(() => ({}));
    if (body?.action === 'mark_printed') {
      const ids = Array.isArray(body.orderIds) ? body.orderIds.map(String) : [];
      return NextResponse.json({ marked: await markFormsPrinted(supabase, ids) });
    }
    const expected = parseExpected(body?.expected);
    if (!body?.orderId || !body?.productId || !expected) {
      return NextResponse.json({ error: 'Missing order, product or what was expected.' }, { status: 400 });
    }
    const result = await finishOrderFromPhone(supabase, {
      orderId: String(body.orderId),
      productId: String(body.productId),
      expected,
      afterCount: !!body.afterCount,
      reservedReleased: !!body.reservedReleased,
    }, caller);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
