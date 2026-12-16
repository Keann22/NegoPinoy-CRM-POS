'use client';

import React, { useMemo, useState } from 'react';
import { Search, ShieldCheck, Sparkles, Truck, X } from 'lucide-react';
import { ShopProductCard } from '@/components/shop/ShopProductCard';
import { ShopSuggestedRail } from '@/components/shop/ShopSuggestedRail';
import type {
  ShopProductItem,
  ShopSessionContext,
  ShopSuggestionsResponse,
} from '@/types';

interface ShopCatalogViewProps {
  initialItems: ShopProductItem[];
  categories: string[];
  session: ShopSessionContext | null;
  suggestions: ShopSuggestionsResponse | null;
}

const INITIAL_PAGE_SIZE = 24;

export function ShopCatalogView({
  initialItems,
  categories,
  session,
  suggestions,
}: ShopCatalogViewProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [visibleCount, setVisibleCount] = useState(INITIAL_PAGE_SIZE);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return initialItems.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.variants.some((v) => v.label.toLowerCase().includes(q))
      );
    });
  }, [initialItems, search, category]);

  const handleCategoryChange = (cat: string) => {
    setCategory(cat);
    setVisibleCount(INITIAL_PAGE_SIZE);
  };

  const handleSearchChange = (val: string) => {
    setSearch(val);
    setVisibleCount(INITIAL_PAGE_SIZE);
  };

  const displayed = filtered.slice(0, visibleCount);
  const remaining = Math.max(0, filtered.length - displayed.length);
  const isSearching = search.trim().length > 0;

  return (
    <div className="space-y-4">
      {/* Warm Welcome Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-[#1B365D]/15 bg-gradient-to-br from-[#1B365D] to-[#122645] p-4 text-white shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            {session?.isReturningSuki && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#D99B26]/20 px-2.5 py-0.5 text-[11px] font-bold text-[#FCD34D] border border-[#D99B26]/35">
                <Sparkles className="h-3 w-3" />
                Verified Suki
              </span>
            )}
            <h1 className="font-[var(--font-shop-display)] text-lg font-extrabold tracking-tight">
              {session?.firstName
                ? `Kumusta, ${session.firstName}!`
                : 'Maligayang Pagdating sa NegoPinoy!'}
            </h1>
            <p className="text-xs leading-relaxed text-[#E2E8F0]">
              {session?.greetingTagline ||
                'Mga subok at matibay na gamit sa bahay at negosyo.'}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-medium text-[#F8FAFC]">
          <span className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1">
            <Truck className="h-3 w-3 text-[#FCD34D]" />
            COD Nationwide
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1">
            20% Lay-away
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1">
            <ShieldCheck className="h-3 w-3 text-[#86EFAC]" />
            Direct Messenger Order
          </span>
        </div>
      </section>

      {/* Personalized Suggestions Rail (hidden while actively searching) */}
      {!isSearching && suggestions && suggestions.suggestions.length > 0 && (
        <ShopSuggestedRail data={suggestions} />
      )}

      {/* Search Bar (16px text-base prevents iOS Messenger auto-zoom) */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A8177]" />
        <input
          type="search"
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Maghanap ng kaldero, rice barrel, kawali..."
          className="min-h-[46px] w-full rounded-2xl border border-[#DDD5C7] bg-white py-2.5 pl-10 pr-10 text-base text-[#1C1917] placeholder:text-[#8A8177] shadow-2xs focus:border-[#1B365D] focus:outline-none"
        />
        {search && (
          <button
            type="button"
            onClick={() => handleSearchChange('')}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[#6B635B] hover:bg-[#F3EFE8]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Category Filter Pills */}
      {categories.length > 0 && (
        <div className="-mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {['All', ...categories].map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => handleCategoryChange(cat)}
                className={`min-h-[36px] shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#1B365D] text-white shadow-2xs'
                    : 'border border-[#DDD5C7] bg-white text-[#44403C] active:bg-[#F3EFE8]'
                }`}
              >
                {cat === 'All' ? 'Lahat' : cat}
              </button>
            );
          })}
        </div>
      )}

      {/* Results Header */}
      <div className="flex items-center justify-between text-xs text-[#6B635B]">
        <span className="font-semibold text-[#1B365D]">
          {category === 'All' ? 'Lahat ng Produkto' : category}
        </span>
        <span>{filtered.length} items</span>
      </div>

      {/* Product Grid */}
      {displayed.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D6CEC0] bg-white p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-[#1C1917]">
            Walang nakitang produkto{search ? ` para sa "${search}"` : ''}.
          </p>
          <p className="text-xs text-[#6B635B]">
            Subukan ang ibang keyword o i-clear ang filter.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            {displayed.map((item, idx) => (
              <ShopProductCard key={item.id} item={item} priority={idx < 4} />
            ))}
          </div>

          {remaining > 0 && (
            <button
              type="button"
              onClick={() => setVisibleCount((c) => c + INITIAL_PAGE_SIZE)}
              className="flex min-h-[46px] w-full items-center justify-center rounded-2xl border border-[#1B365D] bg-white px-4 py-2.5 text-xs font-bold text-[#1B365D] shadow-2xs active:bg-[#EEF3FA]"
            >
              Show More Products (+{Math.min(INITIAL_PAGE_SIZE, remaining)} pa)
            </button>
          )}
        </>
      )}
    </div>
  );
}
