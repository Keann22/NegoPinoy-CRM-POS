import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { SnapReceiptDaysOption } from '@/types';
import { getRequestEditor } from '@/lib/services/request-editor';
import {
  splitReceiptLine,
  type LineAction,
  type ReceiptLineSplitInput,
} from '@/lib/services/purchase-receipt-service';
import { getSignedReceiptPhotos, listReceiptsForCounterCheck } from '@/lib/services/purchase-receipt-check-service';
import { getSuggestionsForReceiptLines } from '@/lib/services/receipt-suggestion-service';
import {
  editReceiptLineForOwner,
  resolveReceiptLineForOwner,
  setReceiptCheckedState,
} from '@/lib/services/purchase-receipt-check-mutations';
import { unmatchReceiptLine } from '@/lib/services/receipt-line-reopen-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);

const VALID_DAYS = new Set<SnapReceiptDaysOption>(['7', '14', '30', '90', 'all']);
const VALID_LINE_ACTIONS: LineAction[] = ['product', 'not_product', 'not_in_list'];

export async function GET(req: Request) {
  try {
    const editor = await getRequestEditor();
    if (!editor?.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });

    const { searchParams } = new URL(req.url);
    const suggestionsFor = searchParams.get('suggestionsFor');
    if (suggestionsFor) {
      const suggestionsByLine = await getSuggestionsForReceiptLines(supabase, suggestionsFor, {
        includeNotInList: true,
      });
      return NextResponse.json({ suggestionsByLine });
    }
    const photoReceiptId = searchParams.get('photoReceiptId');
    if (photoReceiptId) {
      const photos = await getSignedReceiptPhotos(supabase, photoReceiptId);
      return NextResponse.json({ photos });
    }

    const rawDays = searchParams.get('days') as SnapReceiptDaysOption | null;
    const days: SnapReceiptDaysOption = rawDays && VALID_DAYS.has(rawDays) ? rawDays : '14';

    const [receipts, { data: suppliers }] = await Promise.all([
      listReceiptsForCounterCheck(supabase, days),
      supabase.from('suppliers').select('id, name').order('name'),
    ]);

    return NextResponse.json({ receipts, suppliers: suppliers || [] });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load counter-check';
    console.error('Counter-check GET failed:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const editor = await getRequestEditor();
    if (!editor?.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });

    const body = (await req.json()) as Record<string, unknown>;
    const action = body.action;

    if (action === 'toggle_check') {
      const receiptId = typeof body.receiptId === 'string' ? body.receiptId : '';
      if (!receiptId) return NextResponse.json({ error: 'Missing receiptId' }, { status: 400 });
      await setReceiptCheckedState(supabase, {
        receiptId,
        checked: Boolean(body.checked),
        note: typeof body.note === 'string' ? body.note : null,
        editor,
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'edit_line') {
      const lineId = typeof body.lineId === 'string' ? body.lineId : '';
      if (!lineId) return NextResponse.json({ error: 'Missing lineId' }, { status: 400 });
      await editReceiptLineForOwner(supabase, {
        lineId,
        qty: Number(body.qty),
        unitCost: Number(body.unitCost),
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'resolve_line') {
      const lineId = typeof body.lineId === 'string' ? body.lineId : '';
      const lineAction = body.lineAction as LineAction;
      if (!lineId || !VALID_LINE_ACTIONS.includes(lineAction)) {
        return NextResponse.json({ error: 'Invalid resolve request' }, { status: 400 });
      }
      await resolveReceiptLineForOwner(supabase, {
        lineId,
        action: lineAction,
        productId: typeof body.productId === 'string' ? body.productId : undefined,
        qty: body.qty !== undefined ? Number(body.qty) : undefined,
        unitCost: body.unitCost !== undefined ? Number(body.unitCost) : undefined,
        editor,
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'split_line') {
      const lineId = typeof body.lineId === 'string' ? body.lineId : '';
      if (!lineId || !Array.isArray(body.splits)) {
        return NextResponse.json({ error: 'Invalid split request' }, { status: 400 });
      }
      await splitReceiptLine(supabase, {
        lineId,
        splits: body.splits as ReceiptLineSplitInput[],
        editor,
        allowNotInList: true,
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'unmatch_line') {
      const lineId = typeof body.lineId === 'string' ? body.lineId : '';
      if (!lineId.trim()) return NextResponse.json({ error: 'Missing lineId' }, { status: 400 });
      // Owners see the "received on another purchase" hint here and may still re-open.
      await unmatchReceiptLine(supabase, { lineId: lineId.trim() }, { allowReceivedElsewhere: true });
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to update';
    console.error('Counter-check PATCH failed:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
