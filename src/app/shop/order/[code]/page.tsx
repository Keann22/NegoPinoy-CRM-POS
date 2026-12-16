import Link from 'next/link';
import { createClient } from '@supabase/supabase-js';
import { ShopOrderConfirmationView } from '@/components/shop/ShopOrderConfirmationView';
import { getPublicShopOrderStatus } from '@/lib/services/shop/shop-order-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export default async function ShopOrderStatusPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ t?: string; r?: string }>;
}) {
  const [{ code }, sp] = await Promise.all([params, searchParams]);
  const order = await getPublicShopOrderStatus(supabase, code, sp.t, sp.r);

  if (!order) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm space-y-3">
        <p className="font-semibold text-slate-800">Hindi makita ang order na ito.</p>
        <Link
          href={sp.t ? `/shop?t=${encodeURIComponent(sp.t)}` : '/shop'}
          className="inline-block rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white"
        >
          Bumalik sa Shop
        </Link>
      </div>
    );
  }

  return <ShopOrderConfirmationView order={order} token={sp.t} />;
}
