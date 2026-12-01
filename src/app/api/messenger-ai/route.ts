import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  CopilotError,
  dismissStalePendingActions,
  getCopilotDashboardData,
  listPopupActions,
  listQueueActions,
  runThrottledAutoScan,
  scanAndAnalyzeBursts,
  searchCatalogVariants,
} from '@/lib/services/messenger-ai/messenger-copilot-service';
import { searchOrdersForCopilot } from '@/lib/services/messenger-ai/messenger-card-helpers';
import { gradePendingChecksFromSales } from '@/lib/services/messenger-ai/messenger-sales-grader';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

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

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const params = new URL(req.url).searchParams;
    const view = params.get('view') || 'popup';

    if (view === 'variants') {
      const q = params.get('q') || '';
      return NextResponse.json({ variants: await searchCatalogVariants(supabase, q) });
    }

    if (view === 'orders') {
      return NextResponse.json({ orders: await searchOrdersForCopilot(supabase, params.get('q') || '') });
    }

    if (view === 'dashboard') {
      if (!caller.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
      return NextResponse.json(await getCopilotDashboardData(supabase));
    }

    if (view === 'queue') {
      return NextResponse.json({ actions: await listQueueActions(supabase, caller) });
    }

    await runThrottledAutoScan(supabase).catch(() => false);
    return NextResponse.json({ actions: await listPopupActions(supabase, caller) });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    // Scan Recent Chats lives on the owners' Copilot dashboard; each scan costs Gemini calls.
    if (!caller.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      olderThanHours?: number;
      maxBursts?: number;
      quietSeconds?: number;
      lookbackHours?: number;
    };

    if (body.action === 'dismiss_stale') {
      const res = await dismissStalePendingActions(supabase, body.olderThanHours ?? 24);
      return NextResponse.json(res);
    }

    if (body.action === 'grade_from_sales') {
      const res = await gradePendingChecksFromSales(supabase, caller.name);
      return NextResponse.json(res);
    }

    const result = await scanAndAnalyzeBursts(supabase, {
      maxBursts: body.maxBursts,
      quietSeconds: body.quietSeconds,
      lookbackHours: body.lookbackHours,
    });
    return NextResponse.json(result);
  } catch (err) {
    return fail(err);
  }
}
