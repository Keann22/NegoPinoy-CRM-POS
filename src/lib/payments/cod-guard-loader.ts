import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessengerAiAction } from '@/types';
import {
  evaluateCodCompletionWarnings,
  extractPendingPaymentProofs,
  type CodCompletionWarning,
} from '@/lib/payments/cod-complete-guard';

/**
 * Loads live order data for the Complete COD Payment guard: tracking, shipping
 * type, the current balance (not the possibly stale list row), pending Copilot
 * payment cards and COD Payed rows already logged (Rejected ones ignored).
 */
export async function loadCodGuardWarnings(
  supabase: SupabaseClient | null,
  orderId: string,
  fallbackBalanceDue: number,
): Promise<CodCompletionWarning[]> {
  const [ordRes, proofs, codRes] = await Promise.all([
    supabase
      ? supabase
          .from('orders')
          .select('tracking_number, shipping_payment_type, balance_due')
          .eq('id', orderId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    fetch(`/api/messenger-ai/for-order?orderId=${encodeURIComponent(orderId)}`)
      .then(async (res) => {
        if (!res.ok) return [];
        const json = (await res.json()) as { primary?: MessengerAiAction[]; hints?: MessengerAiAction[] };
        return extractPendingPaymentProofs([...(json.primary ?? []), ...(json.hints ?? [])]);
      })
      .catch(() => []),
    supabase
      ? supabase
          .from('payments')
          .select('id, amount, payment_date, status')
          .eq('order_id', orderId)
          .eq('payment_method', 'COD Payed')
      : Promise.resolve({ data: [] }),
  ]);

  const ordRow = ordRes?.data as {
    tracking_number?: string | null;
    shipping_payment_type?: string | null;
    balance_due?: number | string | null;
  } | null;
  const codRows = (codRes?.data ?? []) as Array<{
    id: string;
    amount: number | string | null;
    payment_date?: string | null;
    status?: string | null;
  }>;

  return evaluateCodCompletionWarnings({
    trackingNumber: ordRow?.tracking_number ?? null,
    shippingPaymentType: ordRow?.shipping_payment_type ?? null,
    pendingPaymentProofs: proofs,
    existingCodPayments: codRows
      .filter((row) => row.status !== 'Rejected')
      .map((row) => ({ id: row.id, amount: Number(row.amount || 0), paymentDate: row.payment_date ?? null })),
    balanceDue: ordRow?.balance_due != null ? Number(ordRow.balance_due) : fallbackBalanceDue,
  });
}
