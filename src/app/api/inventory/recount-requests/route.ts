import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { isManagementUser } from '@/lib/services/purchase-summary-service';
import { completeRecount, createRecountBatch, isRecountAssignee, listOpenRecounts, listRecountPage, RecountError } from '@/lib/services/inventory/recount-request-service';
import { leafVariantsOf } from '@/lib/services/variant-receive-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

async function getCaller() {
  const sessionClient = await createSessionClient();
  const { data: { user } } = await sessionClient.auth.getUser();
  if (!user) return null;
  const meta: any = user.user_metadata || {};
  return {
    name: `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || user.email || 'Jas',
    isAssignee: isRecountAssignee(user.email),
    isManagement: isManagementUser(user),
  };
}

// Open recount requests, for the sticky pop-up on Jas's accounts. Everyone else gets none.
// ?view=page: the Pabilang page (Jas and the owners), counted lines included.
export async function GET(req: Request) {
  try {
    const caller = await getCaller();
    if (new URL(req.url).searchParams.get('view') === 'page') {
      if (!caller || !(caller.isAssignee || caller.isManagement)) return NextResponse.json({ rows: [], canCount: false });
      return NextResponse.json({ rows: await listRecountPage(supabase), canCount: true });
    }
    if (!caller?.isAssignee) return NextResponse.json({ requests: [] });
    return NextResponse.json({ requests: await listOpenRecounts(supabase) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

// Save one product's Unit 1 count: { id, unit1 }, or create a recount batch: { action: 'create', productId | productIds, message }.
export async function POST(req: Request) {
  try {
    const caller = await getCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    const body = await req.json();

    if (body.action === 'create') {
      if (!caller.isManagement) {
        return NextResponse.json({ error: 'Only owners/admins can request a recount.' }, { status: 403 });
      }
      const rawIds: unknown[] = Array.isArray(body.productIds)
        ? body.productIds
        : body.productId
          ? [body.productId]
          : [];
      const requestedIds = Array.from(
        new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))
      );
      const message = String(body.message || '').trim();
      if (requestedIds.length === 0 || !message) {
        return NextResponse.json({ error: 'Product and message are required.' }, { status: 400 });
      }

      // Stock never sits on a product that has variants (a short delivery on a
      // line bought as "17 x SDD-8" names the main product). Count each variant
      // instead, the same way Receiving splits such a line.
      const variantsOf = await leafVariantsOf(supabase, requestedIds);
      const productIds = Array.from(new Set(
        requestedIds.flatMap((id) => variantsOf.get(id)?.map((v) => v.id) ?? [id])
      ));
      const expandedToVariants = requestedIds.some((id) => variantsOf.has(id));

      const { data: existingOpen, error: openErr } = await supabase
        .from('recount_requests')
        .select('product_id')
        .eq('status', 'open')
        .in('product_id', productIds);
      if (openErr) throw openErr;

      const openSet = new Set((existingOpen || []).map((r: any) => String(r.product_id)));
      const toCreate = productIds.filter((id) => !openSet.has(id));
      if (toCreate.length === 0) {
        return NextResponse.json({ ok: true, alreadyOpen: true, expandedToVariants });
      }

      const batchId = await createRecountBatch(supabase, toCreate, message, caller.name);
      return NextResponse.json({ ok: true, batchId, alreadyOpen: false, created: toCreate.length, expandedToVariants });
    }

    if (!(caller.isAssignee || caller.isManagement)) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    await completeRecount(supabase, { id: String(body.id), unit1: body.unit1, actorName: caller.name });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const status = e instanceof RecountError ? 400 : 500;
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status });
  }
}
