import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { formatDateParam } from '@/lib/services/report-orders-service';
import { getSalesPerformanceReport } from '@/lib/services/sales-performance/sales-performance-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const serviceClient = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function defaultMonthRange(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: formatDateParam(from), to: formatDateParam(now) };
}

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!caller.isManagement) {
      return NextResponse.json(
        { error: 'Sales Scorecard is currently restricted to Owner/Admin accounts.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const defaults = defaultMonthRange();
    const rawFrom = searchParams.get('from');
    const rawTo = searchParams.get('to');

    const from = rawFrom && DATE_RE.test(rawFrom) ? rawFrom : defaults.from;
    const to = rawTo && DATE_RE.test(rawTo) ? rawTo : defaults.to;

    const data = await getSalesPerformanceReport(serviceClient, { from, to });
    return NextResponse.json(data);
  } catch (err) {
    console.error('GET /api/reports/sales-performance error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load sales scorecard' },
      { status: 500 }
    );
  }
}
