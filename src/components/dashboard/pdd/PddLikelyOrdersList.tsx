'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2 } from 'lucide-react';
import type { UnboxLikelyOrder } from '@/types';
import { fetchLikelyOrdersForBoxApi } from '@/hooks/pddUnboxApi';

interface PddLikelyOrdersListProps {
  boxNo: string;
  packageId?: string;
  busy: boolean;
  onPick: (poId: string) => void;
  onGoToBagItem?: (parcelId: string) => void;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });

/**
 * Ranked likely open PDD orders for an unrecognized China box:
 * sibling-prefix matches first, then partial-split orders, then orders with no box # yet.
 */
export function PddLikelyOrdersList({
  boxNo,
  packageId,
  busy,
  onPick,
  onGoToBagItem,
}: PddLikelyOrdersListProps) {
  const [rows, setRows] = useState<UnboxLikelyOrder[] | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      fetchLikelyOrdersForBoxApi(boxNo, packageId)
        .then((r) => {
          if (alive) setRows(r);
        })
        .catch(() => {
          if (alive) setRows([]);
        });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [boxNo, packageId]);

  if (rows === null) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Looking for likely orders...
      </p>
    );
  }
  if (rows.length === 0) return null;
  const visible = showAll ? rows : rows.slice(0, 6);

  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-2.5 space-y-2">
      <div>
        <p className="text-xs font-semibold text-indigo-900">Likely orders for box {boxNo}</p>
        <p className="text-[11px] text-indigo-800/80">
          Batch-prefix &amp; split matches appear first. Tap to link this box to its order.
        </p>
      </div>
      <div className="space-y-1.5 max-h-60 overflow-y-auto">
        {visible.map((po) => {
          const isSibling = po.matchKind === 'sibling_prefix';
          const isSplit = po.matchKind === 'partial_split';
          const canJumpInBag = Boolean(po.inCurrentBagParcelId && po.inCurrentBagPending && onGoToBagItem);

          return (
            <div
              key={po.poId}
              className={`flex items-center justify-between gap-2 rounded-md border p-2 ${
                isSibling ? 'border-emerald-300 bg-emerald-50/70' : 'bg-white'
              }`}
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1">
                  {isSibling && (
                    <Badge className="bg-emerald-600 text-white text-[10px] px-1.5 py-0">
                      Batch {po.matchedPrefix}…
                    </Badge>
                  )}
                  {isSplit && (
                    <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 text-[10px] px-1.5 py-0">
                      Split waiting · {po.alreadyReceivedQty || 0} rcvd
                    </Badge>
                  )}
                  {po.matchKind === 'missing_box' && (
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                      No box # yet
                    </Badge>
                  )}
                  {isSibling && (
                    <span className="text-[10px] font-medium text-emerald-800">
                      Likely split box{po.siblingBoxNo ? ` (${po.siblingBoxNo})` : ''}
                    </span>
                  )}
                </div>
                <p className="text-xs font-semibold truncate">{po.itemsSummary}</p>
                <p className="text-[11px] text-muted-foreground">
                  {po.openQty} pcs open · ordered {fmtDate(po.createdAt)}
                  {po.platformOrderNo ? ` · ${po.platformOrderNo}` : ''}
                </p>
              </div>
              {canJumpInBag ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => onGoToBagItem!(po.inCurrentBagParcelId!)}
                  className="h-8 shrink-0 bg-indigo-600 hover:bg-indigo-700 text-xs"
                >
                  In bag · Count
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => onPick(po.poId)}
                  className="h-8 shrink-0 bg-emerald-600 hover:bg-emerald-700 text-xs"
                >
                  {isSibling || isSplit ? 'Add split box' : 'This box'}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {rows.length > visible.length && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="text-[11px] font-medium text-indigo-700 hover:underline"
        >
          Show all {rows.length}
        </button>
      )}
    </div>
  );
}
