import type { SupabaseClient } from '@supabase/supabase-js';
import * as z from 'zod';
import { uploadProof, type GcashTransferState } from '@/hooks/useGcashTransfer';
import { formatFeeNoteTag, resolveEffectiveFee } from '@/lib/payments/payment-fee-rules';
import { paymentEffect } from '@/lib/services/payments/order-payment-rules';
import { adjustCustomerStoreCredit } from '@/lib/services/payments/store-credit-service';
import type { Order } from '@/app/dashboard/orders/page';
import type { ExcessDisposition, ReceiptPreviewOcrResult } from '@/types/payment-fee.types';

export const paymentSchema = z.object({
  paymentDate: z.date({ required_error: 'A payment date is required.' }),
  amount: z.coerce.number().positive('Amount must be positive'),
  paymentMethod: z.enum(
    ['Cash', 'GCash', 'Maya', 'Bank Transfer', 'Credit Card', 'Other', 'Shopee Platform Payouts', 'COD Payed', 'Store Credit'],
    { required_error: 'Please select a payment method.' }
  ),
  referenceNumber: z.string().optional(),
  notes: z.string().optional(),
  proofOfPayment: z.any().optional(),
  existingProofUrl: z.string().nullable().optional(),
  isTip: z.boolean().default(false),
  excessDisposition: z.enum(['store_credit', 'shipping_fee', 'late_penalty', 'tip']).default('store_credit'),
  partialFeeEnabled: z.boolean().default(false),
  partialFeeType: z.enum(['late_penalty', 'shipping_fee']).default('late_penalty'),
  partialFeeAmount: z.coerce.number().min(0).default(0),
  cashAlreadyInBox: z.boolean().optional(),
}).superRefine((data, ctx) => {
  if (data.paymentMethod !== 'Store Credit' && data.paymentMethod !== 'Cash') {
    const hasFile = Array.isArray(data.proofOfPayment) && data.proofOfPayment.length > 0;
    if (!hasFile && !data.existingProofUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Proof of payment is required.',
        path: ['proofOfPayment'],
      });
    }
  }
});

export interface PaymentFormValues {
  paymentDate: Date;
  amount: number;
  paymentMethod: "Cash" | "GCash" | "Maya" | "Bank Transfer" | "Credit Card" | "Other" | "Shopee Platform Payouts" | "COD Payed" | "Store Credit";
  referenceNumber?: string;
  notes?: string;
  proofOfPayment?: any;
  existingProofUrl?: string | null;
  isTip: boolean;
  excessDisposition: ExcessDisposition;
  partialFeeEnabled: boolean;
  partialFeeType: 'late_penalty' | 'shipping_fee';
  partialFeeAmount: number;
  cashAlreadyInBox?: boolean;
}

export async function submitStoreCreditPayment(
  orderId: string,
  amount: number,
  notes?: string
): Promise<{ creditLeft: number }> {
  const res = await fetch("/api/payments/store-credit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      orderId,
      amount,
      note: notes,
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Failed to apply store credit");
  }

  return { creditLeft: Number(data.creditLeft) };
}

export async function submitTransferPayment(
  supabase: SupabaseClient,
  transfer: GcashTransferState,
  values: PaymentFormValues,
  preScannedOcr?: ReceiptPreviewOcrResult | null,
): Promise<{ transferCount: number; message: string; transferId: string; paymentIds: string[] }> {
  const hasNewFile = Array.isArray(values.proofOfPayment) && values.proofOfPayment.length > 0;
  const proofUrl = hasNewFile
    ? await uploadProof(supabase, values.proofOfPayment[0])
    : (values.existingProofUrl || '');
  if (!proofUrl) throw new Error('Proof of payment is required.');
  const ref = values.referenceNumber?.trim() || null;
  const result = await transfer.save({
    transferAmount: values.amount,
    paymentDate: values.paymentDate.toISOString(),
    paymentMethod: values.paymentMethod,
    referenceNumber: ref,
    notes: values.notes,
    proofUrl,
    isTip: values.excessDisposition === 'tip' || values.isTip,
    excessDisposition: values.excessDisposition,
    preScannedOcr: preScannedOcr ?? undefined,
  });

  fetch('/api/payments/extract-ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proofUrl, paymentId: result.mainPaymentId }),
  }).catch(() => {});

  for (const orderId of result.fullyPaidOrderIds) {
    fetch('/api/priority/paid-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId }),
    }).catch(() => {});
  }

  const extraNote = result.storeCredit > 0 ? ` ₱${result.storeCredit.toFixed(2)} went to store credit.`
    : result.tip > 0 ? ` ₱${result.tip.toFixed(2)} kept as a tip.` : '';

  return {
    transferCount: transfer.shares.length,
    message: `₱${values.amount.toFixed(2)} GCash.${extraNote}`,
    transferId: result.transferId,
    paymentIds: result.paymentIds ?? [result.mainPaymentId],
  };
}

