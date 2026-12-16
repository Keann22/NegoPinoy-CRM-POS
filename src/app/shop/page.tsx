import type { Metadata } from 'next';
import { createClient } from '@supabase/supabase-js';
import { ShopCatalogView } from '@/components/shop/ShopCatalogView';
import { getPublicShopCatalog } from '@/lib/services/shop/shop-catalog-service';
import { resolveShopSession } from '@/lib/services/shop/shop-order-session';
import { getPersonalizedShopSuggestions } from '@/lib/services/shop/shop-recommendation-service';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Negosyanteng Pinoy — Official Messenger Shop',
  description:
    'Piliin ang produkto at mag-order direkta sa Messenger (COD Nationwide, 20% Lay-away, Installment).',
};

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export default async function ShopCatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; q?: string; cat?: string }>;
}) {
  const sp = await searchParams;
  const [{ items, categories }, session, suggestions] = await Promise.all([
    getPublicShopCatalog(supabase, { search: sp.q, category: sp.cat, limit: 150 }),
    resolveShopSession(supabase, sp.t),
    getPersonalizedShopSuggestions(supabase, {
      token: sp.t,
      mode: 'home',
      limit: 8,
    }),
  ]);

  return (
    <ShopCatalogView
      initialItems={items}
      categories={categories}
      session={session}
      suggestions={suggestions}
    />
  );
}
