'use client';

import { AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatPeso } from '@/lib/services/orders/order-merge-rules';
import type { MergePaymentMethod, MergeValidationResult } from '@/types/order-merge.types';

interface MergeOrdersWarningsProps {
  validation: MergeValidationResult;
  paymentMethod: MergePaymentMethod;
}

export function MergeOrdersWarnings({ validation, paymentMethod }: MergeOrdersWarningsProps) {
  return (
    <>
      {validation.revertedFromPacked && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 flex items-start gap-2 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            One or more orders are already <strong>Packed / For Shipping</strong>. Merging reverts the combined order to <strong>Photo</strong> so Edric can re-box everything onto one waybill.
          </span>
        </div>
      )}

      {validation.hasOnHoldRelease && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 flex items-start gap-2 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Merging an <strong>On-Hold</strong> order moves the combined order to <strong>Processing</strong> for picking.
          </span>
        </div>
      )}

      {validation.hasDoubleShippingFee && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 flex items-start gap-2 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            2+ orders have a shipping fee (summed to <strong>{formatPeso(validation.combinedShippingFee)}</strong>). Edit the combined order after merging if the customer should only pay one SF.
          </span>
        </div>
      )}

      {(validation.hasFreeShippingOrder || validation.hasMixedShippingPaymentType) && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 flex items-start gap-2 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            {validation.hasFreeShippingOrder
              ? 'One or more orders are marked Free Shipping (SF pre-paid). Confirm the pre-paid SF still covers the larger combined parcel before booking.'
              : 'Selected orders have different shipping payment types. Verify the combined order’s shipping arrangement after merging.'}
          </span>
        </div>
      )}

      {validation.hasInstallmentOrder && paymentMethod !== 'Installment' && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 flex items-start gap-2 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Switching from <strong>Installment</strong> to <strong>{paymentMethod}</strong> will clear the monthly installment schedule on the combined order.
          </span>
        </div>
      )}
    </>
  );
}

interface MergeOrdersSummaryProps {
  validation: MergeValidationResult;
  paymentMethod: MergePaymentMethod;
  installmentMonths: string;
}

export function MergeOrdersSummary({
  validation,
  paymentMethod,
  installmentMonths,
}: MergeOrdersSummaryProps) {
  const months = Number(installmentMonths);
  const showMonthly =
    paymentMethod === 'Installment' && Number.isInteger(months) && months >= 1 && months <= 60;

  return (
    <div className="rounded-lg border bg-muted/40 p-3 space-y-1.5 text-xs">
      <div className="flex justify-between">
        <span className="text-muted-foreground">Combined Total</span>
        <span className="font-semibold">{formatPeso(validation.combinedTotal)}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-muted-foreground">Combined Paid (moves directly, no Store Credit bounce)</span>
        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
          {formatPeso(validation.combinedPaid)}
        </span>
      </div>
      <div className="flex justify-between border-t pt-1.5">
        <span className="text-muted-foreground">Remaining Balance</span>
        <span className="font-bold">{formatPeso(validation.combinedBalance)}</span>
      </div>
      {showMonthly && (
        <div className="flex justify-between">
          <span className="text-muted-foreground">Est. Monthly ({months} mos)</span>
          <span className="font-semibold">
            {formatPeso(validation.combinedBalance / months)} / mo
          </span>
        </div>
      )}
      <div className="flex justify-between">
        <span className="text-muted-foreground">Resulting Status</span>
        <Badge variant="outline">{validation.previewStatus}</Badge>
      </div>
    </div>
  );
}
