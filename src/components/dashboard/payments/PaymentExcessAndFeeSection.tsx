'use client';

import type { UseFormReturn } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { PaymentFormValues } from '@/hooks/useLogPaymentSubmission';
import type { ExcessDisposition } from '@/types/payment-fee.types';

const EXCESS_OPTIONS: Array<{ value: ExcessDisposition; label: string; hint: string }> = [
  { value: 'store_credit', label: 'Store Credit', hint: 'Save extra to customer credit' },
  { value: 'shipping_fee', label: 'Prepaid Shipping Fee (SF)', hint: 'Add to order SF (no store credit)' },
  { value: 'late_penalty', label: 'Late Payment Penalty', hint: 'Record as penalty (no store credit)' },
  { value: 'tip', label: 'Tip / Keep the change', hint: 'Do not add store credit' },
];

export function PaymentExcessAndFeeSection({
  form,
  extraAmount,
  isSplit,
  watchAmount,
}: {
  form: UseFormReturn<PaymentFormValues>;
  extraAmount: number;
  isSplit: boolean;
  watchAmount: number;
}) {
  const excessDisposition = form.watch('excessDisposition');
  const partialFeeEnabled = Boolean(form.watch('partialFeeEnabled'));
  const partialFeeType = form.watch('partialFeeType');
  const partialFeeAmount = Number(form.watch('partialFeeAmount') || 0);

  if (extraAmount > 0.009) {
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950 space-y-2 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
        <div className="font-semibold flex items-center gap-1.5">
          <span>💡</span>
          <span>Extra ₱{extraAmount.toFixed(2)} above balance — what is this for?</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {EXCESS_OPTIONS.map((opt) => (
            <label
              key={opt.value}
              className={`flex items-start gap-2 rounded-md border p-2 cursor-pointer transition-colors ${
                excessDisposition === opt.value
                  ? 'border-emerald-600 bg-white dark:bg-emerald-950/50'
                  : 'border-emerald-200/80 bg-white/60 dark:border-emerald-800/40 dark:bg-transparent'
              }`}
            >
              <input
                type="radio"
                name="excessDisposition"
                value={opt.value}
                checked={excessDisposition === opt.value}
                onChange={() => {
                  form.setValue('excessDisposition', opt.value);
                  form.setValue('isTip', opt.value === 'tip');
                }}
                className="mt-0.5 accent-emerald-600"
              />
              <span>
                <span className="font-semibold block">{opt.label}</span>
                <span className="text-[10px] opacity-80">{opt.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
    );
  }

  if (isSplit) return null;

  const principal = Math.max(0, watchAmount - Math.max(0, partialFeeAmount));

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-muted-foreground">
        💡 Always enter the exact amount from GCash/Bank. Any excess can go to Store Credit, SF, or Penalty.
      </p>
      <div className="rounded-lg border bg-muted/20 p-2.5 text-xs space-y-2">
        <label className="flex items-center gap-2 cursor-pointer font-medium">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 rounded accent-primary"
            checked={partialFeeEnabled}
            onChange={(e) => {
              form.setValue('partialFeeEnabled', e.target.checked);
              if (!e.target.checked) form.setValue('partialFeeAmount', 0);
            }}
          />
          <span>Includes Shipping Fee or Late Penalty?</span>
        </label>
        {partialFeeEnabled && (
          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Select
                value={partialFeeType}
                onValueChange={(v) => form.setValue('partialFeeType', v as 'late_penalty' | 'shipping_fee')}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="late_penalty">Late Payment Penalty</SelectItem>
                  <SelectItem value="shipping_fee">Prepaid Shipping Fee (SF)</SelectItem>
                </SelectContent>
              </Select>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="Fee amount (₱)"
                className="h-8 text-xs"
                value={partialFeeAmount || ''}
                onChange={(e) => form.setValue('partialFeeAmount', Number(e.target.value || 0))}
              />
            </div>
            {partialFeeAmount > 0 && watchAmount > 0 && (
              <p className="text-[11px] text-muted-foreground">
                ₱{principal.toFixed(2)} toward order balance · ₱{partialFeeAmount.toFixed(2)}{' '}
                {partialFeeType === 'shipping_fee' ? 'Prepaid SF' : 'Late Penalty'} · Total ₱{watchAmount.toFixed(2)}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
