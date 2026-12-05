'use client';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { OnlinePlatform } from '@/types';

export type PlatformFilterValue = 'all' | OnlinePlatform;

export function PlatformBadge({ platform }: { platform?: OnlinePlatform | null }) {
  const isShopee = platform === 'Shopee';
  return (
    <Badge
      className={
        isShopee
          ? 'bg-orange-100 text-orange-800 border-orange-300 text-[10px] font-bold'
          : 'bg-indigo-100 text-indigo-800 border-indigo-200 text-[10px] font-bold'
      }
    >
      {isShopee ? 'Shopee' : 'PDD'}
    </Badge>
  );
}

export function PlatformFilterPills({
  value,
  onChange,
  counts,
}: {
  value: PlatformFilterValue;
  onChange: (next: PlatformFilterValue) => void;
  counts?: { all: number; Pinduoduo: number; Shopee: number };
}) {
  const options: { key: PlatformFilterValue; label: string; count?: number }[] = [
    { key: 'all', label: 'All', count: counts?.all },
    { key: 'Pinduoduo', label: 'PDD', count: counts?.Pinduoduo },
    { key: 'Shopee', label: 'Shopee', count: counts?.Shopee },
  ];

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {options.map((opt) => (
        <Button
          key={opt.key}
          type="button"
          size="sm"
          variant={value === opt.key ? 'default' : 'outline'}
          onClick={() => onChange(opt.key)}
          className={`h-8 text-xs ${
            value === opt.key && opt.key === 'Shopee'
              ? 'bg-orange-600 hover:bg-orange-700 text-white'
              : ''
          }`}
        >
          {opt.label}
          {opt.count !== undefined && (
            <Badge variant="secondary" className="ml-1.5 text-[10px] px-1.5 py-0">
              {opt.count}
            </Badge>
          )}
        </Button>
      ))}
    </div>
  );
}
