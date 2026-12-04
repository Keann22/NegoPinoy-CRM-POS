import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { listProductSpecsQueue, saveFamilySpecs } from '@/lib/services/products/product-specs-service';
import type { SaveFamilySpecsPayload } from '@/types';

export const dynamic = 'force-dynamic';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function getSpecsCaller(): Promise<{ name: string } | null> {
  const sessionClient = await createSessionClient();
  const { data: { user } } = await sessionClient.auth.getUser();
  if (!user) return null;
  const roles = staffRolesOf(user);
  // Owner, Admin, and Inventory only (Sales cannot edit product specs).
  const allowed = roles.some((r) => r === 'owner' || r === 'admin' || r === 'inventory');
  if (!allowed) return null;
  const meta = (user.user_metadata || {}) as { first_name?: string; last_name?: string };
  const name = `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || user.email || 'Staff';
  return { name };
}

export async function GET(req: Request) {
  try {
    const caller = await getSpecsCaller();
    if (!caller) {
      return NextResponse.json({ error: 'Only Owner, Admin, and Inventory staff can manage product specs.' }, { status: 403 });
    }
    const params = new URL(req.url).searchParams;
    const scope = params.get('scope') === 'all' ? 'all' : 'top50';
    const rawStatus = params.get('status');
    const status = rawStatus === 'done' || rawStatus === 'all' ? rawStatus : 'missing';
    const category = params.get('category') || 'all';
    const search = params.get('search') || '';
    const page = Number(params.get('page') || 1);
    const pageSize = Number(params.get('pageSize') || 20);

    const data = await listProductSpecsQueue(supabaseAdmin, {
      scope,
      status,
      category,
      search,
      page,
      pageSize,
    });
    return NextResponse.json(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('GET /api/products/specs:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getSpecsCaller();
    if (!caller) {
      return NextResponse.json({ error: 'Only Owner, Admin, and Inventory staff can save product specs.' }, { status: 403 });
    }
    const body = (await req.json()) as SaveFamilySpecsPayload;
    const family = await saveFamilySpecs(supabaseAdmin, body, caller.name);
    return NextResponse.json({ family });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('POST /api/products/specs:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
