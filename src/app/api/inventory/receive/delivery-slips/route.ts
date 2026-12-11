import { NextResponse } from 'next/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import type { DeliverySlipDaysOption } from '@/types';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { listDeliverySlips } from '@/lib/services/delivery-slip-service';
import { getSuggestionsForReceiptLines } from '@/lib/services/receipt-suggestion-service';

export const dynamic = 'force-dynamic';

const supabaseAdmin = createAdminClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);

const VALID_DAYS = new Set<DeliverySlipDaysOption>(['3', '7', '14', '30']);

/**
 * Staff-safe Delivery Slips from snapped receipts (Owner/Admin/Inventory only).
 * Returns item names and expected/received quantities only — never suppliers,
 * costs, or receipt photos.
 */
export async function GET(req: Request) {
  try {
    const sessionClient = await createSessionClient();
    const {
      data: { user },
    } = await sessionClient.auth.getUser();

    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

    const roles = staffRolesOf(user);
    const allowed = roles.includes('owner') || roles.includes('admin') || roles.includes('inventory');
    if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const { searchParams } = new URL(req.url);
    const suggestionsFor = searchParams.get('suggestionsFor');
    if (suggestionsFor) {
      const suggestionsByLine = await getSuggestionsForReceiptLines(supabaseAdmin, suggestionsFor, {
        includeNotInList: false,
      });
      return NextResponse.json({ suggestionsByLine });
    }

    const receiptId = searchParams.get('receiptId') || undefined;
    const rawDays = searchParams.get('days') as DeliverySlipDaysOption | null;
    const days: DeliverySlipDaysOption = rawDays && VALID_DAYS.has(rawDays) ? rawDays : '7';

    const slips = await listDeliverySlips(supabaseAdmin, {
      days,
      receiptId,
      includeReceiveMeta: !receiptId,
    });
    return NextResponse.json({ slips });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to load delivery slips';
    console.error('Delivery slips GET failed:', error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
