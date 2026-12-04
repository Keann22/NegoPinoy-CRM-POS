import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { isStaffUser, staffRolesOf } from '@/lib/auth/staff-roles';
import { getCashBoxOverview } from '@/lib/services/cash-box/cash-box-service';
import {
  acknowledgeCashCount,
  confirmWalkInCash,
  disputeWalkInCash,
  notifyCashierIntake,
  recordCashCount,
  recordCashExpense,
  recordCashTopUp,
  reviewCashExpense,
  reviewCashTurnover,
  submitCashTurnover,
} from '@/lib/services/cash-box/cash-box-mutations';

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

async function getCaller() {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user || !isStaffUser(user)) return null;
  const roles = staffRolesOf(user);
  const meta = user.user_metadata || {};
  const name = `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || user.email || 'Staff';
  return {
    id: user.id,
    name,
    isManagement: roles.includes('owner') || roles.includes('admin'),
    isCashier: roles.includes('cashier'),
  };
}

export async function GET() {
  try {
    const caller = await getCaller();
    if (!caller || (!caller.isManagement && !caller.isCashier)) {
      return NextResponse.json({ error: 'Access restricted to Cashiers and Owners.' }, { status: 403 });
    }
    const overview = await getCashBoxOverview(serviceClient());
    return NextResponse.json(overview);
  } catch (err: unknown) {
    console.error('Cash box GET error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load Office Cash Box' },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const caller = await getCaller();
    if (!caller) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action || '');
    const supabase = serviceClient();

    if (action === 'notify_cashier_intake') {
      await notifyCashierIntake(supabase, String(body.paymentId || ''));
      return NextResponse.json({ ok: true });
    }

    if (!caller.isManagement && !caller.isCashier) {
      return NextResponse.json({ error: 'Only Cashiers or Owners can perform this action.' }, { status: 403 });
    }

    const actor = { id: caller.id, name: caller.name };

    if (action === 'confirm_walkin_cash') {
      await confirmWalkInCash(supabase, String(body.paymentId || ''), actor);
      return NextResponse.json({ ok: true });
    }
    if (action === 'dispute_walkin_cash') {
      await disputeWalkInCash(supabase, String(body.paymentId || ''), String(body.reason || ''), actor);
      return NextResponse.json({ ok: true });
    }
    if (action === 'record_cash_expense') {
      await recordCashExpense(
        supabase,
        {
          amount: Number(body.amount),
          category: String(body.category || 'Other'),
          description: String(body.description || ''),
          proofUrl: body.proofUrl ? String(body.proofUrl) : null,
        },
        actor,
      );
      return NextResponse.json({ ok: true });
    }
    if (action === 'submit_turnover') {
      await submitCashTurnover(
        supabase,
        {
          amount: Number(body.amount),
          destination: String(body.destination || ''),
          proofUrl: body.proofUrl ? String(body.proofUrl) : null,
          notes: body.notes ? String(body.notes) : undefined,
          coveredPaymentIds: Array.isArray(body.coveredPaymentIds) ? body.coveredPaymentIds.map(String) : [],
        },
        actor,
      );
      return NextResponse.json({ ok: true });
    }
    if (action === 'record_count') {
      const res = await recordCashCount(
        supabase,
        Number(body.actualBalance),
        body.notes ? String(body.notes) : undefined,
        actor,
      );
      return NextResponse.json({ ok: true, ...res });
    }

    // Owner / Admin only actions below
    if (!caller.isManagement) {
      return NextResponse.json({ error: 'Only Owners/Admins can approve or adjust this.' }, { status: 403 });
    }

    if (action === 'review_turnover') {
      const decision = body.decision === 'reject' ? 'reject' : 'confirm';
      await reviewCashTurnover(
        supabase,
        String(body.turnoverId || ''),
        decision,
        body.rejectionReason ? String(body.rejectionReason) : undefined,
        actor,
      );
      return NextResponse.json({ ok: true });
    }
    if (action === 'review_expense') {
      const decision = body.decision === 'cash_box_only' ? 'cash_box_only' : 'post_to_expenses';
      await reviewCashExpense(supabase, String(body.ledgerId || ''), decision, actor);
      return NextResponse.json({ ok: true });
    }
    if (action === 'record_topup') {
      const entryType = body.entryType === 'opening_balance' ? 'opening_balance' : 'cash_topup';
      await recordCashTopUp(
        supabase,
        {
          entryType,
          amount: Number(body.amount),
          description: body.description ? String(body.description) : undefined,
        },
        actor,
      );
      return NextResponse.json({ ok: true });
    }
    if (action === 'acknowledge_count') {
      await acknowledgeCashCount(supabase, String(body.countId || ''), actor);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (err: unknown) {
    console.error('Cash box POST error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Cash Box action failed' },
      { status: 400 },
    );
  }
}
