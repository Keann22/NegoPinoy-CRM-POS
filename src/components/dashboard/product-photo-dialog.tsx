'use client';

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { cleanProductImages } from '@/lib/product-images';
import { cn } from '@/lib/utils';

export type ProductPhotoTarget = {
  product_name: string;
  images?: string[] | null;
} | null;

interface ProductPhotoDialogProps {
  product: ProductPhotoTarget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Modal showing a product's reference photo(s) with multi-image navigation. */
export function ProductPhotoDialog({ product, open, onOpenChange }: ProductPhotoDialogProps) {
  const images = cleanProductImages(product?.images);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [product, open]);

  const safeIndex = activeIndex < images.length ? activeIndex : 0;
  const activeSrc = images[safeIndex];
  const hasMultiple = images.length > 1;

  const showPrev = () => {
    if (!hasMultiple) return;
    setActiveIndex((prev) => (prev - 1 + images.length) % images.length);
  };

  const showNext = () => {
    if (!hasMultiple) return;
    setActiveIndex((prev) => (prev + 1) % images.length);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>{product?.product_name || 'Product Photo'}</DialogTitle>
          <DialogDescription>Reference photo for this item.</DialogDescription>
        </DialogHeader>

        {images.length > 0 && activeSrc ? (
          <div className="space-y-3">
            <div className="relative w-full aspect-square rounded-md overflow-hidden border bg-muted">
              <img
                src={activeSrc}
                alt={`${product?.product_name || 'Product'} ${safeIndex + 1}`}
                className="w-full h-full object-contain"
              />
              {hasMultiple && (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    onClick={showPrev}
                    aria-label="Previous photo"
                    className="absolute left-2 top-1/2 -translate-y-1/2 h-8 w-8 rounded-full shadow-md opacity-90 hover:opacity-100"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    onClick={showNext}
                    aria-label="Next photo"
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8 rounded-full shadow-md opacity-90 hover:opacity-100"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                  <span className="absolute bottom-2 right-2 rounded-full bg-background/85 px-2.5 py-0.5 text-xs font-medium shadow-sm">
                    {safeIndex + 1} / {images.length}
                  </span>
                </>
              )}
            </div>

            {hasMultiple && (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {images.map((img, i) => (
                  <button
                    key={img}
                    type="button"
                    onClick={() => setActiveIndex(i)}
                    aria-label={`View photo ${i + 1}`}
                    className={cn(
                      'relative h-14 w-14 shrink-0 overflow-hidden rounded-md border bg-muted transition-all',
                      i === safeIndex ? 'ring-2 ring-primary border-primary' : 'opacity-70 hover:opacity-100'
                    )}
                  >
                    <img
                      src={img}
                      alt={`${product?.product_name || 'Product'} thumbnail ${i + 1}`}
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-muted-foreground">
            <ImageIcon className="h-10 w-10 opacity-50" />
            <p className="text-sm">No photo available for this product.</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
