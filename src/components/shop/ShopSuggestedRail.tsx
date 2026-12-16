'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, Plus, Sparkles } from 'lucide-react';
import { ShopImage } from '@/components/shop/ShopImage';
import { useShopCart } from '@/components/shop/ShopCartContext';
import type { ShopSuggestedProduct, ShopSuggestionsResponse } from '@/types';

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

function badgeClasses(reasonKind: ShopSuggestedProduct['reasonKind']): string {
  switch (reasonKind) {
    case 'past_inquiry':
    case 'ad_interest':
      return 'bg-[#EEF3FA] text-[#1B365D] border-[#D4E0F0]';
    case 'complementary':
      return 'bg-[#FEF7E6] text-[#92400E] border-[#F6DF9F]';
    case 'induction_fit':
      return 'bg-[#FFF1EC] text-[#C83E2B] border-[#F8CEC6]';
    default:
      return 'bg-[#F4EFE6] text-[#57534E] border-[#E8E1D5]';
  }
}

interface ShopSuggestedRailProps {
  data: ShopSuggestionsResponse | null;
  showQuickAdd?: boolean;
  compact?: boolean;
}

export function ShopSuggestedRail({
  data,
  showQuickAdd = false,
  compact = false,
}: ShopSuggestedRailProps) {
  const { addItem, withToken } = useShopCart();
  const [addedId, setAddedId] = useState<string | null>(null);

  if (!data || data.suggestions.length === 0) return null;

  const handleQuickAdd = (s: ShopSuggestedProduct) => {
    // Variant-only rule: quick-add is strictly for single-variant products
    if (s.item.variants.length !== 1) return;
    const v = s.item.variants[0];
    addItem({
      productId: v.id,
      parentProductId: s.item.id,
      productName: v.name,
      variantLabel: v.label,
      unitPrice: v.effectivePrice,
      installmentPrice: v.installmentPrice,
      quantity: 1,
      imageUrl: v.imageUrl || s.item.images[0] || null,
    });
    setAddedId(s.item.id);
    setTimeout(() => setAddedId((prev) => (prev === s.item.id ? null : prev)), 1800);
  };

  return (
    <section className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-[#D99B26]" />
            <h2 className="font-[var(--font-shop-display)] text-[15px] font-extrabold text-[#1B365D]">
              {data.headline}
            </h2>
          </div>
          <p className="text-xs text-[#6B635B]">{data.subheadline}</p>
        </div>
      </div>

      <div className="-mx-3.5 flex gap-2.5 overflow-x-auto px-3.5 pb-1.5 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {data.suggestions.map((s) => {
          const singleVariant = s.item.variants.length === 1;
          const justAdded = addedId === s.item.id;
          return (
            <div
              key={s.item.id}
              className="flex w-[160px] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-[#E8E1D5] bg-white shadow-[0_1px_3px_rgba(27,54,93,0.06)]"
            >
              <Link
                href={withToken(`/shop/p/${s.item.id}`)}
                className="flex flex-1 flex-col"
              >
                <div className="relative aspect-square w-full bg-[#F8F5F0]">
                  <ShopImage
                    src={s.item.images[0]}
                    alt={s.item.name}
                    sizes="160px"
                    className="object-contain p-2"
                  />
                </div>
                <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                  <span
                    className={`inline-block w-fit rounded-md border px-1.5 py-0.5 text-[10px] font-bold leading-tight ${badgeClasses(
                      s.reasonKind
                    )}`}
                  >
                    {s.badgeLabel}
                  </span>
                  <div className="line-clamp-2 min-h-[34px] text-xs font-semibold leading-snug text-[#1C1917]">
                    {s.item.name}
                  </div>
                  <div className="font-[var(--font-shop-display)] text-[15px] font-extrabold text-[#C83E2B]">
                    {s.item.minPrice === s.item.maxPrice
                      ? peso(s.item.minPrice)
                      : `${peso(s.item.minPrice)}+`}
                  </div>
                </div>
              </Link>

              {showQuickAdd && (
                <div className="px-2.5 pb-2.5">
                  {singleVariant ? (
                    <button
                      type="button"
                      onClick={() => handleQuickAdd(s)}
                      className={`flex min-h-[34px] w-full items-center justify-center gap-1 rounded-xl text-[11px] font-bold transition-colors active:scale-95 ${
                        justAdded
                          ? 'bg-[#166534] text-white'
                          : 'border border-[#1B365D] bg-[#EEF3FA] text-[#1B365D]'
                      }`}
                    >
                      {justAdded ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Added</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" />
                          <span>Isabay</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <Link
                      href={withToken(`/shop/p/${s.item.id}`)}
                      className="flex min-h-[34px] w-full items-center justify-center rounded-xl border border-[#E8E1D5] bg-[#FAF7F2] text-[11px] font-bold text-[#1B365D]"
                    >
                      Piliin ang Option
                    </Link>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
