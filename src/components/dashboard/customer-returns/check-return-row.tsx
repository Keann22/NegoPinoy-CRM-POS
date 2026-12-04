'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PartOnlyInput } from '@/components/dashboard/supplier-returns/part-only-input';
import { SwapSourcePicker, type SwapSource } from './swap-source-picker';

export type Count = { good: string; damaged: string };

interface Props {
  name: string;
  /** e.g. "from Wok with lid" for a bundle part. */
  sub?: string;
  qty: number;
  count: Count;
  onCount: (key: keyof Count, v: string) => void;
  /** Single SKU with damage: which part is damaged. */
  part?: { value: string; onChange: (v: string) => void };
  /** Re-ship with damage: put a fresh piece from the shelf in the parcel. */
  swap?: { on: boolean; onToggle: (on: boolean) => void; source?: SwapSource; onSource?: (s: SwapSource) => void };
}

/** One line of the check: Good / Damaged, plus the part and shelf-swap options when something is damaged. */
export function CheckReturnRow({ name, sub, qty, count, onCount, part, swap }: Props) {
  const sum = Number(count.good || 0) + Number(count.damaged || 0);
  const off = count.good !== '' && count.damaged !== '' && sum !== qty;
  const damaged = Number(count.damaged) > 0;
  return (
    <div className={`rounded border p-2 space-y-2 ${off ? 'border-destructive' : ''}`}>
      <p className="text-sm font-medium leading-tight break-words">
        {name} <span className="text-muted-foreground">· {qty} pc(s)</span>
        {sub && <span className="block text-[11px] font-normal text-muted-foreground">{sub}</span>}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs text-emerald-700">Good</Label>
          <Input type="number" inputMode="numeric" min={0} max={qty} value={count.good} onChange={(e) => onCount('good', e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-red-700">Damaged</Label>
          <Input type="number" inputMode="numeric" min={0} max={qty} value={count.damaged} onChange={(e) => onCount('damaged', e.target.value)} />
        </div>
      </div>
      {off && <p className="text-[11px] text-destructive">Adds up to {sum}, should be {qty}.</p>}
      {damaged && part && (
        <div className="space-y-1">
          <Label className="text-xs">Only a part damaged? (optional)</Label>
          <PartOnlyInput value={part.value} onChange={part.onChange} />
        </div>
      )}
      {damaged && swap && (
        <div className="space-y-2 rounded bg-teal-50/60 p-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={swap.on} onChange={(e) => swap.onToggle(e.target.checked)} />
            <span>Swap fresh part from shelf into parcel ({count.damaged})</span>
          </label>
          {swap.on && swap.source && swap.onSource && <SwapSourcePicker productName={name} value={swap.source} onChange={swap.onSource} />}
        </div>
      )}
    </div>
  );
}
