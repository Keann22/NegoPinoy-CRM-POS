'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import { Package } from 'lucide-react';

const ALLOWED_IMAGE_HOSTS = new Set([
  'sgkjdtwqqbrpmrfukhja.supabase.co',
  'images.unsplash.com',
  'picsum.photos',
]);

function canOptimizeImage(src: string): boolean {
  if (src.startsWith('/')) return true;
  try {
    const parsed = new URL(src);
    return parsed.protocol === 'https:' && ALLOWED_IMAGE_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

interface ShopImageProps {
  src?: string | null;
  alt: string;
  sizes?: string;
  className?: string;
  priority?: boolean;
}

export function ShopImage({
  src,
  alt,
  sizes = '(max-width: 640px) 46vw, 240px',
  className = 'object-contain',
  priority = false,
}: ShopImageProps) {
  const [failed, setFailed] = useState(false);
  const cleanSrc = typeof src === 'string' ? src.trim() : '';

  if (!cleanSrc || failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-[#F3EFE8] text-[#8A8177]">
        <Package className="h-6 w-6 opacity-45" />
        <span className="text-[11px] font-medium">Walang photo</span>
      </div>
    );
  }

  if (canOptimizeImage(cleanSrc)) {
    return (
      <Image
        src={cleanSrc}
        alt={alt}
        fill
        sizes={sizes}
        quality={78}
        priority={priority}
        className={className}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <img
      src={cleanSrc}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`h-full w-full ${className}`}
    />
  );
}
