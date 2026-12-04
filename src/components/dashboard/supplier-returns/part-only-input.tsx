'use client';

import { Input } from '@/components/ui/input';
import { RETURN_PART_PRESETS } from '@/types/supplier-returns.types';

interface Props {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  placeholder?: string;
}

/** Which part of the product (e.g. only the lid): a text box plus quick-pick chips. */
export function PartOnlyInput({ value, onChange, id, placeholder = 'e.g. Takip / lid' }: Props) {
  return (
    <div className="space-y-1.5">
      <Input id={id} value={value} maxLength={80} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      <div className="flex flex-wrap gap-1.5">
        {RETURN_PART_PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onChange(p)}
            className={`rounded-full border px-2.5 py-0.5 text-xs ${value === p ? 'border-amber-500 bg-amber-100 text-amber-900' : 'border-border bg-background text-muted-foreground hover:bg-muted'}`}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Amber "Part only: …" badge. */
export function PartOnlyBadge({ part }: { part: string | null | undefined }) {
  if (!part) return null;
  return (
    <span className="inline-flex max-w-full items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 break-words">
      Part only: {part}
    </span>
  );
}
