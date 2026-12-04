import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { getRequestEditor } from '@/lib/services/request-editor';
import { unmatchReceiptLine } from '@/lib/services/receipt-line-reopen-service';
import {
  listLinesToMatch,
  resolveLine,
  splitReceiptLine,
  type LineAction,
  type ReceiptLineSplitInput,
} from '@/lib/services/purchase-receipt-service';
import { createClient as createSessionClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const ACTIONS: LineAction[] = ['product', 'not_product', 'not_in_list'];

/** Matching a line records a purchase: owners, admins and inventory staff only. */
async function canMatchReceiptLines() {
  const sessionClient = await createSessionClient();
  const {
    data: { user },
  } = await sessionClient.auth.getUser();
  const roles = staffRolesOf(user);
  return roles.includes('owner') || roles.includes('admin') || roles.includes('inventory');
}

// Receipt lines the reader wasn't sure about. Item text only, for staff to
// match while unpacking.
export async function GET() {
  try {
    const editor = await getRequestEditor();
    if (!editor) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    if (!(await canMatchReceiptLines())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return NextResponse.json({ lines: await listLinesToMatch(supabase) });
  } catch (error: any) {
    console.error('List receipt lines failed:', error);
    return NextResponse.json({ error: error.message || 'Failed to load' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const editor = await getRequestEditor();
    if (!editor) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    if (!(await canMatchReceiptLines())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const { lineId, action, productId, splits } = await req.json();
    if (action === 'unmatch') {
      if (typeof lineId !== 'string' || !lineId.trim()) {
        return NextResponse.json({ error: 'Bad request' }, { status: 400 });
      }
      await unmatchReceiptLine(supabase, { lineId: lineId.trim() });
      return NextResponse.json({ success: true });
    }
    if (action === 'split') {
      if (!lineId || !Array.isArray(splits)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
      await splitReceiptLine(supabase, {
        lineId,
        splits: splits as ReceiptLineSplitInput[],
        editor,
        allowNotInList: false,
      });
      return NextResponse.json({ success: true });
    }
    if (!lineId || !ACTIONS.includes(action)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    await resolveLine(supabase, { lineId, action, productId, editor });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Resolve receipt line failed:', error);
    return NextResponse.json({ error: error.message || 'Failed to save' }, { status: 400 });
  }
}
