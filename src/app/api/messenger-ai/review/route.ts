import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { CopilotError, reviewCopilotAction } from '@/lib/services/messenger-ai/messenger-copilot-service';
import { closeCardAsHandled } from '@/lib/services/messenger-ai/messenger-card-helpers';
import { handBackFromCard } from '@/lib/services/messenger-ai/escalation-card-state';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { isStaffUser, staffRoleNames } from '@/lib/auth/staff-roles';
import { isManagementUser } from '@/lib/services/purchase-summary-service';
import type { ExecutorCaller } from '@/lib/services/messenger-ai/messenger-action-executor';
import type { CopilotActionPayload, HandledReason, MessengerAiErrorCategory, MessengerAiVerdict } from '@/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/** Signed-in staff member; canCancel matches /api/orders/cancel (Sales or owners). */
async function getCaller(): Promise<(ExecutorCaller & { isSales: boolean }) | null> {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user || !isStaffUser(user)) return null;
  const meta: Record<string, unknown> = user.user_metadata || {};
  const isManagement = isManagementUser(user);
  const isSales = staffRoleNames(user).includes('Sales');
  return {
    id: user.id,
    name: `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || user.email || 'Staff',
    isManagement,
    isSales,
    canCancel: isManagement || isSales,
  };
}

export async function POST(req: Request) {
  try {
    const caller = await getCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const body = (await req.json()) as {
      actionId?: string;
      verdict?: MessengerAiVerdict;
      finalPayload?: CopilotActionPayload;
      errorCategory?: MessengerAiErrorCategory | null;
      staffNote?: string | null;
      handledReason?: HandledReason;
      checkOnly?: boolean;
      appliedVia?: 'form';
      formResult?: { paymentIds?: string[]; transferId?: string | null; orderId?: string | null; linkCustomerId?: string | null; summary?: string | null };
    };

    // "Already handled": closes the card with no lesson (staff did it outside Copilot).
    if (body.actionId && body.handledReason) {
      if (body.handledReason === 'handed_back_to_bot' || body.handledReason === 'agent_keeps_chat') {
        await handBackFromCard(supabase, body.actionId, body.handledReason, caller);
        return NextResponse.json({ ok: true });
      }
      await closeCardAsHandled(supabase, body.actionId, body.handledReason, caller);
      return NextResponse.json({ ok: true });
    }

    const effectiveVerdict: MessengerAiVerdict | undefined =
      body.verdict ?? (body.appliedVia === 'form' ? 'correct' : undefined);
    if (!body.actionId || !effectiveVerdict) {
      return NextResponse.json({ error: 'actionId and verdict are required.' }, { status: 400 });
    }
    if (!['correct', 'edited', 'rejected'].includes(effectiveVerdict)) {
      return NextResponse.json({ error: 'Invalid verdict.' }, { status: 400 });
    }

    const result = await reviewCopilotAction(supabase, {
      actionId: body.actionId,
      verdict: effectiveVerdict,
      finalPayload: body.finalPayload,
      errorCategory: body.errorCategory ?? null,
      staffNote: body.staffNote ?? null,
      checkOnly: Boolean(body.checkOnly),
      appliedVia: body.appliedVia,
      formResult: body.formResult,
      caller,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const status = err instanceof CopilotError ? err.status : 500;
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status });
  }
}
