import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderFormValues } from '@/lib/schemas/order';

/** Computes subtotal, totalDiscount, and insuranceFee from order items. */
export function computeOrderTotals(
  items: OrderFormValues['orderItems'],
  includeInsurance: boolean
) {
  const { subtotal, totalDiscount } = items.reduce(
    (acc, item) => {
      acc.subtotal += (item.sellingPriceAtSale || 0) * (item.quantity || 0);
      acc.totalDiscount += (item.discount || 0) * (item.quantity || 0);
      return acc;
    },
    { subtotal: 0, totalDiscount: 0 }
  );
  const insuranceFee = includeInsurance ? (subtotal - totalDiscount) * 0.01 : 0;
  return { subtotal, totalDiscount, insuranceFee };
}

/**
 * Money on an order's total that doesn't come from its items, which an edit
 * must keep:
 * - creditApplied: store credit used when the order was created. It is only
 *   recorded as a lower total_amount (found 2026-11-09, #11960CA: editing the
 *   order dropped ₱4,398.55 of credit the customer had already spent).
 * - shippingFee: a bus fee added to the total by Bus Shipping.
 * - amountPaid: what is paid right now. Read at save time, never from when the
 *   form opened (found 2026-12-05, #E74F4FB: a ₱1,670 payment logged while Edit
 *   Order was open was wiped when the edit saved the old ₱500).
 */
export interface OrderCarriedAmounts {
  creditApplied: number;
  shippingFee: number;
  amountPaid: number;
  oldTotal: number;
  oldStatus?: string | null;
}

export async function readOrderCarriedAmounts(
  supabase: SupabaseClient,
  orderId: string
): Promise<OrderCarriedAmounts> {
  const { data, error } = await supabase
    .from('orders')
    .select('subtotal, total_discount, insurance_fee, shipping_fee, total_amount, amount_paid, status')
    .eq('id', orderId)
    .single();
  if (error) throw error;
  const shippingFee = Number(data.shipping_fee) || 0;
  const oldTotal = Number(data.total_amount) || 0;
  const itemsTotal =
    (Number(data.subtotal) || 0) - (Number(data.total_discount) || 0) + (Number(data.insurance_fee) || 0);
  const gap = Math.round((itemsTotal + shippingFee - oldTotal) * 100) / 100;
  return { creditApplied: gap > 0.01 ? gap : 0, shippingFee, amountPaid: Number(data.amount_paid) || 0, oldTotal, oldStatus: data.status ?? null };
}

/**
 * Saves which price type each line used. The `process_order_transaction` RPC
 * only knows the amount, and on edit it deletes and re-inserts every line, so
 * these columns are written right after it on both create and edit.
 * Never throws — the order itself is already saved.
 */
export async function saveOrderItemPriceTypes(
  supabase: SupabaseClient,
  orderId: string,
  items: OrderFormValues['orderItems']
): Promise<void> {
  for (const item of items) {
    if (!item.priceType) continue;
    const isCustom = item.priceType === 'custom';
    const { error } = await supabase
      .from('order_items')
      .update({
        price_type: item.priceType,
        price_override_reason: isCustom ? item.priceOverrideReason?.trim() || null : null,
        price_override_by: isCustom ? item.priceOverrideBy || null : null,
      })
      .eq('order_id', orderId)
      .eq('product_id', item.productId);
    if (error) console.error('Failed to save price type for order item:', error);
  }
}

/** Uploads a proof-of-payment file to Supabase Storage and returns the public URL. */
export async function uploadProofOfPayment(
  supabase: SupabaseClient,
  file: File
): Promise<string> {
  const fileExt = file.name.split('.').pop();
  const fileName = `${Math.random().toString(36).substring(2, 15)}_${Date.now()}.${fileExt}`;
  const { data: uploadData, error: uploadError } = await supabase.storage
    .from('proof_of_payment')
    .upload(fileName, file, { upsert: false });
  if (uploadError) throw uploadError;
  const { data: { publicUrl } } = supabase.storage.from('proof_of_payment').getPublicUrl(uploadData.path);
  return publicUrl;
}
