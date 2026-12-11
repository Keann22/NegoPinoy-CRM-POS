import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { canDeletePendingPurchase } from '@/lib/auth/receiving-roles';
import { resolvePurchaseDiscrepancyIssues } from '@/lib/services/inventory/purchase-discrepancy-service';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(req: Request) {
  try {
    const sessionClient = await createSessionClient();
    const { data: { user } } = await sessionClient.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    if (!canDeletePendingPurchase(user)) {
      return NextResponse.json(
        { error: 'Only owners and admins can delete a purchase line. Use Close Short if items are not coming.' },
        { status: 403 },
      );
    }

    const { itemId } = await req.json();

    if (!itemId) {
      return NextResponse.json({ error: 'No itemId provided' }, { status: 400 });
    }

    // Read which purchase/product this is before deleting, and guard against
    // cancelling already-received or partially received lines.
    const { data: line, error: fetchErr } = await supabase
      .from('purchase_order_items')
      .select('id, po_id, product_id, status, expected_qty, received_qty')
      .eq('id', itemId)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!line) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 });
    }
    if (line.status !== 'pending_receipt') {
      return NextResponse.json({ error: 'This item is no longer waiting. Refresh the page.' }, { status: 409 });
    }
    if ((Number(line.received_qty) || 0) > 0) {
      return NextResponse.json(
        { error: 'Cannot cancel a line that already has received pieces. Use Close Short instead.' },
        { status: 409 },
      );
    }

    let delQuery = supabase
      .from('purchase_order_items')
      .delete()
      .eq('id', itemId)
      .eq('status', 'pending_receipt')
      .eq('expected_qty', line.expected_qty);
    delQuery = line.received_qty == null ? delQuery.is('received_qty', null) : delQuery.eq('received_qty', line.received_qty);
    const { data: deleted, error } = await delQuery.select('id');

    if (error) throw error;
    if (!deleted || deleted.length === 0) {
      return NextResponse.json({ error: 'Someone else just changed this item. Refresh the page.' }, { status: 409 });
    }

    await resolvePurchaseDiscrepancyIssues(supabase, line.po_id, line.product_id);

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('Error cancelling pending PO item:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to cancel pending item' },
      { status: 500 },
    );
  }
}
