'use client';

import { CheckCircle2, ClipboardList, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { IrregularFlagReview } from '@/types/inventory-guardian.types';
import type { IrregularFlagRef } from '@/hooks/useIrregularCountMonitor';

const phShort = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

interface Props {
  flag: IrregularFlagRef;
  productId?: string;
  productName?: string;
  reviewed: IrregularFlagReview | null;
  busy: boolean;
  onReviewed: (flag: IrregularFlagRef) => void;
  onRecount?: (productId: string, productName: string, flag: IrregularFlagRef) => void;
}

/** Recount + Reviewed buttons for one monitor flag, or who handled it and when. */
export function IrregularFlagActions({ flag, productId, productName, reviewed, busy, onReviewed, onRecount }: Props) {
  if (reviewed) {
    return (
      <span className="text-[11px] text-muted-foreground flex items-center gap-1 shrink-0">
        <CheckCircle2 className="h-3 w-3 text-emerald-600" />
        {reviewed.outcome === 'recount' ? 'Sent to Recount' : 'Reviewed'} · {reviewed.byName}, {phShort(reviewed.at)}
      </span>
    );
  }
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {onRecount && productId && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => onRecount(productId, productName || 'Product', flag)}
          className="h-7 px-2 text-[11px] gap-1"
        >
          <ClipboardList className="h-3 w-3" /> {busy ? 'Saving...' : 'Recount'}
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => onReviewed(flag)}
        className="h-7 px-2 text-[11px] gap-1"
      >
        <Eye className="h-3 w-3" /> Reviewed
      </Button>
    </div>
  );
}
