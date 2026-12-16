import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getPublicShopCatalog } from '@/lib/services/shop/shop-catalog-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const search = url.searchParams.get('q') || '';
    const category = url.searchParams.get('cat') || '';
    const limit = Number(url.searchParams.get('limit') || 60);
    const data = await getPublicShopCatalog(supabase, { search, category, limit });
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load catalog' },
      { status: 500 }
    );
  }
}
