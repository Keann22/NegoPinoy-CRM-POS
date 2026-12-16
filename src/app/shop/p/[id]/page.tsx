import type { Metadata } from 'next';
import Link from 'next/link';
import { createClient } from '@supabase/supabase-js';
import { ShopProductView } from '@/components/shop/ShopProductView';
import { getPublicShopProduct } from '@/lib/services/shop/shop-catalog-service';
import { resolveShopSession } from '@/lib/services/shop/shop-order-session';
import { getPersonalizedShopSuggestions } from '@/lib/services/shop/shop-recommendation-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const product = await getPublicShopProduct(supabase, id);
  if (!product) {
    return { title: 'Product Not Found | Negosyanteng Pinoy' };
  }
  const priceLabel =
    product.minPrice === product.maxPrice
      ? `₱${Math.round(product.minPrice).toLocaleString('en-PH')}`
      : `₱${Math.round(product.minPrice).toLocaleString('en-PH')} - ₱${Math.round(product.maxPrice).toLocaleString('en-PH')}`;
  const title = `${product.name} (${priceLabel}) | Negosyanteng Pinoy`;
  const description =
    product.description?.slice(0, 140) ||
    `Order ${product.name} (${priceLabel}) — COD, 20% Lay-away, or Installment via Messenger.`;
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: product.images[0] ? [{ url: product.images[0] }] : [],
    },
  };
}

export default async function ShopProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [product, session, suggestions] = await Promise.all([
    getPublicShopProduct(supabase, id),
    resolveShopSession(supabase, sp.t),
    getPersonalizedShopSuggestions(supabase, {
      token: sp.t,
      anchorProductId: id,
      excludeProductIds: [id],
      mode: 'product',
      limit: 6,
    }),
  ]);

  if (!product) {
    return (
      <div className="space-y-3 rounded-2xl border border-[#E8E1D5] bg-white p-6 text-center text-sm">
        <p className="font-semibold text-[#1C1917]">Hindi makita ang produktong ito.</p>
        <Link
          href={sp.t ? `/shop?t=${encodeURIComponent(sp.t)}` : '/shop'}
          className="inline-block rounded-xl bg-[#C83E2B] px-4 py-2.5 text-xs font-bold text-white"
        >
          Tingnan ang ibang produkto
        </Link>
      </div>
    );
  }

  return <ShopProductView product={product} session={session} suggestions={suggestions} />;
}