export async function submitStandardPayment(
  supabase: SupabaseClient,
  order: Order,
  values: PaymentFormValues,
  preScannedOcr?: ReceiptPreviewOcrResult | null,
): Promise<{ overpayment: number; paymentId: string | null }> {
  let proofUrl: string | null = null;
  if (values.proofOfPayment && values.proofOfPayment.length > 0) {
    proofUrl = await uploadProof(supabase, values.proofOfPayment[0]);
  } else if (values.existingProofUrl) {
    proofUrl = values.existingProofUrl;
  }

  const { data: currentOrderData, error: fetchError } = await supabase
    .from('orders')
    .select('*')
    .eq('id', order.id)
    .single();
      
  if (fetchError || !currentOrderData) {
    throw new Error("Order does not exist!");
  }

  const balanceDue = Math.max(0, Number(currentOrderData.total_amount || 0) - Number(currentOrderData.amount_paid || 0));
  const effectiveDisposition: ExcessDisposition =
    values.isTip && values.excessDisposition === 'store_credit' ? 'tip' : values.excessDisposition;
  const feeInfo = resolveEffectiveFee({
    amount: values.amount,
    balanceDue,
    isSplit: false,
    excessDisposition: effectiveDisposition,
    partialFeeEnabled: values.partialFeeEnabled,
    partialFeeType: values.partialFeeType,
    partialFeeAmount: values.partialFeeAmount,
  });

  const effect = paymentEffect(currentOrderData, values.amount, values.paymentMethod, {
    feeType: feeInfo.feeType,
    feeAmount: feeInfo.feeAmount,
  });
  const { newAmountPaid, newBalanceDue, newShippingFee, newTotalAmount, newStatus } = effect;
  const overpaymentAmount = feeInfo.feeType ? 0 : effect.overpayment;

  let notes = values.notes || '';
  const feeTag = formatFeeNoteTag(feeInfo.feeType, feeInfo.feeAmount);
  if (feeTag) {
    notes = `${notes.trim()} ${feeTag}`.trim();
  }

  const isCash = values.paymentMethod === 'Cash';
  const ref = values.referenceNumber?.trim() || null;
  const ocrPatch =
    preScannedOcr && preScannedOcr.source === 'ocr'
      ? {
          ...(preScannedOcr.ocrAmount != null ? { ocr_amount: preScannedOcr.ocrAmount } : {}),
          ...(preScannedOcr.ocrPaymentDate ? { ocr_payment_date: preScannedOcr.ocrPaymentDate } : {}),
          ...(preScannedOcr.ocrPaymentTime ? { ocr_payment_time: preScannedOcr.ocrPaymentTime } : {}),
          ...(preScannedOcr.receiverCheckStatus ? { receiver_check_status: preScannedOcr.receiverCheckStatus } : {}),
          ...(preScannedOcr.receiverMatchedAccount ? { receiver_matched_account: preScannedOcr.receiverMatchedAccount } : {}),
          ...(preScannedOcr.receiverDetectedValue ? { receiver_detected_value: preScannedOcr.receiverDetectedValue } : {}),
        }
      : {};

  const { data: paymentData, error: paymentError } = await supabase
    .from('payments')
    .insert({
      order_id: order.id,
      payment_date: values.paymentDate.toISOString(),
      amount: values.amount,
      payment_method: values.paymentMethod,
      notes: notes || null,
      proof_url: proofUrl,
      ...(feeInfo.feeType ? { fee_type: feeInfo.feeType, fee_amount: feeInfo.feeAmount } : {}),
      ...(ref ? { reference_number: ref } : {}),
      ...(isCash ? { cashier_status: 'pending_cashier' } : {}),
      ...ocrPatch,
    })
    .select()
    .single();

  if (paymentError) throw paymentError;

  if (isCash && paymentData?.id) {
    fetch('/api/cash-box', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: values.cashAlreadyInBox ? 'confirm_walkin_cash' : 'notify_cashier_intake',
        paymentId: paymentData.id,
      }),
    }).catch((err) => console.error('Cash box intake trigger failed:', err));
  }

  if (proofUrl && paymentData?.id) {
    fetch('/api/payments/extract-ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proofUrl, paymentId: paymentData.id })
    }).catch(err => console.error("OCR trigger failed:", err));
  }

  const orderUpdate: Record<string, unknown> = {
    amount_paid: newAmountPaid,
    balance_due: newBalanceDue,
    status: newStatus,
  };
  if (feeInfo.feeType === 'shipping_fee' && feeInfo.feeAmount > 0) {
    orderUpdate.shipping_fee = newShippingFee;
    orderUpdate.total_amount = newTotalAmount;
  }

  const { error: updateError } = await supabase
    .from('orders')
    .update(orderUpdate)
    .eq('id', order.id);

  if (updateError) throw updateError;
  
  if (overpaymentAmount > 0 && currentOrderData.customer_id) {
    await adjustCustomerStoreCredit(supabase, {
      customerId: currentOrderData.customer_id,
      delta: overpaymentAmount,
      reason: 'overpayment',
      orderId: order.id,
      paymentId: paymentData?.id ?? null,
    });
  }
  
  if (newBalanceDue <= 0) {
    fetch('/api/priority/paid-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: order.id }),
    }).catch(() => {});
  }

  return { overpayment: overpaymentAmount, paymentId: paymentData?.id ? String(paymentData.id) : null };
}
