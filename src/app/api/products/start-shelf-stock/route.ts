import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { startShelfStockForNewProducts } from '@/lib/services/inventory/shelf-stock-ledger';

export const dynamic = 'force-dynamic';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(req: Request) {
  try {
    const sessionClient = await createSessionClient();
    const { data: { user } } = await sessionClient.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const roles = staffRolesOf(user);
    const allowed = ['owner', 'admin', 'inventory'].some((r) => roles.includes(r));
    if (!allowed) {
      return NextResponse.json(
        { error: 'Only Owner, Admin, and Inventory accounts can initialize shelf stock.' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const { productIds, actorName } = body as { productIds?: unknown; actorName?: unknown };

    if (!Array.isArray(productIds) || productIds.length === 0 || !productIds.every((id) => typeof id === 'string' && id.trim().length > 0)) {
      return NextResponse.json({ error: 'productIds must be a non-empty array of strings.' }, { status: 400 });
    }

    const effectiveActor =
      (typeof actorName === 'string' && actorName.trim()) || user.email || 'Staff';

    const started = await startShelfStockForNewProducts(supabase, productIds, {
      actorName: effectiveActor,
      reason: 'Initial shelf stock for new product',
    });

    return NextResponse.json({ success: true, started });
  } catch (error: any) {
    console.error('Error in POST /api/products/start-shelf-stock:', error);
    return NextResponse.json({ error: error?.message || 'Internal server error' }, { status: 500 });
  }
}
