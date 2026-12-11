'use client';

import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PendingProductSearch } from '@/components/dashboard/inventory/pending-product-search';
import { ReceiptLineSplitForm } from '@/components/dashboard/inventory/receipt-line-split-form';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';
import type { DeliverySlipSuggestion } from '@/types';

export function DeliverySlipMatchBar({
  lineId,
  lineQty,
  busy,
  disabled,
  picked,
  splitting,
  canSplit,
  suggestions = [],
  loadingSuggestions = false,
  onPick,
  onClear,
  onToggleSplit,
  onResolve,
  onSplit,
}: {
  lineId: string;
  lineQty: number;
  busy: boolean;
  disabled?: boolean;
  picked: { id: string; name: string } | undefined;
  splitting: boolean;
  canSplit: boolean;
  suggestions?: DeliverySlipSuggestion[];
  loadingSuggestions?: boolean;
  onPick: (choice: { id: string; name: string }) => void;
  onClear: () => void;
  onToggleSplit: (open: boolean) => void;
  onResolve: (lineId: string, action: LineAction, productId?: string) => void;
  onSplit?: (lineId: string, splits: ReceiptLineSplitInput[]) => Promise<boolean>;
}) {
  const isDisabled = disabled ?? busy;
  if (splitting && onSplit) {
    return (
      <ReceiptLineSplitForm
        totalQty={lineQty}
        busy={isDisabled}
        onConfirm={(splits) => onSplit(lineId, splits)}
        onCancel={() => onToggleSplit(false)}
      />
    );
  }

  return (
    <div
      data-no-export="true"
      className="mt-2 space-y-2 rounded-md border border-amber-200 bg-amber-50/70 p-2 font-sans"
    >
      {!picked && (loadingSuggestions || suggestions.length > 0) && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] font-medium text-slate-500 mr-0.5">
            {loadingSuggestions ? 'Finding suggestions…' : 'Suggested:'}
          </span>
          {suggestions.map((s) => (
            <button
              key={s.productId}
              type="button"
              disabled={isDisabled}
              onClick={() => onPick({ id: s.productId, name: s.productName })}
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-left text-[11px] font-medium leading-snug text-indigo-800 hover:bg-indigo-50"
            >
              <span className="break-words whitespace-normal">{s.productName}</span>
              {s.onBuyList && (
                <span className="shrink-0 rounded bg-emerald-100 px-1 text-[9px] font-semibold text-emerald-800">
                  Buy list
                </span>
              )}
              {s.isParent && (
                <span className="shrink-0 rounded bg-indigo-100 px-1 text-[9px] font-semibold text-indigo-700">
                  Main
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {picked ? (
          <>
            <span className="max-w-full break-words whitespace-normal rounded border bg-white px-2 py-1 text-xs font-medium leading-snug">
              {picked.name}
            </span>
            <Button
              type="button"
              size="sm"
              className="h-7 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700"
              disabled={isDisabled}
              onClick={() => onResolve(lineId, 'product', picked.id)}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Confirm Match'}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={isDisabled} onClick={onClear}>
              Change
            </Button>
          </>
        ) : (
          <div className="w-[195px]">
            <PendingProductSearch
              label="Pick the product"
              onProductSelect={(p) =>
                onPick({
                  id: p.id,
                  name: p.variant_name && !p.name.includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : p.name,
                })
              }
            />
          </div>
        )}
        {canSplit && onSplit && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 border-indigo-200 bg-white px-2 text-[11px] text-indigo-700 hover:bg-indigo-50"
            disabled={isDisabled}
            title="Split this line into 2 or more products/variants"
            onClick={() => onToggleSplit(true)}
          >
            Split
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 bg-white px-2 text-[11px]"
          disabled={isDisabled}
          title="Bag, discount, delivery fee, etc."
          onClick={() => onResolve(lineId, 'not_product')}
        >
          Not a product
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 bg-white px-2 text-[11px]"
          disabled={isDisabled}
          title="We don't have this product yet. The owners will add it."
          onClick={() => onResolve(lineId, 'not_in_list')}
        >
          Not in our list
        </Button>
      </div>
    </div>
  );
}
