'use client';

import { Button } from '@/components/ui/button';
import { CheckCircle2, Link2, ListChecks, Loader2, Sparkles } from 'lucide-react';
import type { UnboxOpenPoMatch, UnboxParcelItem } from '@/types';

export interface InBagMatch {
  parcelItem: UnboxParcelItem;
  chinaTrackingNo: string | null;
  /** pending = on the list, nobody counted it yet; short = counted, some still missing. */
  kind: 'pending' | 'short';
}

interface PddSmartMatchBannerProps {
  qty: number;
  busy: boolean;
  loadingMatches: boolean;
  inBagMatch: InBagMatch | null;
  openPoMatch: UnboxOpenPoMatch | null;
  onReceiveSplitBagItem: (parcelItemId: string) => Promise<void>;
  onReceiveOntoOpenPo: (poItemId: string) => Promise<void>;
  onGoToBagItem?: (parcelId: string) => void;
}

export function PddSmartMatchBanner({
  qty,
  busy,
  loadingMatches,
  inBagMatch,
  openPoMatch,
  onReceiveSplitBagItem,
  onReceiveOntoOpenPo,
  onGoToBagItem,
}: PddSmartMatchBannerProps) {
  if (inBagMatch?.kind === 'pending') {
    // Nobody counted this line yet (staff can't see its expected qty). Adding stock here
    // would count these pieces twice once the line is counted, so count them on the line.
    const it = inBagMatch.parcelItem;
    return (
      <div className="rounded-lg border-2 border-emerald-500 bg-emerald-50 p-2.5 space-y-2">
        <div className="flex items-start gap-2 text-xs text-emerald-950">
          <ListChecks className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Already on this bag&apos;s list, not counted yet</p>
            <p className="text-[11px] text-emerald-800">
              {inBagMatch.chinaTrackingNo ? `Box ${inBagMatch.chinaTrackingNo}. ` : ''}
              Count the pieces from every box together (including this one) on that line, then save the count there.
            </p>
          </div>
        </div>
        {onGoToBagItem && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => onGoToBagItem(it.parcelId)}
            className="w-full h-10 bg-emerald-600 hover:bg-emerald-700 font-bold text-xs sm:text-sm"
          >
            <ListChecks className="w-4 h-4 mr-1.5" />
            Go to that line
          </Button>
        )}
      </div>
    );
  }

  if (inBagMatch) {
    const it = inBagMatch.parcelItem;
    const exp = Number(it.expectedQty || 0);
    const nextTotal = it.receivedQty + qty;
    const completes = exp > 0 && nextTotal >= exp;

    return (
      <div className="rounded-lg border-2 border-emerald-500 bg-emerald-50 p-2.5 space-y-2">
        <div className="flex items-start gap-2 text-xs text-emerald-950">
          <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Matches open item already in this bag!</p>
            <p className="text-[11px] text-emerald-800">
              Currently {it.receivedQty}/{exp} received
              {inBagMatch.chinaTrackingNo ? ` (Box ${inBagMatch.chinaTrackingNo})` : ''}. Adding this split box avoids a false shortage claim.
            </p>
          </div>
        </div>
        <Button
          type="button"
          disabled={busy}
          onClick={() => onReceiveSplitBagItem(it.id)}
          className="w-full h-10 bg-emerald-600 hover:bg-emerald-700 font-bold text-xs sm:text-sm"
        >
          {busy ? (
            <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 mr-1.5" />
          )}
          Add +{qty} to Bag Item ({completes ? `Completes ${nextTotal}/${exp} ✓` : `${nextTotal}/${exp}`})
        </Button>
      </div>
    );
  }

  if (loadingMatches) {
    return (
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground py-1">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Checking open China orders for this product...
      </div>
    );
  }

  if (openPoMatch) {
    return (
      <div className="rounded-lg border-2 border-indigo-500 bg-indigo-50 p-2.5 space-y-2">
        <div className="flex items-start gap-2 text-xs text-indigo-950">
          <Link2 className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Matches Open China PO ({openPoMatch.remainingQty} pcs open)</p>
            <p className="text-[11px] text-indigo-800">
              {openPoMatch.trackingNo ? `PO Track: ${openPoMatch.trackingNo} · ` : ''}
              {openPoMatch.platformOrderNo ? `Order ${openPoMatch.platformOrderNo} · ` : ''}
              Credits this open PO &amp; preserves unit cost.
            </p>
          </div>
        </div>
        <Button
          type="button"
          disabled={busy}
          onClick={() => onReceiveOntoOpenPo(openPoMatch.poItemId)}
          className="w-full h-10 bg-indigo-600 hover:bg-indigo-700 font-bold text-xs sm:text-sm"
        >
          {busy ? (
            <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 mr-1.5" />
          )}
          Receive +{qty} against Open PO ({openPoMatch.remainingQty} open)
        </Button>
      </div>
    );
  }

  return null;
}
