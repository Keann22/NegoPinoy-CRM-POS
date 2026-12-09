'use client';

import React from 'react';
import { TransferOrdersPicker } from './transfer-orders-picker';
import type { GcashTransferState } from '@/hooks/useGcashTransfer';
import type { UseFormReturn } from 'react-hook-form';
import type { PaymentFormValues } from '@/hooks/useLogPaymentSubmission';

const SPLIT_METHODS = ['GCash', 'Maya', 'Bank Transfer'];

interface PaymentSplitAndCashSectionProps {
  form: UseFormReturn<PaymentFormValues>;
  selectedMethod: string;
  isStoreCredit: boolean;
  splitMode: boolean;
  onSplitModeChange: (checked: boolean) => void;
  isSplit: boolean;
  transfer: GcashTransferState;
  mainOrderId: string;
  watchAmount: number;
  isCashierOrMgmt: boolean;
}

export function PaymentSplitAndCashSection({
  form,
  selectedMethod,
  isStoreCredit,
  splitMode,
  onSplitModeChange,
  isSplit,
  transfer,
  mainOrderId,
  watchAmount,
  isCashierOrMgmt,
}: PaymentSplitAndCashSectionProps) {
  return (
    <>
      {!isStoreCredit && SPLIT_METHODS.includes(selectedMethod) && (
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-primary"
            checked={splitMode}
            onChange={(e) => onSplitModeChange(e.target.checked)}
          />
          <span>
            <b>This GCash also paid other orders</b>
            <span className="block text-xs text-muted-foreground">
              Same customer only. Put the whole GCash amount above, then tick the orders.
            </span>
          </span>
        </label>
      )}

      {isSplit && <TransferOrdersPicker transfer={transfer} mainOrderId={mainOrderId} gcashAmount={watchAmount} />}

      {selectedMethod === 'Cash' && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-800 p-3 text-xs space-y-2">
          <p className="text-amber-800 dark:text-amber-300">
            Walk-in cash is tracked in <b>Office Cash Box</b> (Czary / backup Jas). Proof photo is optional.
          </p>
          <p className="text-amber-800 dark:text-amber-300">
            Customer sent a GCash, InstaPay, bank or remittance screenshot? Pick <b>GCash</b> or{' '}
            <b>Bank Transfer</b> instead, not Cash.
          </p>
          {isCashierOrMgmt && (
            <label className="flex items-center gap-2 cursor-pointer font-medium text-foreground">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={Boolean(form.watch('cashAlreadyInBox'))}
                onChange={(e) => form.setValue('cashAlreadyInBox', e.target.checked)}
              />
              <span>Cash already received in Office Cash Box</span>
            </label>
          )}
        </div>
      )}
    </>
  );
}
