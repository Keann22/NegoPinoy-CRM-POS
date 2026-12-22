import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { CopilotError } from '@/lib/services/messenger-ai/messenger-copilot-service';
import { listOrderActionBadges } from '@/lib/services/messenger-ai/messenger-order-badges';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET() {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    const data = await listOrderActionBadges(supabase, caller);
    return NextResponse.json(data);
  } catch (err) {
    const status = err instanceof CopilotError ? err.status : 500;
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status });
  }
}
