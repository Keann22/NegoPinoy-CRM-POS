import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  CustomerAssignmentError,
  getCustomerAssignmentHistory,
  listAssignableSalesAgents,
  reassignCustomers,
} from '@/lib/services/customers/customer-assignment-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function fail(err: unknown) {
  const status = err instanceof CustomerAssignmentError ? err.status : 500;
  return NextResponse.json(
    { error: err instanceof Error ? err.message : String(err) },
    { status }
  );
}

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const params = new URL(req.url).searchParams;
    const customerId = params.get('customerId') || undefined;
    const includeCounts = params.get('counts') === 'true';

    const [agents, history] = await Promise.all([
      listAssignableSalesAgents(supabase, includeCounts),
      customerId ? getCustomerAssignmentHistory(supabase, customerId) : Promise.resolve(undefined),
    ]);

    return NextResponse.json({ agents, ...(history ? { history } : {}) });
  } catch (err) {
    return fail(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    if (!caller.isManagement) {
      return NextResponse.json(
        { error: 'Only Admins/Owners can assign or reassign customers.' },
        { status: 403 }
      );
    }

    const body = (await req.json()) as {
      customerId?: string;
      customerIds?: string[];
      toAgentId?: string | null;
      transferOpenOrders?: boolean;
      reason?: string | null;
    };

    const customerIds = body.customerIds?.length
      ? body.customerIds
      : body.customerId
      ? [body.customerId]
      : [];

    const result = await reassignCustomers(
      supabase,
      {
        customerIds,
        toAgentId: body.toAgentId ?? null,
        transferOpenOrders: body.transferOpenOrders,
        reason: body.reason ?? null,
      },
      caller
    );

    return NextResponse.json(result);
  } catch (err) {
    return fail(err);
  }
}
