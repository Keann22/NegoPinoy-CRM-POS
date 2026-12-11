'use client';

import { useCallback, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import type {
  SettleStatementMismatchInput,
  SettleStatementMismatchResult,
} from '@/types/payment-log.types';

const peso = (n: number) =>
  `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Settles a "Ref found on statement, amount differs" card (add the difference, or verify with a reason). */
export function useStatementMismatchSettle(onDone: () => Promise<void> | void) {
  const { toast } = useToast();
  const [isSettling, setIsSettling] = useState(false);

  const settleMismatch = useCallback(
    async (input: SettleStatementMismatchInput): Promise<boolean> => {
      setIsSettling(true);
      try {
        const res = await fetch('/api/payments/manage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'settle_statement_mismatch', ...input }),
        });
        const data = (await res.json()) as Partial<SettleStatementMismatchResult> & { error?: string };
        if (!res.ok) throw new Error(data.error || 'Could not settle this statement line.');
        const count = data.verifiedIds?.length || 0;
        const added = data.addedTo;
        toast({
          title: `Ref ${input.statementRef}: verified ${count} payment${count === 1 ? '' : 's'}`,
          description: added
            ? `${peso(added.amount)} added to the payment${added.storeCredit > 0 ? `, ${peso(added.storeCredit)} of it to store credit` : ''}.`
            : 'The reason is saved on the payment and the order.',
        });
        await onDone();
        return true;
      } catch (err: unknown) {
        toast({
          variant: 'destructive',
          title: 'Not verified',
          description: err instanceof Error ? err.message : String(err),
        });
        return false;
      } finally {
        setIsSettling(false);
      }
    },
    [onDone, toast],
  );

  return { settleMismatch, isSettling };
}
