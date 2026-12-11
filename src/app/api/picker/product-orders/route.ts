import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getPickerCaller } from '@/lib/auth/picker-caller';
import {
  getPickByProductOverview,
  getProductOrderBreakdown,
  searchProductsForPicker,
} from '@/lib/services/inventory/picker-product-lookup-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// Picker → Find by product (owner, 2026-12-12). Staff-safe: no supplier names or costs.
//   ?q=        product search
//   ?productId= the orders that need it: Finish now / Open in Picker / Not ready yet
//   (none)     top products with Finish-now orders + finished on a phone, not printed yet
export async function GET(req: Request) {
  try {
    if (!(await getPickerCaller())) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    const params = new URL(req.url).searchParams;
    const q = params.get('q');
    const productId = params.get('productId');
    if (q != null) return NextResponse.json({ results: await searchProductsForPicker(supabase, q) });
    if (productId) return NextResponse.json(await getProductOrderBreakdown(supabase, productId));
    return NextResponse.json(await getPickByProductOverview(supabase));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
