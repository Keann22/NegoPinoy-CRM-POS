'use client';

import React from 'react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { createClient } from '@/lib/supabase/client';
import { featureOnWebsite } from '@/lib/services/website-feature-service';
import type { FormattedProduct } from '@/types';

export function FeatureOnWebsiteItem({ product }: { product: FormattedProduct }) {
  const { toast } = useToast();
  const feature = async () => {
    try {
      await featureOnWebsite(createClient(), product.id);
      toast({
        title: 'On the website',
        description: `"${product.name}" is now at the top of the website.`,
      });
    } catch (e: unknown) {
      toast({
        variant: 'destructive',
        title: 'Could not feature it',
        description: e instanceof Error ? e.message : String(e),
      });
    }
  };
  return <DropdownMenuItem onClick={feature}>Feature on website</DropdownMenuItem>;
}

export function CopyShopLinkItem({ productId }: { productId: string }) {
  const { toast } = useToast();
  return (
    <DropdownMenuItem
      onClick={async () => {
        const url = `${window.location.origin}/shop/p/${productId}`;
        await navigator.clipboard.writeText(url).catch(() => undefined);
        toast({ title: 'Shop link copied', description: url });
      }}
    >
      Copy Shop Link
    </DropdownMenuItem>
  );
}
