import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { CopilotError, listOrderActions } from '@/lib/services/messenger-ai/messenger-copilot-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const params = new URL(req.url).searchParams;
    const orderId = params.get('orderId')?.trim();
    if (!orderId) return NextResponse.json({ error: 'orderId is required.' }, { status: 400 });

    const actionId = params.get('actionId')?.trim() || null;
    const persistProof = params.get('persistProof') === '1';

    const data = await listOrderActions(supabase, caller, orderId, { actionId, persistProof });
    return NextResponse.json(data);
  } catch (err) {
    const status = err instanceof CopilotError ? err.status : 500;
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status });
  }
}
