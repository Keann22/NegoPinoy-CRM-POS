import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import {
  getIrregularCountMonitorReport,
  saveIrregularFlagReviews,
} from '@/lib/services/inventory/irregular-count-monitor-service';

export const dynamic = 'force-dynamic';

const serviceSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function ownerOrError() {
  const sessionClient = await createSessionClient();
  const {
    data: { user },
  } = await sessionClient.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  const roles = staffRolesOf(user);
  if (!roles.includes('owner') && !roles.includes('admin')) {
    return {
      error: NextResponse.json(
        { error: 'Only Owner or Admin accounts can access the irregular count monitor.' },
        { status: 403 }
      ),
    };
  }
  const meta = (user.user_metadata || {}) as { first_name?: string; last_name?: string };
  const name = `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || user.email || 'Owner';
  return { user: { id: user.id, name } };
}

export async function GET(req: Request) {
  try {
    const auth = await ownerOrError();
    if (auth.error) return auth.error;

    const { searchParams } = new URL(req.url);
    const days = Math.min(60, Math.max(1, Number(searchParams.get('days')) || 14));

    const report = await getIrregularCountMonitorReport(serviceSupabase, days);
    return NextResponse.json(report);
  } catch (err) {
    console.error('Error fetching irregular count monitor report:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

/** Owner marks flags Reviewed, or as sent to Recount: { flags: [{ id, flaggedAt, productId }], outcome }. */
export async function POST(req: Request) {
  try {
    const auth = await ownerOrError();
    if (auth.error) return auth.error;
    const body = await req.json();
    const flags = Array.isArray(body?.flags) ? body.flags.slice(0, 200) : [];
    const outcome = body?.outcome === 'recount' ? 'recount' : 'reviewed';
    if (flags.length === 0) {
      return NextResponse.json({ error: 'No flags given.' }, { status: 400 });
    }
    const saved = await saveIrregularFlagReviews(serviceSupabase, flags, outcome, auth.user!);
    return NextResponse.json({ ok: true, saved });
  } catch (err) {
    console.error('Error saving irregular count review:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
