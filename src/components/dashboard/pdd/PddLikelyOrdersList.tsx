'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import type { UnboxBindablePo } from '@/types';
import { fetchPosMissingBoxApi } from '@/hooks/pddUnboxApi';

interface PddLikelyOrdersListProps {
  boxNo: string;
  busy: boolean;
  onPick: (poId: string) => void;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });

/**
 * Unknown China box: the open Pinduoduo orders that have no box # yet, oldest first.
 * Picking one links the box to that order and remembers the number.
 */
export function PddLikelyOrdersList({ boxNo, busy, onPick }: PddLikelyOrdersListProps) {
  const [rows, setRows] = useState<UnboxBindablePo[] | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchPosMissingBoxApi().then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, []);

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
          Open the box: if the items match one of these orders, tap it. These orders have no box # saved yet
          (oldest first).
        </p>
      </div>
      <div className="space-y-1.5 max-h-60 overflow-y-auto">
        {visible.map((po) => (
          <div key={po.poId} className="flex items-center justify-between gap-2 rounded-md border bg-white p-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold truncate">{po.itemsSummary}</p>
              <p className="text-[11px] text-muted-foreground">
                {po.openQty} pcs · ordered {fmtDate(po.createdAt)}
                {po.platformOrderNo ? ` · ${po.platformOrderNo}` : ''}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => onPick(po.poId)}
              className="h-8 shrink-0 bg-emerald-600 hover:bg-emerald-700 text-xs"
            >
              This box
            </Button>
          </div>
        ))}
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
