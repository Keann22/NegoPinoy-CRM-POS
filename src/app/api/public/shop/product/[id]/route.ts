import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getPublicShopProduct } from '@/lib/services/shop/shop-catalog-service';
import { resolveShopSession } from '@/lib/services/shop/shop-order-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const token = new URL(req.url).searchParams.get('t');
    const [product, session] = await Promise.all([
      getPublicShopProduct(supabase, id),
      resolveShopSession(supabase, token),
    ]);
    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }
    return NextResponse.json({ product, session });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load product' },
      { status: 500 }
    );
  }
}
