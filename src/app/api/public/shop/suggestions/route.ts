import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getPersonalizedShopSuggestions } from '@/lib/services/shop/shop-recommendation-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const token = url.searchParams.get('t');
    const rawMode = url.searchParams.get('mode');
    const mode: 'home' | 'product' | 'cart' =
      rawMode === 'product' || rawMode === 'cart' ? rawMode : 'home';
    const anchorProductId = url.searchParams.get('anchor');
    const excludeRaw = url.searchParams.get('exclude') || '';
    const excludeProductIds = excludeRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30);
    const limit = Math.max(1, Math.min(12, Number(url.searchParams.get('limit') || 6)));

    const result = await getPersonalizedShopSuggestions(supabase, {
      token,
      anchorProductId,
      excludeProductIds,
      mode,
      limit,
    });

    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, max-age=30' },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load suggestions' },
      { status: 500 }
    );
  }
}
