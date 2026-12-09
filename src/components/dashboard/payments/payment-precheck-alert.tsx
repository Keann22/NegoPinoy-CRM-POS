'use client';

import React from 'react';
import { AlertTriangle, CheckCircle2, Split } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { PaymentPrecheckOutcome } from '@/lib/payments/payment-precheck-rules';

interface PaymentPrecheckAlertProps {
  outcome: PaymentPrecheckOutcome;
  hasCopilotCard: boolean;
  appendAmount?: number;
  isManagement: boolean;
  busy: boolean;
  overrideChecked: boolean;
  overrideReason: string;
  onOverrideCheckedChange: (checked: boolean) => void;
  onOverrideReasonChange: (reason: string) => void;
  onAppendShare: () => void;
  onCloseCard: () => void;
  onSplitExisting: () => void;
  onDismiss: () => void;
}

export function PaymentPrecheckAlert({
  outcome,
  hasCopilotCard,
  appendAmount,
  isManagement,
  busy,
  overrideChecked,
  overrideReason,
  onOverrideCheckedChange,
  onOverrideReasonChange,
  onAppendShare,
  onCloseCard,
  onSplitExisting,
  onDismiss,
}: PaymentPrecheckAlertProps) {
  if (outcome.status === 'ok') return null;

  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-2.5">
      <div className="flex items-start gap-2 font-semibold text-amber-900 dark:text-amber-200">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
        <span>{outcome.message}</span>
      </div>

      {outcome.status === 'partly_logged' && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={busy} onClick={onAppendShare}>
            Add {(appendAmount ?? outcome.remainingAmount).toLocaleString('en-PH', { style: 'currency', currency: 'PHP' }).replace('PHP', '₱')} to this order
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onDismiss}>
            Edit amount
          </Button>
        </div>
      )}

      {outcome.status === 'fully_logged' && (
        <div className="flex flex-wrap gap-2">
          {hasCopilotCard && (
            <Button type="button" size="sm" disabled={busy} onClick={onCloseCard}>
              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Close the card
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onDismiss}>
            Back to form
          </Button>
        </div>
      )}

      {outcome.status === 'whole_amount_on_one_order' && (
        <div className="flex flex-wrap gap-2">
          {outcome.canSplit && (
            <Button type="button" size="sm" disabled={busy} onClick={onSplitExisting}>
              <Split className="h-3.5 w-3.5 mr-1" /> Split this payment
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onDismiss}>
            Back to form
          </Button>
        </div>
      )}

      {outcome.status === 'other_customer' && (
        <div className="space-y-2">
          {isManagement ? (
            <>
              <label className="flex items-center gap-2 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={overrideChecked}
                  onChange={(e) => onOverrideCheckedChange(e.target.checked)}
                />
                <span>Owner override: save anyway (flagged)</span>
              </label>
              {overrideChecked && (
                <Textarea
                  value={overrideReason}
                  onChange={(e) => onOverrideReasonChange(e.target.value)}
                  placeholder="Required: why is this reference reused on another customer?"
                  className="text-xs min-h-[58px] bg-background"
                />
              )}
            </>
          ) : (
            <p className="text-[11px] text-rose-700 dark:text-rose-300 font-medium">
              Ask an owner if this reference really needs to be logged on another customer.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
