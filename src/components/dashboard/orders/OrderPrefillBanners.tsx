'use client';

import type { OrderDialogPrefill } from '@/types/order-prefill.types';

interface OrderPrefillBannersProps {
  isEditing: boolean;
  prefill?: OrderDialogPrefill | null;
  onSearchProduct: (name: string) => void;
}

/** Shows matched remove/swap confirmations and unmatched add/remove items from Copilot prefill. */
export function OrderPrefillBanners({ isEditing, prefill, onSearchProduct }: OrderPrefillBannersProps) {
  const matchedRemovalsOrSwaps = isEditing
    ? (prefill?.items ?? []).filter((i) => i.op === 'remove' || (i.op === 'swap' && i.replaceProductId))
    : [];
  const unmatchedItems = prefill?.unmatchedItems ?? [];
  const unmatchedRemovals = unmatchedItems.filter((u) => u.op === 'remove');
  const unmatchedAdds = unmatchedItems.filter((u) => u.op !== 'remove');

  if (matchedRemovalsOrSwaps.length === 0 && unmatchedItems.length === 0) return null;

  return (
    <>
      {matchedRemovalsOrSwaps.length > 0 && (
        <div className="mb-3 rounded-lg border border-blue-500/35 bg-blue-500/5 p-3 text-xs space-y-1">
          <div className="font-semibold text-blue-900 dark:text-blue-200">
            AI removed / swapped item(s) from this order — verify before saving:
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-foreground/90">
            {matchedRemovalsOrSwaps.map((i, idx) => (
              <li key={idx}>
                <b className="uppercase">{i.op}:</b>{' '}
                {i.op === 'swap' && i.replaceProductId && i.replaceProductName
                  ? `${i.replaceProductName} → ${i.productName}`
                  : i.productName}
                {i.phraseUsed ? ` (from chat: "${i.phraseUsed}")` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}

      {unmatchedItems.length > 0 && (
        <div className="mb-3 space-y-2 text-xs">
          {unmatchedAdds.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-1.5">
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                AI could not match {unmatchedAdds.length} item(s) — pick them manually:
              </div>
              <div className="flex flex-wrap gap-2">
                {unmatchedAdds.map((u, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onSearchProduct(u.productName)}
                    className="rounded-md border border-amber-500/40 bg-background px-2 py-1 hover:bg-muted font-medium"
                  >
                    {u.op !== 'add' ? `${u.op.toUpperCase()}: ` : ''}
                    {u.quantity}× {u.productName} — Search
                  </button>
                ))}
              </div>
            </div>
          )}
          {unmatchedRemovals.length > 0 && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 space-y-1">
              <div className="font-semibold text-rose-900 dark:text-rose-200">
                AI could not match {unmatchedRemovals.length} item(s) to remove — remove manually from the list below:
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-foreground/90">
                {unmatchedRemovals.map((u, idx) => (
                  <li key={idx}>
                    <b className="uppercase text-rose-700 dark:text-rose-300">REMOVE:</b> {u.quantity}× {u.productName}
                    {u.phraseUsed ? ` (from chat: "${u.phraseUsed}")` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </>
  );
}
