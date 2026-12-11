'use client';

import { Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cleanProductImages } from '@/lib/product-images';
import type { PickByProductOverview, PickProductSearchResult } from '@/types/picker-by-product.types';

function Thumb({ images }: { images: string[] }) {
  const src = cleanProductImages(images)[0];
  return src
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={src} alt="" className="h-10 w-10 shrink-0 rounded border object-cover" />
    : <div className="h-10 w-10 shrink-0 rounded border bg-muted" />;
}

interface Props {
  query: string;
  results: PickProductSearchResult[] | null;
  searching: boolean;
  overview: PickByProductOverview | null;
  printing: boolean;
  onPick: (productId: string) => void;
  onPrint: (orderIds: string[]) => void;
}

/** Before a product is picked: search results, or the products that finish the most orders now. */
export function PickerByProductHome({ query, results, searching, overview, printing, onPick, onPrint }: Props) {
  const unprinted = overview?.unprinted || [];
  return (
    <div className="space-y-4">
      {unprinted.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="font-semibold">Finished on a phone, form not printed yet ({unprinted.length})</p>
            {unprinted.length > 1 && (
              <Button size="sm" variant="outline" disabled={printing} onClick={() => onPrint(unprinted.map((u) => u.orderId))}>
                <Printer className="mr-1 h-4 w-4" />Print all
              </Button>
            )}
          </div>
          <p className="mb-2 text-xs">The packer scans the QR on the form. Print it and put it with the item.</p>
          {unprinted.map((u) => (
            <div key={u.orderId} className="flex items-center justify-between gap-2 border-t border-amber-200 py-1.5">
              <span><strong>#{u.orderNo}</strong> {u.customerName}{u.byName ? <span className="text-xs text-amber-800"> · by {u.byName}</span> : null}</span>
              <Button size="sm" variant="outline" disabled={printing} onClick={() => onPrint([u.orderId])}>
                <Printer className="mr-1 h-4 w-4" />Print
              </Button>
            </div>
          ))}
        </div>
      )}

      {query.trim().length >= 2 ? (
        <div className="space-y-1">
          {searching && !results && <div className="flex justify-center p-4"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>}
          {results && results.length === 0 && <p className="p-2 text-sm text-muted-foreground">No product found. Try another word or the SKU.</p>}
          {(results || []).map((p) => (
            <button key={p.id} type="button" onClick={() => onPick(p.id)}
              className="flex w-full items-center gap-3 rounded-md border p-2 text-left hover:bg-muted/50">
              <Thumb images={p.images} />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{p.label}</span>
                {p.sku && <span className="block text-xs text-muted-foreground">{p.sku}</span>}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">These finish the most orders now</p>
          {!overview && <div className="flex justify-center p-4"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>}
          {overview && overview.topProducts.length === 0 && <p className="text-sm text-muted-foreground">No order can be finished with one item right now.</p>}
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {(overview?.topProducts || []).map((p) => (
              <button key={p.productId} type="button" onClick={() => onPick(p.productId)}
                className="flex items-center gap-2 rounded-md border p-2 text-left hover:bg-muted/50">
                <Thumb images={p.images} />
                <span className="min-w-0 flex-1 text-sm">{p.label}</span>
                <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">{p.finishNowCount}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
