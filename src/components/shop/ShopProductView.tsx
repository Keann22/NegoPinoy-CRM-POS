'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronLeft,
  Flame,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Truck,
} from 'lucide-react';
import { useShopCart } from '@/components/shop/ShopCartContext';
import { ShopImage } from '@/components/shop/ShopImage';
import { ShopImageGallery } from '@/components/shop/ShopImageGallery';
import { ShopPaymentOptionsCard } from '@/components/shop/ShopPaymentOptionsCard';
import { ShopSuggestedRail } from '@/components/shop/ShopSuggestedRail';
import { computePaymentPlanBreakdown } from '@/lib/shop/shop-rules';
import type {
  ShopProductItem,
  ShopSessionContext,
  ShopSuggestionsResponse,
} from '@/types';

interface ShopProductViewProps {
  product: ShopProductItem;
  session: ShopSessionContext | null;
  suggestions?: ShopSuggestionsResponse | null;
}

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

export function ShopProductView({
  product,
  session,
  suggestions = null,
}: ShopProductViewProps) {
  const router = useRouter();
  const { addItem, withToken } = useShopCart();
  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    product.initialVariantId || product.variants[0]?.id || ''
  );
  const [qty, setQty] = useState(1);
  const [addedToast, setAddedToast] = useState(false);

  const variant = useMemo(
    () => product.variants.find((v) => v.id === selectedVariantId) ?? product.variants[0],
    [product.variants, selectedVariantId]
  );

  const gallery = useMemo(() => {
    const list = [...product.images];
    if (variant?.imageUrl && !list.includes(variant.imageUrl)) {
      list.unshift(variant.imageUrl);
    }
    return list;
  }, [product.images, variant?.imageUrl]);

  if (!variant) return null;

  const isInstallmentFirstTimer = !(session?.hasPastInstallment ?? false);
  const plan = computePaymentPlanBreakdown(
    variant.effectivePrice * qty,
    variant.installmentPrice != null
      ? (isInstallmentFirstTimer ? variant.installmentPrice : variant.effectivePrice) * qty
      : null
  );
  const savings =
    variant.salePrice !== null && variant.regularPrice > variant.effectivePrice
      ? (variant.regularPrice - variant.effectivePrice) * qty
      : 0;

  const handleAdd = (goToCart: boolean) => {
    addItem({
      productId: variant.id,
      parentProductId: product.id,
      productName: variant.name,
      variantLabel: variant.label,
      unitPrice: variant.effectivePrice,
      installmentPrice: variant.installmentPrice,
      quantity: qty,
      imageUrl: variant.imageUrl || gallery[0] || null,
    });
    if (goToCart) {
      router.push(withToken('/shop/cart'));
      return;
    }
    setAddedToast(true);
    setTimeout(() => setAddedToast(false), 2600);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link
          href={withToken('/shop')}
          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-1.5 text-xs font-semibold text-[#1B365D] active:bg-[#EFE9DE]"
        >
          <ChevronLeft className="h-4 w-4" />
          <span>Lahat ng Produkto</span>
        </Link>
        {session?.firstName && (
          <span className="rounded-full border border-[#D4E0F0] bg-[#EEF3FA] px-2.5 py-1 text-[11px] font-semibold text-[#1B365D]">
            Hi {session.firstName}!
          </span>
        )}
      </div>

      {/* Swipeable Gallery */}
      <ShopImageGallery
        images={gallery}
        productName={product.name}
        activeImageUrl={variant.imageUrl}
      />

      {/* Title, Badges & Price */}
      <div className="space-y-2.5 rounded-2xl border border-[#E8E1D5] bg-white p-4 shadow-[0_1px_3px_rgba(27,54,93,0.06)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {product.category && (
            <span className="rounded-md bg-[#F4EFE6] px-2 py-0.5 text-[11px] font-semibold text-[#57534E]">
              {product.category}
            </span>
          )}
          {product.isInductionReady && (
            <span className="inline-flex items-center gap-1 rounded-md bg-[#1B365D]/10 px-2 py-0.5 text-[11px] font-semibold text-[#1B365D]">
              <Flame className="h-3 w-3 text-[#C83E2B]" /> Induction Ready
            </span>
          )}
          {variant.salePrice !== null && (
            <span className="inline-flex items-center gap-1 rounded-md bg-[#C83E2B] px-2 py-0.5 text-[11px] font-bold text-white">
              <Sparkles className="h-3 w-3" /> SALE
            </span>
          )}
          {variant.isInStock && !variant.isPreorderFlagged && (
            <span className="rounded-md bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#166534]">
              On Hand · Ready to Ship
            </span>
          )}
        </div>

        <h1 className="font-[var(--font-shop-display)] text-xl font-extrabold leading-snug text-[#1C1917]">
          {product.name}
        </h1>

        <div className="flex flex-wrap items-baseline gap-2">
          <span className="font-[var(--font-shop-display)] text-[26px] font-extrabold text-[#C83E2B]">
            {peso(variant.effectivePrice)}
          </span>
          {variant.salePrice !== null && (
            <span className="text-sm text-[#8A8177] line-through">
              {peso(variant.regularPrice)}
            </span>
          )}
          {savings > 0 && (
            <span className="rounded-md bg-[#FFF1EC] px-2 py-0.5 text-[11px] font-bold text-[#C83E2B]">
              Tipid {peso(savings)}
            </span>
          )}
        </div>

        {variant.preorderNote && (
          <p className="rounded-xl border border-[#F6DF9F] bg-[#FEF7E6] px-3 py-2 text-xs font-medium text-[#92400E]">
            {variant.preorderNote}
          </p>
        )}
      </div>

      {/* Variant Picker */}
      {product.variants.length > 1 && (
        <div className="space-y-2.5 rounded-2xl border border-[#E8E1D5] bg-white p-4 shadow-[0_1px_3px_rgba(27,54,93,0.05)]">
          <div className="text-xs font-bold text-[#1C1917]">
            Piliin ang Option / Size / Color:{' '}
            <span className="text-[#1B365D]">{variant.label}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {product.variants.map((v) => {
              const active = v.id === variant.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVariantId(v.id)}
                  className={`flex min-h-[52px] items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-all active:scale-95 ${
                    active
                      ? 'border-[#1B365D] bg-[#EEF3FA] font-semibold text-[#1B365D] ring-1 ring-[#1B365D]'
                      : 'border-[#DDD5C7] bg-[#FAF7F2] text-[#44403C]'
                  }`}
                >
                  {v.imageUrl && (
                    <div className="relative h-7 w-7 shrink-0 overflow-hidden rounded-md bg-white">
                      <ShopImage src={v.imageUrl} alt="" sizes="28px" className="object-cover" />
                    </div>
                  )}
                  <div>
                    <div className="font-semibold">{v.label}</div>
                    <div className="text-[11px] text-[#6B635B]">{peso(v.effectivePrice)}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Quantity Stepper */}
      <div className="flex items-center justify-between rounded-2xl border border-[#E8E1D5] bg-white px-4 py-3 shadow-[0_1px_3px_rgba(27,54,93,0.05)]">
        <span className="text-xs font-bold text-[#1C1917]">Quantity</span>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setQty((q) => Math.max(1, q - 1))}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#DDD5C7] bg-[#FAF7F2] text-[#1C1917] active:scale-95"
            aria-label="Decrease quantity"
          >
            <Minus className="h-4 w-4" />
          </button>
          <span className="w-8 text-center text-base font-extrabold text-[#1C1917]">{qty}</span>
          <button
            type="button"
            onClick={() => setQty((q) => Math.min(99, q + 1))}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#DDD5C7] bg-[#FAF7F2] text-[#1C1917] active:scale-95"
            aria-label="Increase quantity"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Added Toast */}
      {addedToast && (
        <div className="flex items-center justify-between rounded-2xl border border-[#BBF7D0] bg-[#ECFDF5] px-4 py-3 text-xs text-[#166534]">
          <span className="font-semibold">Na-add na sa cart! Pwede ka pang magdagdag.</span>
          <Link href={withToken('/shop/cart')} className="font-extrabold underline">
            View Cart →
          </Link>
        </div>
      )}

      {/* Interactive Payment Options */}
      <ShopPaymentOptionsCard plan={plan} />

      {/* Product Details */}
      {product.description && (
        <div className="rounded-2xl border border-[#E8E1D5] bg-white p-4 shadow-[0_1px_3px_rgba(27,54,93,0.05)]">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1B365D]">
            Product Details
          </h2>
          <p className="whitespace-pre-line text-sm leading-relaxed text-[#44403C]">
            {product.description}
          </p>
        </div>
      )}

      {/* Trust Guarantee Strip */}
      <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-[#E8E1D5] bg-[#F5F0E6] p-3.5 text-xs text-[#44403C]">
        <div className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#166534]" />
          <div>
            <div className="font-bold text-[#1C1917]">Quality Checked</div>
            <div className="text-[11px] text-[#57534E]">7-day replacement guarantee</div>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <Truck className="mt-0.5 h-4 w-4 shrink-0 text-[#1B365D]" />
          <div>
            <div className="font-bold text-[#1C1917]">Nationwide COD</div>
            <div className="text-[11px] text-[#57534E]">SPX / J&T door-to-door</div>
          </div>
        </div>
      </div>

      {/* Complementary / Personalized Suggestions */}
      {suggestions && suggestions.suggestions.length > 0 && (
        <ShopSuggestedRail data={suggestions} showQuickAdd />
      )}

      {/* Sticky Bottom Action Bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E8E1D5] bg-white px-3.5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+10px)] shadow-[0_-4px_12px_rgba(28,25,23,0.06)]">
        <div className="mx-auto flex max-w-2xl items-center gap-2.5">
          <div className="min-w-[82px]">
            <div className="text-[10px] font-medium text-[#6B635B]">Subtotal ({qty}×)</div>
            <div className="font-[var(--font-shop-display)] text-base font-extrabold text-[#C83E2B]">
              {peso(variant.effectivePrice * qty)}
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleAdd(false)}
            className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#1B365D] bg-[#EEF3FA] px-3 py-2.5 text-xs font-bold text-[#1B365D] active:scale-95"
          >
            {addedToast ? <Check className="h-4 w-4" /> : <ShoppingCart className="h-4 w-4" />}
            <span>{addedToast ? 'Added!' : 'Add to Cart'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleAdd(true)}
            className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#C83E2B] px-3 py-2.5 text-xs font-bold text-white shadow-xs active:scale-95"
          >
            <ShoppingBag className="h-4 w-4" />
            <span>Order Now</span>
          </button>
        </div>
      </div>
    </div>
  );
}
