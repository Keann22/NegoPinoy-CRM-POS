'use client';

import { Button } from '@/components/ui/button';
import { ProductPicker } from '@/components/dashboard/procurement/product-picker';
import { PartOnlyInput } from '@/components/dashboard/supplier-returns/part-only-input';
import type { CustomerReturnItem, ReplacementMode } from '@/types/customer-returns.types';

export interface LineChoice {
  mode: ReplacementMode;
  /** catalog_part: the loose part's product. */
  product: { id: string; name: string } | null;
  /** note_only: which part. */
  part: string;
}

interface Props {
  item: CustomerReturnItem;
  value: LineChoice;
  onChange: (v: LineChoice) => void;
}

const chip = (on: boolean) =>
  `rounded-full border px-2.5 py-0.5 text-xs break-words text-left ${on ? 'border-primary bg-primary/10 font-medium' : 'border-border text-muted-foreground'}`;

/**
 * What a replacement line sends:
 *   bundle  -> the whole set, or one of its parts (only that part's stock goes down)
 *   single  -> the whole item, or part only: a loose-part product from the catalog,
 *              or a "[PART ONLY]" note line (no stock taken; still picked and packed)
 */
export function ReplacementLineMode({ item, value, onChange }: Props) {
  if (item.bundleComponents) {
    return (
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={chip(value.mode === 'same')} onClick={() => onChange({ ...value, mode: 'same', product: null })}>Whole set</button>
        {item.bundleComponents.map((c) => (
          <button key={c.productId} type="button" className={chip(value.mode === 'catalog_part' && value.product?.id === c.productId)}
            onClick={() => onChange({ ...value, mode: 'catalog_part', product: { id: c.productId, name: c.productName } })}>
            {c.productName} only
          </button>
        ))}
      </div>
    );
  }
  const partOnly = value.mode !== 'same';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={chip(!partOnly)} onClick={() => onChange({ ...value, mode: 'same' })}>Whole item</button>
        <button type="button" className={chip(partOnly)} onClick={() => onChange({ ...value, mode: value.product ? 'catalog_part' : 'note_only' })}>Part only</button>
      </div>
      {partOnly && (
        <div className="space-y-2 pl-2">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={chip(value.mode === 'catalog_part')} onClick={() => onChange({ ...value, mode: 'catalog_part' })}>Pick loose-part SKU</button>
            <button type="button" className={chip(value.mode === 'note_only')} onClick={() => onChange({ ...value, mode: 'note_only' })}>Part-only note — no stock deduction</button>
          </div>
          {value.mode === 'catalog_part' && (value.product ? (
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 break-words font-medium">{value.product.name}</span>
              <Button variant="ghost" size="sm" onClick={() => onChange({ ...value, product: null })}>Change</Button>
            </div>
          ) : (
            <ProductPicker label="Search the loose part" onSelect={(p) => onChange({ ...value, product: p })} />
          ))}
          {value.mode === 'note_only' && (
            <>
              <PartOnlyInput value={value.part} onChange={(part) => onChange({ ...value, part })} />
              <p className="text-[11px] text-muted-foreground">The order says &quot;[PART ONLY] {value.part || '…'} — {item.productName}&quot;. No stock comes off; it is still picked and packed.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
