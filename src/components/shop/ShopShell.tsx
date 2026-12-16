'use client';

import React, { Suspense } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ShieldCheck, ShoppingCart, Truck } from 'lucide-react';
import { ShopCartProvider, useShopCart } from '@/components/shop/ShopCartContext';

function ShopHeaderBar() {
  const { cartCount, withToken } = useShopCart();
  return (
    <header className="sticky top-0 z-40 border-b border-[#E8E1D5] bg-white shadow-[0_1px_2px_rgba(27,54,93,0.05)]">
      <div className="mx-auto flex max-w-2xl items-center justify-between px-3.5 py-2.5">
        <Link href={withToken('/shop')} className="flex items-center gap-2.5">
          <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full border border-[#E8E1D5] bg-[#FAF7F2]">
            <Image
              src="/logo.png"
              alt="Negosyanteng Pinoy"
              fill
              sizes="36px"
              className="object-cover"
              priority
            />
          </div>
          <div className="leading-tight">
            <div className="font-[var(--font-shop-display)] text-[15px] font-extrabold tracking-tight text-[#1B365D]">
              Negosyanteng Pinoy
            </div>
            <div className="text-[11px] font-medium text-[#6B635B]">
              Official Messenger Shop
            </div>
          </div>
        </Link>

        <div className="flex items-center gap-1.5">
          <Link
            href={withToken('/shop')}
            className="rounded-xl px-2.5 py-2 text-xs font-semibold text-[#1B365D] active:bg-[#F3EFE8]"
          >
            Catalog
          </Link>
          <Link
            href={withToken('/shop/cart')}
            className="relative flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C83E2B] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition-transform active:scale-95"
          >
            <ShoppingCart className="h-4 w-4" />
            <span>Cart</span>
            {cartCount > 0 && (
              <span className="ml-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-white px-1.5 text-[11px] font-extrabold text-[#C83E2B]">
                {cartCount}
              </span>
            )}
          </Link>
        </div>
      </div>

      <div className="border-t border-[#EFE9DE] bg-[#F5F0E6] px-3.5 py-1.5">
        <div className="mx-auto flex max-w-2xl items-center justify-center gap-3 text-[11px] font-medium text-[#57534E]">
          <span className="inline-flex items-center gap-1">
            <Truck className="h-3 w-3 text-[#1B365D]" />
            COD Nationwide
          </span>
          <span aria-hidden="true">·</span>
          <span>20% Lay-away</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="h-3 w-3 text-[#166534]" />
            7-Day Replacement
          </span>
        </div>
      </div>
    </header>
  );
}

export function ShopShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="border-b border-[#E8E1D5] bg-white px-4 py-3">
          <div className="mx-auto h-8 max-w-2xl animate-pulse rounded-lg bg-[#EFE9DE]" />
        </div>
      }
    >
      <ShopCartProvider>
        <ShopHeaderBar />
        <main className="mx-auto max-w-2xl px-3.5 pb-[calc(env(safe-area-inset-bottom)+104px)] pt-3.5">
          {children}
        </main>
      </ShopCartProvider>
    </Suspense>
  );
}
