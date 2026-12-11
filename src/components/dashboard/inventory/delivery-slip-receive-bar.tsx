'use client';

import { CheckSquare, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { sumVariantDraftQty } from '@/lib/delivery-slip-receive-rules';
import type { DeliverySlipLine, DeliverySlipLineDraft, DeliverySlipLineStatus } from '@/types';

export function DeliverySlipLineStatusBadge({
  status,
  qty,
  receivedQty,
}: {
  status: DeliverySlipLineStatus;
  qty: number;
  receivedQty: number;
}) {
  switch (status) {
    case 'matched':
      return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 text-[10px]">✓ {receivedQty}/{qty}</Badge>;
    case 'short':
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100 text-[10px]">{receivedQty}/{qty} (short)</Badge>;
    case 'over':
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 text-[10px]">{receivedQty}/{qty} (over)</Badge>;
    case 'pending':
      return <Badge variant="secondary" className="text-[10px]">0/{qty} pending</Badge>;
    case 'unmatched':
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 text-[10px]">Match needed</Badge>;
    case 'not_in_list':
      return <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100 text-[10px]">Not in list</Badge>;
    case 'removed':
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100 text-[10px]">Removed</Badge>;
  }
}

const shortTime = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const EMPTY_DRAFT: DeliverySlipLineDraft = {
  qty: '',
  variantCounts: {},
  discrepancyReason: '',
};

export function DeliverySlipReceiveBar({
  line,
  draft,
  busy,
  closeShortBusy = false,
  disabled,
  onChange,
  onReceiveSingle,
  onCloseShort,
}: {
  line: DeliverySlipLine;
  draft: DeliverySlipLineDraft | undefined;
  busy: boolean;
  closeShortBusy?: boolean;
  disabled: boolean;
  onChange: (next: DeliverySlipLineDraft) => void;
  onReceiveSingle: () => void;
  onCloseShort?: () => void;
}) {
  const receive = line.receive;
  if (!receive) return null;

  const current = draft || EMPTY_DRAFT;
  const hasVariants = !!(receive.variants && receive.variants.length > 0);
  const enteredQty = hasVariants
    ? sumVariantDraftQty(receive.variants!, current.variantCounts)
    : Math.round(Number(current.qty) || 0);
  const isShort = enteredQty > 0 && enteredQty < receive.remainingQty;
  const isOver = enteredQty > receive.remainingQty;

  // The rest of the purchase line is not coming: drop it (nothing added to stock).
  const closeShortButton = onCloseShort && (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-7 border-amber-300 bg-white px-2 text-xs text-amber-700 hover:bg-amber-50"
      disabled={disabled}
      title="The rest is not coming: drop it from the purchase"
      onClick={onCloseShort}
    >
      {closeShortBusy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <CheckSquare className="mr-1 h-3.5 w-3.5" />} Close short
    </Button>
  );

  return (
    <div
      data-no-export="true"
      className="mt-2 space-y-1.5 rounded-md border border-indigo-200 bg-indigo-50/50 p-2 font-sans"
    >
      {receive.pickerCount && (
        <div className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900">
          {receive.pickerCount.byName || 'A picker'} counted{' '}
          {receive.pickerCount.unit1 != null ? `${receive.pickerCount.unit1} on the shelf ` : 'this '}
          while picking ({shortTime(receive.pickerCount.at)}). If pieces from this delivery were already on the shelf
          then, receive only the rest.
        </div>
      )}

      {receive.reservedFor && (
        <div className="rounded border border-violet-300 bg-violet-50 px-2 py-1 text-[11px] font-medium text-violet-900">
          🔒 {receive.reservedFor.qty} {receive.reservedFor.qty === 1 ? 'pc' : 'pcs'} reserved for a replacement:{' '}
          {receive.reservedFor.orders.map((o) => `#${o.shortId} ${o.customerName} (${o.qty})`).join(', ')}. Tag and set
          aside for the picker.
        </div>
      )}

      {hasVariants ? (
        <div className="space-y-1">
          <div className="text-[11px] font-semibold text-indigo-900">How many of each?</div>
          {receive.variants!.map((v) => (
            <label key={v.id} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 flex-1 break-words font-medium text-slate-700">{v.label}</span>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="0"
                disabled={disabled}
                value={current.variantCounts[v.id] || ''}
                onChange={(e) =>
                  onChange({
                    ...current,
                    variantCounts: { ...current.variantCounts, [v.id]: e.target.value },
                  })
                }
                className="h-7 w-16 shrink-0 bg-white text-xs border-indigo-200 focus-visible:ring-indigo-500"
              />
            </label>
          ))}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className={`text-[11px] font-semibold ${isShort ? 'text-red-600' : isOver ? 'text-amber-700' : 'text-slate-600'}`}>
              Total: {enteredQty} / {receive.remainingQty}
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                className="h-7 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700"
                disabled={disabled}
                onClick={onReceiveSingle}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Receive'}
              </Button>
              {closeShortButton}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            placeholder={`Qty (exp ${receive.remainingQty})`}
            disabled={disabled}
            value={current.qty}
            onChange={(e) => onChange({ ...current, qty: e.target.value })}
            className={`h-7 w-28 bg-white text-xs ${
              isShort ? 'border-red-300 focus-visible:ring-red-500' : isOver ? 'border-amber-400 focus-visible:ring-amber-500' : 'border-indigo-200 focus-visible:ring-indigo-500'
            }`}
          />
          <Button
            type="button"
            size="sm"
            className="h-7 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700"
            disabled={disabled}
            onClick={onReceiveSingle}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Receive'}
          </Button>
          {closeShortButton}
        </div>
      )}

      {isShort && (
        <Input
          placeholder="Why is it short? (e.g. Kulang 2 pcs)"
          disabled={disabled}
          value={current.discrepancyReason}
          onChange={(e) => onChange({ ...current, discrepancyReason: e.target.value })}
          className="h-7 border-red-200 bg-red-50 text-xs focus-visible:ring-red-500"
        />
      )}

      {isOver && (
        <div className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900">
          More than expected ({enteredQty} vs {receive.remainingQty}). Count again. If the supplier really sent extra, you can
          still receive it.
        </div>
      )}
    </div>
  );
}
