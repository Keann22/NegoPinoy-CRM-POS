import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { openCasesForCourierReturns } from '@/hooks/useCustomerReturns';
import type { PaymentAuditResponse } from '@/types';

export function usePaymentAudit(enabled: boolean) {
  const { toast } = useToast();
  const [data, setData] = useState<PaymentAuditResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch('/api/accounting/payment-audit', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load payment audit');
      setData(json as PaymentAuditResponse);
    } catch (err) {
      console.error('Payment audit fetch error:', err);
      toast({
        variant: 'destructive',
        title: 'Failed to Load Audit',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setIsLoading(false);
    }
  }, [enabled, toast]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  const applyCredit = async (orderId: string, amount: number) => {
    setBusyId(orderId);
    try {
      const res = await fetch('/api/payments/store-credit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, amount, note: 'Applied from Payment & Remittance Audit' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to apply store credit');
      toast({ title: 'Store Credit Applied', description: `Applied ₱${amount.toFixed(2)} to Order #${orderId.substring(0, 7).toUpperCase()}.` });
      await refetch();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Store Credit Failed',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const batchSettle = async (
    orders: Array<{ orderId: string; amountCollected: number; amountRemitted: number; courierNote?: string }>,
  ) => {
    if (orders.length === 0) return;
    setBusyId('batch');
    try {
      const res = await fetch('/api/accounting/payment-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'batch_settle_cod', orders }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Batch settle failed');
      const skipped = (json.skipped ?? []) as Array<{ orderId: string; reason: string }>;
      const skippedText = skipped
        .map((s) => `#${s.orderId.substring(0, 7).toUpperCase()}: ${s.reason}`)
        .join('; ');
      toast({
        title: 'Batch Settled',
        description: `Settled ${json.settled ?? 0} order(s).${skipped.length ? ` Skipped ${skipped.length}: ${skippedText}.` : ''}`,
      });
      await refetch();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Batch Settle Failed',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const openRts = async (orderId: string) => {
    setBusyId(orderId);
    try {
      await openCasesForCourierReturns([orderId]);
      toast({ title: 'RTS Case Opened', description: `Opened return case for Order #${orderId.substring(0, 7).toUpperCase()}.` });
      await refetch();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Failed to Open RTS',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setBusyId(null);
    }
  };

  return { data, isLoading, busyId, refetch, applyCredit, batchSettle, openRts };
}
