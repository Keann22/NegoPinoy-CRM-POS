import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isStaffUser } from '@/lib/auth/staff-roles';
import { isDemoMode, parseDemoRole, type DemoRoleKey } from '@/lib/demo/demo-config';

export const dynamic = 'force-dynamic';

function credentialsForRole(role: DemoRoleKey): { email: string; password: string } | null {
  const upper = role.toUpperCase();
  const email = process.env[`DEMO_${upper}_EMAIL`]?.trim();
  const password = process.env[`DEMO_${upper}_PASSWORD`];
  if (!email || !password) return null;
  return { email, password };
}

export async function POST(req: Request) {
  if (!isDemoMode()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let body: { role?: string } = {};
  try {
    body = (await req.json()) as { role?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const role = parseDemoRole(body.role);
  if (!role) {
    return NextResponse.json({ error: 'Invalid demo role' }, { status: 400 });
  }

  const creds = credentialsForRole(role);
  if (!creds) {
    return NextResponse.json(
      { error: `Demo credentials for "${role}" are not configured on the server.` },
      { status: 500 },
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: creds.email,
    password: creds.password,
  });

  if (error || !data.user) {
    return NextResponse.json(
      { error: error?.message || 'Demo login failed' },
      { status: 401 },
    );
  }

  if (!isStaffUser(data.user)) {
    await supabase.auth.signOut();
    return NextResponse.json(
      { error: 'Configured demo user is missing a staff role in app_metadata.' },
      { status: 403 },
    );
  }

  return NextResponse.json({ ok: true, role });
}
