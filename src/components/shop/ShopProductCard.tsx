'use client';

import React from 'react';
import Link from 'next/link';
import { Flame, Sparkles } from 'lucide-react';
import { ShopImage } from '@/components/shop/ShopImage';
import { useShopCart } from '@/components/shop/ShopCartContext';
import type { ShopProductItem } from '@/types';

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

interface ShopProductCardProps {
  item: ShopProductItem;
  priority?: boolean;
}

export function ShopProductCard({ item, priority = false }: ShopProductCardProps) {
  const { withToken } = useShopCart();
  const primaryVariant = item.variants[0];
  const discountPct =
    primaryVariant?.salePrice && primaryVariant.regularPrice > primaryVariant.salePrice
      ? Math.round(
          ((primaryVariant.regularPrice - primaryVariant.salePrice) / primaryVariant.regularPrice) * 100
        )
      : 0;

  return (
    <Link
      href={withToken(`/shop/p/${item.id}`)}
      className="group flex flex-col overflow-hidden rounded-2xl border border-[#E8E1D5] bg-white shadow-[0_1px_3px_rgba(27,54,93,0.06)] transition-shadow active:scale-[0.99]"
    >
      <div className="relative aspect-square w-full overflow-hidden bg-[#F8F5F0]">
        <ShopImage
          src={item.images[0]}
          alt={item.name}
          sizes="(max-width: 640px) 46vw, 280px"
          className="object-contain p-2 transition-transform duration-300 group-hover:scale-[1.03]"
          priority={priority}
        />

        <div className="pointer-events-none absolute left-2 top-2 flex flex-col items-start gap-1">
          {item.hasSale && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-[#C83E2B] px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-white shadow-2xs">
              <Sparkles className="h-2.5 w-2.5" />
              {discountPct >= 5 ? `-${discountPct}%` : 'SALE'}
            </span>
          )}
          {item.isInductionReady && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-[#1B365D]/90 px-1.5 py-0.5 text-[10px] font-semibold text-white">
              <Flame className="h-2.5 w-2.5 text-[#FBBF24]" />
              Induction
            </span>
          )}
        </div>

        {item.isInStock === false && (
          <span className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-white/95 px-1.5 py-0.5 text-[10px] font-semibold text-[#78716C] border border-[#E8E1D5]">
            Pre-order
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
        <h3 className="line-clamp-2 min-h-[36px] text-[13px] font-semibold leading-snug text-[#1C1917]">
          {item.name}
        </h3>

        <div className="space-y-1">
          <div className="flex items-baseline justify-between gap-1">
            <div className="flex items-baseline gap-1.5">
              <span className="font-[var(--font-shop-display)] text-[16px] font-extrabold text-[#C83E2B]">
                {item.minPrice === item.maxPrice
                  ? peso(item.minPrice)
                  : `${peso(item.minPrice)}+`}
              </span>
              {primaryVariant?.salePrice !== null && primaryVariant && (
                <span className="text-[11px] text-[#8A8177] line-through">
                  {peso(primaryVariant.regularPrice)}
                </span>
              )}
            </div>
            {item.variants.length > 1 && (
              <span className="shrink-0 rounded-md bg-[#F4EFE6] px-1.5 py-0.5 text-[10px] font-semibold text-[#57534E]">
                {item.variants.length} options
              </span>
            )}
          </div>

          <div className="text-[10px] font-medium text-[#6B635B]">
            COD · 20% Lay-away
          </div>
        </div>
      </div>
    </Link>
  );
}
