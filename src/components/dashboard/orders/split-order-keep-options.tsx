'use client';

import { Bus, PauseCircle } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import type { SplitContext } from '@/types/order-split.types';

/**
 * The original's bus mark and ship hold: the new order keeps them only if ticked.
 * Bus starts ticked (the shipping method usually stays); a hold starts unticked
 * (a split is usually to ship part now), but staff see why the original waits.
 */
export function SplitOrderKeepOptions({
  context,
  shortCode,
  copyBus,
  copyHold,
  onCopyBus,
  onCopyHold,
}: {
  context: SplitContext | null;
  shortCode: string;
  copyBus: boolean;
  copyHold: boolean;
  onCopyBus: (v: boolean) => void;
  onCopyHold: (v: boolean) => void;
}) {
  if (!context?.bus && !context?.hold) return null;
  return (
    <div className="space-y-2 rounded-lg border p-3 text-xs">
      {context.bus && (
        <label className="flex items-start gap-2">
          <Checkbox className="mt-0.5" checked={copyBus} onCheckedChange={(c) => onCopyBus(Boolean(c))} />
          <span>
            <span className="flex items-center gap-1 font-medium">
              <Bus className="h-3.5 w-3.5" /> New order goes by bus too
            </span>
            <span className="text-muted-foreground">
              #{shortCode} is marked for {context.bus.busCompany} — {context.bus.destination}.
              {!copyBus && ' Unticked: the new order ships by courier (SPX).'}
            </span>
          </span>
        </label>
      )}
      {context.hold && (
        <label className="flex items-start gap-2">
          <Checkbox className="mt-0.5" checked={copyHold} onCheckedChange={(c) => onCopyHold(Boolean(c))} />
          <span>
            <span className="flex items-center gap-1 font-medium">
              <PauseCircle className="h-3.5 w-3.5" /> Keep the new order on hold too
            </span>
            <span className="text-muted-foreground">
              #{shortCode} is on hold: “{context.hold.text}”.
              {context.hold.grouped && ' Ticked: it joins the same ship-together group.'}
              {!copyHold && ' Unticked: the new order can ship right away.'}
            </span>
          </span>
        </label>
      )}
    </div>
  );
}
