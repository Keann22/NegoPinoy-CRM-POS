'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ShopImage } from '@/components/shop/ShopImage';

interface ShopImageGalleryProps {
  images: string[];
  productName: string;
  activeImageUrl?: string | null;
}

export function ShopImageGallery({
  images,
  productName,
  activeImageUrl,
}: ShopImageGalleryProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  const jumpTo = (index: number) => {
    setActiveIdx(index);
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ left: index * el.clientWidth, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!activeImageUrl) return;
    const idx = images.indexOf(activeImageUrl);
    if (idx >= 0 && idx !== activeIdx) {
      jumpTo(idx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeImageUrl]);

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el || el.clientWidth <= 0) return;
    const nextIdx = Math.round(el.scrollLeft / el.clientWidth);
    if (nextIdx !== activeIdx && nextIdx >= 0 && nextIdx < images.length) {
      setActiveIdx(nextIdx);
    }
  };

  if (images.length === 0) {
    return (
      <div className="overflow-hidden rounded-2xl border border-[#E8E1D5] bg-white">
        <div className="relative aspect-square w-full">
          <ShopImage src={null} alt={productName} priority />
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-[#E8E1D5] bg-white shadow-[0_1px_3px_rgba(27,54,93,0.06)]">
      <div className="relative">
        <div
          ref={scrollerRef}
          onScroll={handleScroll}
          className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {images.map((src, i) => (
            <div
              key={src}
              className="relative aspect-square w-full shrink-0 snap-center bg-[#F8F5F0]"
            >
              <ShopImage
                src={src}
                alt={`${productName} photo ${i + 1}`}
                sizes="(max-width: 672px) 94vw, 640px"
                className="object-contain p-3"
                priority={i === 0}
              />
            </div>
          ))}
        </div>

        {images.length > 1 && (
          <div className="pointer-events-none absolute bottom-2.5 right-2.5 rounded-full bg-[#1C1917]/70 px-2.5 py-0.5 text-[11px] font-semibold text-white">
            {activeIdx + 1} / {images.length}
          </div>
        )}
      </div>

      {images.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto border-t border-[#F0EAE0] bg-white p-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => jumpTo(i)}
              aria-label={`View photo ${i + 1}`}
              className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border-2 bg-[#F8F5F0] transition-opacity ${
                i === activeIdx
                  ? 'border-[#1B365D] opacity-100'
                  : 'border-transparent opacity-65 hover:opacity-100'
              }`}
            >
              <ShopImage src={src} alt="" sizes="56px" className="object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
