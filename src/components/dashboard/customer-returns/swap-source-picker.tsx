'use client';

import { Button } from '@/components/ui/button';
import { ProductPicker } from '@/components/dashboard/procurement/product-picker';

/** Where the fresh piece for a re-ship parcel comes from (single-SKU products). */
export type SwapSource = { kind: 'same' } | { kind: 'part'; product: { id: string; name: string } | null } | { kind: 'spare' };

/** What the API takes: undefined = the same product, a product id = that loose part, null = a spare (no stock). */
export function swapProductIdOf(src: SwapSource): string | null | undefined {
  if (src.kind === 'part') return src.product?.id;
  return src.kind === 'spare' ? null : undefined;
}

export const swapSourceReady = (src: SwapSource) => src.kind !== 'part' || !!src.product;

interface Props {
  productName: string;
  value: SwapSource;
  onChange: (v: SwapSource) => void;
}

const OPTIONS: { kind: SwapSource['kind']; label: string }[] = [
  { kind: 'part', label: 'Loose part' },
  { kind: 'same', label: 'Same item' },
  { kind: 'spare', label: 'Spare (not in stock)' },
];

/** Single SKU: take a loose part from the catalog, a whole unit of the same item, or a spare we don't count. */
export function SwapSourcePicker({ productName, value, onChange }: Props) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {OPTIONS.map((o) => (
          <button
            key={o.kind}
            type="button"
            onClick={() => onChange(o.kind === 'part' ? { kind: 'part', product: null } : { kind: o.kind } as SwapSource)}
            className={`rounded-full border px-2.5 py-0.5 text-xs ${value.kind === o.kind ? 'border-teal-600 bg-teal-50 font-medium text-teal-900' : 'border-border text-muted-foreground'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
      {value.kind === 'part' && (value.product ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 break-words font-medium">{value.product.name}</span>
          <Button variant="ghost" size="sm" onClick={() => onChange({ kind: 'part', product: null })}>Change</Button>
        </div>
      ) : (
        <ProductPicker label="Search the loose part (e.g. lid 42cm)" onSelect={(p) => onChange({ kind: 'part', product: p })} />
      ))}
      <p className="text-[11px] text-muted-foreground">
        {value.kind === 'same' ? `1 whole ${productName} comes off shelf stock per piece.`
          : value.kind === 'spare' ? 'A spare part we don\'t count in stock: no shelf stock change.'
          : 'Only the loose part comes off shelf stock.'}
      </p>
    </div>
  );
}
