import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getRequestEditor } from '@/lib/services/request-editor';
import { createReceipt, listRecentReceipts } from '@/lib/services/purchase-receipt-service';
import { deleteReceipt, ReceiptDeleteError } from '@/lib/services/purchase-receipt-delete-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

// Snap receipt (owners only): recent receipts and the supplier list.
export async function GET() {
  try {
    const editor = await getRequestEditor();
    if (!editor?.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    const [receipts, { data: suppliers }] = await Promise.all([
      listRecentReceipts(supabase),
      supabase.from('suppliers').select('id, name').order('name'),
    ]);
    return NextResponse.json({ receipts, suppliers: suppliers || [] });
  } catch (error: unknown) {
    console.error('List receipts failed:', error);
    const message = error instanceof Error ? error.message : 'Failed to load receipts';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// Start a receipt; its photos are sent one by one to ./photo.
export async function POST(req: Request) {
  try {
    const editor = await getRequestEditor();
    if (!editor?.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    const { supplierId } = await req.json();
    const id = await createReceipt(supabase, supplierId || null, editor);
    return NextResponse.json({ id });
  } catch (error: unknown) {
    console.error('Create receipt failed:', error);
    const message = error instanceof Error ? error.message : 'Failed to start receipt';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// Delete an unreceived receipt, its photos/lines, and any pending PO items it created.
export async function DELETE(req: Request) {
  try {
    const editor = await getRequestEditor();
    if (!editor?.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    const rawBody = await req.json().catch(() => null);
    const body = rawBody && typeof rawBody === 'object' ? (rawBody as { receiptId?: unknown }) : {};
    const { searchParams } = new URL(req.url);
    const receiptId =
      typeof body.receiptId === 'string' && body.receiptId.trim()
        ? body.receiptId.trim()
        : (searchParams.get('receiptId') || '').trim();
    if (!receiptId) return NextResponse.json({ error: 'Missing receiptId' }, { status: 400 });
    const result = await deleteReceipt(supabase, receiptId);
    return NextResponse.json({ success: true, ...result });
  } catch (error: unknown) {
    if (error instanceof ReceiptDeleteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : 'Failed to delete receipt';
    console.error('Delete receipt failed:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
