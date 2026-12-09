'use client';

import { ImageIcon } from 'lucide-react';
import { cleanProductImages } from '@/lib/product-images';
import { cn } from '@/lib/utils';

interface ProductPhotoTriggerProps {
  name: string;
  images?: string[] | null;
  onClick: () => void;
  prefix?: string;
  className?: string;
}

/**
 * Clickable product name button that opens the ProductPhotoDialog.
 * Shows an inline photo icon so pickers can tell at a glance it is tappable.
 */
export function ProductPhotoTrigger({
  name,
  images,
  onClick,
  prefix,
  className,
}: ProductPhotoTriggerProps) {
  const hasPhoto = cleanProductImages(images).length > 0;

  return (
    <button
      type="button"
      onClick={onClick}
      title="Tap to view product photo"
      className={cn(
        'inline-flex items-center gap-1.5 text-left font-medium underline decoration-dotted underline-offset-2 hover:text-primary cursor-pointer',
        className
      )}
    >
      <ImageIcon
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          hasPhoto ? 'text-primary' : 'text-muted-foreground/60'
        )}
      />
      <span>
        {prefix}
        {name}
      </span>
    </button>
  );
}
