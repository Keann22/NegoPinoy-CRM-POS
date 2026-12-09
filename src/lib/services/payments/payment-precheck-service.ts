import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyPaymentPrecheck,
  type ExistingRefPayment,
  type PaymentPrecheckOutcome,
} from '@/lib/payments/payment-precheck-rules';
import { isOwnPhoneNumberRef } from '@/lib/services/payments/payment-ref-utils';
import { CopilotError } from '@/lib/services/messenger-ai/messenger-context-builder';
import { shortOrderId } from '@/lib/shipping/ship-hold-rules';
import type { PaymentProofPayload } from '@/types';

export async function runPaymentPrecheck(
  supabase: SupabaseClient,
  input: {
    referenceNumber: string | null;
    totalAmount: number;
    shares: Array<{ orderId: string; amount: number }>;
    customerId: string | null;
    isManagement: boolean;
  }
): Promise<PaymentPrecheckOutcome> {
  const digits = String(input.referenceNumber || '').replace(/\D/g, '');
  if (digits.length < 8 || isOwnPhoneNumberRef(digits)) {
    return { status: 'ok' };
  }

  const tail = digits.slice(-9);
  const orFilter =
    digits.length >= 13
      ? `reference_number.ilike.%${tail}%,reference_number.ilike.${digits.slice(0, 11)}%`
      : `reference_number.ilike.%${tail}%`;

  const { data, error } = await supabase
    .from('payments')
    .select('id, order_id, amount, transfer_id, transfer_amount, ocr_amount, status, orders(id, customer_id, customers(full_name))')
    .or(orFilter)
    .neq('status', 'Rejected')
    .limit(20);
  if (error) throw error;

  const existingRefPayments: ExistingRefPayment[] = ((data ?? []) as Array<Record<string, unknown>>)
    .filter((r) => Boolean(r.order_id))
    .map((r) => {
      const ord = (Array.isArray(r.orders) ? r.orders[0] : r.orders) as Record<string, unknown> | null;
      const cust = ord
        ? ((Array.isArray(ord.customers) ? ord.customers[0] : ord.customers) as { full_name?: string } | null)
        : null;
      return {
        id: String(r.id),
        orderId: String(r.order_id),
        customerId: ord?.customer_id ? String(ord.customer_id) : null,
        customerName: cust?.full_name ? String(cust.full_name) : null,
        amount: Number(r.amount || 0),
        transferId: r.transfer_id ? String(r.transfer_id) : null,
        transferAmount: r.transfer_amount != null ? Number(r.transfer_amount) : null,
        ocrAmount: r.ocr_amount != null ? Number(r.ocr_amount) : null,
        status: r.status ? String(r.status) : null,
      };
    });

  return classifyPaymentPrecheck({ ...input, existingRefPayments });
}

export async function assertNotDuplicatePayment(
  supabase: SupabaseClient,
  payload: PaymentProofPayload,
  shares: Array<{ orderId: string; amount: number }>
) {
  const digits = String(payload.referenceNumber || '').replace(/\D/g, '');
  if (digits.length >= 8) {
    const tail = digits.slice(-9);
    const orFilter =
      digits.length >= 13
        ? `reference_number.ilike.%${tail}%,reference_number.ilike.${digits.slice(0, 11)}%`
        : `reference_number.ilike.%${tail}%`;
    const { data: refHits } = await supabase
      .from('payments')
      .select('id, order_id')
      .or(orFilter)
      .neq('status', 'Rejected')
      .limit(1);
    if (refHits && refHits.length > 0) {
      throw new CopilotError(
        `This payment reference is already logged on ${shortOrderId(String(refHits[0].order_id))}. Close this card with "Done — AI is right" so it will not double-log.`,
        409
      );
    }
  }

  const cutoffIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const orderIds = Array.from(new Set(shares.map((s) => s.orderId)));
  const { data: recentPays } = await supabase
    .from('payments')
    .select('id, order_id, amount, created_at')
    .in('order_id', orderIds)
    .neq('status', 'Rejected')
    .gte('created_at', cutoffIso);

  for (const s of shares) {
    const match = (recentPays ?? []).find(
      (p) => String(p.order_id) === s.orderId && Math.abs(Number(p.amount || 0) - s.amount) <= 1
    );
    if (match) {
      throw new CopilotError(
        `${shortOrderId(s.orderId)} already has a ₱${s.amount.toLocaleString('en-PH')} payment logged recently. Close this card with "Done — AI is right" instead to avoid double-logging or fake store credit.`,
        409
      );
    }
  }
}
