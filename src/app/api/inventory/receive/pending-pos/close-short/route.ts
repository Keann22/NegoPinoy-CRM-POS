import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { canReceiveStock } from '@/lib/auth/receiving-roles';
import { editorFromUser } from '@/lib/services/receipt-correction-service';
import { resolvePurchaseDiscrepancyIssues } from '@/lib/services/inventory/purchase-discrepancy-service';
import {
  fanOutStaffNotifications,
  getAdminAndInventoryLeadNames,
  resolveRecipientNames,
} from '@/lib/services/staff-message-service';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

/**
 * Close short: the pieces not delivered are not coming, so the purchase line
 * stops expecting them (expected = received). Nothing is added to stock.
 * Its short-delivery alert closes by itself (nothing is waiting any more), so
 * a note on the alert says who closed it and how many pieces were dropped.
 */
export async function POST(req: Request) {
  try {
    const sessionClient = await createSessionClient();
    const { data: { user } } = await sessionClient.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    if (!canReceiveStock(user)) {
      return NextResponse.json({ error: 'Only owners, admins and inventory staff can close a short delivery.' }, { status: 403 });
    }
    const editor = editorFromUser(user);

    const { itemId, seenRemainingQty } = await req.json();

    if (!itemId) {
      return NextResponse.json({ error: 'No itemId provided' }, { status: 400 });
    }

    // 1. Fetch current item details
    const { data: item, error: fetchErr } = await supabase
      .from('purchase_order_items')
      .select('id, po_id, product_id, expected_qty, received_qty, status, products(name, variant_name)')
      .eq('id', itemId)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!item) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 });
    }
    if (item.status !== 'pending_receipt') {
      return NextResponse.json({ error: 'This item is no longer waiting. Refresh the page.' }, { status: 409 });
    }
    const received = Number(item.received_qty) || 0;
    const dropped = Math.max(0, (Number(item.expected_qty) || 0) - received);
    // Same stale-screen guard as receiving: pieces received since the screen
    // loaded would otherwise be closed away with the rest.
    if (seenRemainingQty != null && Math.round(Number(seenRemainingQty)) !== dropped) {
      return NextResponse.json({
        error: `Someone received some of this item meanwhile (${dropped} left now, your screen showed ${seenRemainingQty}). Refresh the page.`,
      }, { status: 409 });
    }

    // 2. Set expected_qty = received_qty and status = 'received' (only if unchanged since read)
    let closeQuery = supabase
      .from('purchase_order_items')
      .update({
        expected_qty: received,
        status: 'received'
      })
      .eq('id', itemId)
      .eq('status', 'pending_receipt')
      .eq('expected_qty', item.expected_qty);
    closeQuery = item.received_qty == null ? closeQuery.is('received_qty', null) : closeQuery.eq('received_qty', item.received_qty);
    const { data: closed, error: updateErr } = await closeQuery.select('id');

    if (updateErr) throw updateErr;
    if (!closed || closed.length === 0) {
      return NextResponse.json({ error: 'Someone else just changed this item. Refresh the page.' }, { status: 409 });
    }

    // 3. Leave a trail on the open short-delivery alert before it closes, or
    // create a resolved trail + owner ping if nothing had been received yet.
    if (dropped > 0) {
      const { data: alerts } = await supabase
        .from('order_issues')
        .select('id')
        .eq('issue_type', 'purchase_discrepancy')
        .eq('po_id', item.po_id)
        .eq('product_id', item.product_id)
        .eq('status', 'open');
      const who = editor?.name || 'Inventory Staff';
      const msg = `Closed short by ${who}: ${dropped} ${dropped === 1 ? 'pc' : 'pcs'} not delivered, dropped from the purchase (${received} received).`;
      if (alerts && alerts.length > 0) {
        await supabase.from('order_issue_messages').insert(
          alerts.map((a: { id: string }) => ({
            issue_id: a.id,
            sender_role: 'inventory',
            sender_name: who,
            message: msg,
            requires_attention: false,
          })),
        );
      } else {
        const prod = Array.isArray(item.products) ? item.products[0] : item.products;
        const productLabel = prod?.name
          ? (prod.variant_name && !prod.name.includes(prod.variant_name) ? `${prod.name} [${prod.variant_name}]` : prod.name)
          : 'An item';
        const { data: createdIssue } = await supabase
          .from('order_issues')
          .insert({
            issue_type: 'purchase_discrepancy',
            po_id: item.po_id,
            product_id: item.product_id,
            status: 'resolved',
            reported_by_name: who,
          })
          .select('id')
          .single();
        if (createdIssue?.id) {
          await supabase.from('order_issue_messages').insert({
            issue_id: createdIssue.id,
            sender_role: 'inventory',
            sender_name: who,
            message: msg,
            requires_attention: false,
          });
        }
        const recipients = resolveRecipientNames(await getAdminAndInventoryLeadNames(supabase), who);
        await fanOutStaffNotifications(supabase, recipients, {
          senderName: who,
          title: 'Short delivery closed',
          message: `${productLabel} — ${msg}`,
          link: '/dashboard/inventory/receive',
        });
      }
    }

    await resolvePurchaseDiscrepancyIssues(supabase, item.po_id, item.product_id);

    return NextResponse.json({ success: true, dropped });
  } catch (error: unknown) {
    console.error('Error closing short pending PO item:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to close short delivery' },
      { status: 500 },
    );
  }
}
