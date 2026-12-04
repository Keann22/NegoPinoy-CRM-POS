import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { CopilotError } from '@/lib/services/messenger-ai/messenger-context-builder';
import {
  claimCardCustomer,
  getClaimOptions,
  markCardNotMine,
  searchClaimCustomers,
} from '@/lib/services/messenger-ai/copilot-claim-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function fail(err: unknown) {
  const status = err instanceof CopilotError ? err.status : 500;
  return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status });
}

/** Sales agents only: owners assign customers from Customer CRM (Admin/Owner reassignment). */
async function salesCaller() {
  const caller = await getTaskCaller();
  if (!caller) return { error: NextResponse.json({ error: 'Not allowed' }, { status: 403 }) };
  if (!caller.isSales || caller.isManagement) {
    return { error: NextResponse.json({ error: 'Only sales agents can claim customers here. Owners assign them from Customers.' }, { status: 403 }) };
  }
  return { caller };
}

/** GET ?actionId=…[&q=…]: the chat's record and matching profiles, or a name/phone search. */
export async function GET(req: Request) {
  try {
    const { caller, error } = await salesCaller();
    if (!caller) return error;
    const params = new URL(req.url).searchParams;
    const actionId = params.get('actionId') || '';
    if (!actionId) return NextResponse.json({ error: 'actionId is required' }, { status: 400 });
    const q = params.get('q');
    if (q !== null) return NextResponse.json({ customers: await searchClaimCustomers(supabase, actionId, q) });
    return NextResponse.json(await getClaimOptions(supabase, actionId));
  } catch (err) {
    return fail(err);
  }
}

/** POST { action: 'claim', actionId, customerId|null, mergeAccounts? } or { action: 'not_mine', actionId }. */
export async function POST(req: Request) {
  try {
    const { caller, error } = await salesCaller();
    if (!caller) return error;
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      actionId?: string;
      customerId?: string | null;
      mergeAccounts?: boolean;
    };
    if (!body.actionId) return NextResponse.json({ error: 'actionId is required' }, { status: 400 });

    if (body.action === 'not_mine') {
      await markCardNotMine(supabase, body.actionId, caller);
      return NextResponse.json({ ok: true });
    }
    if (body.action === 'claim') {
      const session = await createSessionClient();
      const result = await claimCardCustomer(
        supabase,
        session,
        { actionId: body.actionId, customerId: body.customerId ?? null, mergeAccounts: Boolean(body.mergeAccounts) },
        caller
      );
      return NextResponse.json(result);
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err) {
    return fail(err);
  }
}
