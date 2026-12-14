import type { SupabaseClient } from '@supabase/supabase-js';
import { addOrderNote } from '@/lib/services/order-trail-service';
import { round2 } from '@/lib/services/payments/order-payment-rules';
import { completeOwnerOrderTasks } from '@/lib/services/staff-tasks/owner-action-task-service';
import {
  REFUND_EXPENSE_CATEGORY,
  REFUND_VOIDED_SALE_EXPENSE_CATEGORY,
} from '@/types/customer-returns.types';
import {
  REFUND_CANCELLED_ORDER_EXPENSE_CATEGORY,
  type RecordOrderRefundInput,
  type RecordOrderRefundResult,
  type RefundStoreCreditInput,
  type RefundStoreCreditResult,
} from '@/types/store-credit.types';

export class RefundError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'RefundError';
    this.status = status;
  }
}

const RPC_ERROR_STATUS: Array<[string, number]> = [
  ['FORBIDDEN:', 403],
  ['ORDER_NOT_FOUND:', 404],
  ['CUSTOMER_NOT_FOUND:', 404],
  ['CONFLICT_CREDIT:', 409],
  ['DUPLICATE_REFUND_REF:', 409],
  ['INVALID_STATUS:', 400],
  ['INVALID_INPUT:', 400],
  ['ALREADY_HANDLED:', 400],
  ['ALREADY_CREDITED:', 400],
  ['NO_REFUNDABLE_BALANCE:', 400],
  ['EXCEEDS_REFUNDABLE:', 400],
];

function mapRpcError(err: { message?: string } | null | undefined, fallback: string): RefundError {
  const raw = err?.message || fallback;
  for (const [prefix, status] of RPC_ERROR_STATUS) {
    if (raw.startsWith(prefix)) {
      return new RefundError(raw.slice(prefix.length).trim(), status);
    }
  }
  return new RefundError(raw, 500);
}

/** Sums prior refund expenses for an order using the `#ORDERNO` tag. */
export async function getCancelledOrderAlreadyRefunded(
  supabase: SupabaseClient,
  orderId: string,
): Promise<number> {
  const orderNumber = String(orderId || '').slice(0, 7).toUpperCase();
  if (!orderNumber) return 0;
  const { data, error } = await supabase
    .from('expenses')
    .select('amount')
    .ilike('description', `%#${orderNumber}%`)
    .in('category', [
      REFUND_CANCELLED_ORDER_EXPENSE_CATEGORY,
      REFUND_EXPENSE_CATEGORY,
      REFUND_VOIDED_SALE_EXPENSE_CATEGORY,
    ]);
  if (error) {
    throw new RefundError(`Failed to check existing refunds: ${error.message}`, 500);
  }
  return round2((data || []).reduce((sum, row) => sum + Number(row.amount || 0), 0));
}

/** Atomically records a cash/e-wallet refund paid out for a Cancelled order. */
export async function recordCancelledOrderRefund(
  supabase: SupabaseClient,
  input: RecordOrderRefundInput,
): Promise<RecordOrderRefundResult> {
  const { data, error } = await supabase.rpc('record_cancelled_order_refund', {
    p_order_id: input.orderId,
    p_amount: round2(Number(input.amount || 0)),
    p_method: input.method,
    p_reference_number: input.referenceNumber,
    p_note: input.note?.trim() || null,
    p_actor_name: input.actorName,
    p_actor_id: input.actorId || null,
    p_actor_email: input.actorEmail || null,
  });

  if (error) {
    throw mapRpcError(error, 'Failed to record cancelled order refund.');
  }

  const res = data as RecordOrderRefundResult;
  const noteText = `Refunded ₱${Number(res.amount).toLocaleString('en-PH', { minimumFractionDigits: 2 })} via ${input.method} (Ref: ${input.referenceNumber.trim()})${input.note?.trim() ? ` — ${input.note.trim()}` : ''}`;
  try {
    await addOrderNote(supabase, input.orderId, noteText, input.actorName);
  } catch (noteErr) {
    console.error('Failed to append refund order note:', noteErr);
  }

  if (Number(res.remainingRefundable ?? 0) <= 0.009) {
    await completeOwnerOrderTasks(supabase, input.orderId, ['owner_refund'], input.actorName, noteText);
  }

  return res;
}

/** Atomically refunds part or all of a customer's store credit balance as cash/e-wallet payout. */
export async function refundCustomerStoreCredit(
  supabase: SupabaseClient,
  input: RefundStoreCreditInput,
): Promise<RefundStoreCreditResult> {
  const { data, error } = await supabase.rpc('refund_customer_store_credit', {
    p_customer_id: input.customerId,
    p_amount: round2(Number(input.amount || 0)),
    p_method: input.method,
    p_reference_number: input.referenceNumber,
    p_note: input.note?.trim() || null,
    p_actor_name: input.actorName,
    p_actor_id: input.actorId || null,
    p_actor_email: input.actorEmail || null,
  });

  if (error) {
    throw mapRpcError(error, 'Failed to refund store credit.');
  }

  return data as RefundStoreCreditResult;
}
