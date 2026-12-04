'use client';

import { Button } from '@/components/ui/button';
import { PartOnlyBadge } from '@/components/dashboard/supplier-returns/part-only-input';
import { CR_DAMAGED_ACTION_LABELS, type CustomerReturn, type CustomerReturnAction } from '@/types/customer-returns.types';

interface Props {
  ret: CustomerReturn;
  /** Owners on an open case: Throw away / Sell 2nd-hand buttons on damaged pieces. */
  canDecideDamaged: boolean;
  busy: boolean;
  run: (action: CustomerReturnAction) => void;
}

/** The case's pieces: good / damaged counts, which part, swapped-in parts, and the owners' damaged-piece buttons. */
export function CustomerReturnItems({ ret, canDecideDamaged, busy, run }: Props) {
  return (
    <ul className="space-y-1 text-sm">
      {ret.items.map((i) => (
        <li key={i.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="break-words">
            {i.qty}× {i.productName}
            {i.parentProductName && <span className="text-xs text-muted-foreground"> from {i.parentProductName}</span>}
          </span>
          <PartOnlyBadge part={i.partDescription} />
          {ret.checkedAt && i.goodQty > 0 && <span className="text-xs text-emerald-700">{i.goodQty} good</span>}
          {i.damagedQty > 0 && i.damagedAction !== 'never_came_back' && <span className="text-xs text-red-700">{i.damagedQty} damaged</span>}
          {i.swappedFromShelfQty > 0 && (
            <span className="rounded-full border border-teal-300 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800">
              {i.swappedFromShelfQty} swapped from shelf
            </span>
          )}
          {i.damagedAction && <span className="text-xs text-muted-foreground">({CR_DAMAGED_ACTION_LABELS[i.damagedAction]})</span>}
          {canDecideDamaged && ret.checkedAt && i.damagedQty > 0 && !i.damagedAction && (
            <span className="flex gap-1">
              <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={busy}
                onClick={() => run({ action: 'damaged_action', id: ret.id, itemId: i.id, damagedAction: 'throw_away' })}>Throw away</Button>
              <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={busy}
                onClick={() => run({ action: 'damaged_action', id: ret.id, itemId: i.id, damagedAction: 'second_hand' })}>Sell 2nd-hand</Button>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Damaged pieces on a re-ship that still have no fresh part in the parcel. */
export const unswappedDamage = (ret: CustomerReturn) =>
  ret.items.reduce((s, i) => s + Math.max(0, i.damagedQty - i.swappedFromShelfQty), 0);

/** "Takip / lid of Steamer" or "Lid 42cm (from Wok with lid)": a case piece in one line of text. */
export function crItemLabel(i: { productName: string; partDescription: string | null; parentProductName: string | null }): string {
  if (i.partDescription) return `${i.partDescription} of ${i.productName}`;
  if (i.parentProductName) return `${i.productName} (from ${i.parentProductName})`;
  return i.productName;
}
