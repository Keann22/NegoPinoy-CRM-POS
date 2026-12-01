import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { resolvePurchaseDiscrepancyIssues } from '@/lib/services/inventory/purchase-discrepancy-service';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(req: Request) {
  try {
    const { itemId } = await req.json();

    if (!itemId) {
      return NextResponse.json({ error: 'No itemId provided' }, { status: 400 });
    }

    // Read which purchase/product this is before it's gone, to close its alert.
    const { data: line } = await supabase
      .from('purchase_order_items')
      .select('po_id, product_id')
      .eq('id', itemId)
      .maybeSingle();

    const { error } = await supabase
      .from('purchase_order_items')
      .delete()
      .eq('id', itemId);

    if (error) throw error;

    if (line) await resolvePurchaseDiscrepancyIssues(supabase, line.po_id, line.product_id);

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error cancelling pending PO item:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
