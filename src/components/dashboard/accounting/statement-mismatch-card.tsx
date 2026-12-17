'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import type {
  SettleStatementMismatchInput,
  StatementAmountMismatch,
} from '@/types/payment-log.types';

const peso = (n: number) =>
  `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Choice = 'add_difference' | 'verify_with_reason';

/**
 * One "Ref found on statement, amount differs" card. It can't be verified as-is: the owner
 * adds the missing money to a payment, or verifies with a written reason (found 2026-12-12:
 * one click verified a ₱3,000 transfer logged as ₱2,443.65 and the extra was never credited).
 */
export function StatementMismatchCard({
  mismatch: m,
  isMutating,
  onSettle,
}: {
  mismatch: StatementAmountMismatch;
  isMutating: boolean;
  onSettle: (input: SettleStatementMismatchInput) => Promise<boolean>;
}) {
  const diff = Math.round((m.statementAmount - m.recordedSum) * 100) / 100;
  const cameInMore = diff > 0;
  const pendingPayments = m.payments.filter((p) => p.status === 'Pending');

  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Choice>(cameInMore ? 'add_difference' : 'verify_with_reason');
  const [addTo, setAddTo] = useState<string>(pendingPayments[0]?.id || '');
  const [reason, setReason] = useState('');

  const canSubmit =
    !isMutating &&
    pendingPayments.length > 0 &&
    (choice === 'add_difference' ? Boolean(addTo) : reason.trim().length >= 5);

  const submit = async () => {
    await onSettle({
      paymentIds: pendingPayments.map((p) => p.id),
      statementRef: m.refNo,
      statementDate: m.statementDate,
      statementDesc: m.statementDesc,
      statementAmount: m.statementAmount,
      resolution: choice,
      addToPaymentId: choice === 'add_difference' ? addTo : null,
      reason: choice === 'verify_with_reason' ? reason.trim() : null,
    });
  };

  return (
    <div className="rounded-md border border-amber-200 bg-amber-50/40 p-2.5 text-xs space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-mono font-semibold">Ref {m.refNo}</span>
          {m.matchSource === 'receipt_datetime' && (
            <span className="ml-1.5 text-[11px] text-amber-800">(matched by receipt date &amp; time)</span>
          )}
          {m.statementDate && <span className="text-muted-foreground"> ({m.statementDate})</span>}
          <span className="ml-2">
            Statement: <strong>{peso(m.statementAmount)}</strong> vs Logged:{' '}
            <strong className="text-destructive">{peso(m.recordedSum)}</strong>
          </span>
          <span className="block text-amber-800">
            {cameInMore
              ? `${peso(diff)} more came in than is logged.`
              : `${peso(Math.abs(diff))} more is logged than came in.`}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={isMutating || pendingPayments.length === 0}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Close' : 'Settle & verify'}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {m.payments.map((p) => (
          <span key={p.id} className="inline-flex items-center gap-1 rounded bg-background px-2 py-0.5 border">
            {p.orderId ? (
              <Link href={`/dashboard/orders/${p.orderId}`} className="font-semibold text-primary hover:underline">
                #{p.orderShortId}
              </Link>
            ) : `#${p.orderShortId}`}
            <span>{p.customerName}</span>
            <strong>{peso(p.amount)}</strong>
            {p.proofUrl && (
              <a href={p.proofUrl} target="_blank" rel="noreferrer" className="text-primary underline ml-1">
                proof
              </a>
            )}
          </span>
        ))}
      </div>

      {open && (
        <div className="space-y-2 rounded-md border bg-background p-2.5">
          <RadioGroup value={choice} onValueChange={(v) => setChoice(v as Choice)} className="gap-2">
            {cameInMore && (
              <div className="flex items-start gap-2">
                <RadioGroupItem value="add_difference" id={`add-${m.refNo}`} className="mt-0.5" />
                <Label htmlFor={`add-${m.refNo}`} className="text-xs font-normal leading-snug">
                  <strong>Add {peso(diff)} to a payment.</strong> It pays the order down; anything over
                  the order total goes to the customer&apos;s store credit.
                </Label>
              </div>
            )}
            {cameInMore && choice === 'add_difference' && (
              <select
                className="ml-6 h-8 rounded-md border bg-background px-2 text-xs"
                value={addTo}
                onChange={(e) => setAddTo(e.target.value)}
              >
                {pendingPayments.map((p) => (
                  <option key={p.id} value={p.id}>
                    #{p.orderShortId} · {p.customerName} · {peso(p.amount)} → {peso(p.amount + diff)}
                  </option>
                ))}
              </select>
            )}
            <div className="flex items-start gap-2">
              <RadioGroupItem value="verify_with_reason" id={`reason-${m.refNo}`} className="mt-0.5" />
              <Label htmlFor={`reason-${m.refNo}`} className="text-xs font-normal leading-snug">
                <strong>Verify as logged, with a reason</strong> (e.g. fee taken by the remittance service).
                The reason is saved on the payment and the order.
              </Label>
            </div>
            {choice === 'verify_with_reason' && (
              <Textarea
                className="ml-6 w-[calc(100%-1.5rem)] text-xs"
                rows={2}
                placeholder="Why do the amounts differ?"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </RadioGroup>
          {cameInMore && (
            <p className="text-muted-foreground">
              Did the extra pay another order? Log it there first (Log Payment → &quot;This GCash also paid
              other orders&quot;), then upload the statement again.
            </p>
          )}
          <div className="flex justify-end">
            <Button type="button" size="sm" className="h-7 text-xs" disabled={!canSubmit} onClick={submit}>
              {choice === 'add_difference' ? `Add ${peso(diff)} and verify` : 'Verify with reason'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
