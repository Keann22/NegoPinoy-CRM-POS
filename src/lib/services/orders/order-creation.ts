import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderFormValues } from '@/lib/schemas/order';
import { computeOrderTotals, saveOrderItemPriceTypes, uploadProofOfPayment } from './order-utils';
import { applyStoreCredit } from '@/lib/services/payments/store-credit-service';
import { findDuplicateTrackingConflicts, formatTrackingConflictMessage } from '@/lib/services/shipping/tracking-validation';

export interface CreateOrderContext {
  userId: string;
  salesPersonId: string;
  salesPersonName: string;
  callerIsManagement?: boolean;
  callerIsSales?: boolean;
  selectedCustomerStoreCredit?: number;
  selectedCustomerId?: string;
  onStoreCreditError?: (message: string) => void;
}

/**
 * Creates a new order, inserts payments, adjusts inventory, and returns the new order ID.
 * Throws on any error — the caller is responsible for handling toast/navigation.
 */
export async function createOrder(
  supabase: SupabaseClient,
  values: OrderFormValues,
  context: CreateOrderContext
): Promise<string> {
  // Enforce customer-account ownership: sales staff cannot create orders for another agent's customer.
  const { data: custOwner } = await supabase
    .from('customers')
    .select('assigned_agent_id, assigned_agent_name')
    .eq('id', values.customerId)
    .maybeSingle();

  const existingAgentId = custOwner?.assigned_agent_id ? String(custOwner.assigned_agent_id) : null;
  const existingAgentName = custOwner?.assigned_agent_name ? String(custOwner.assigned_agent_name) : null;

  if (existingAgentId && existingAgentId !== context.salesPersonId && !context.callerIsManagement) {
    throw new Error(
      `This customer is assigned to ${existingAgentName || 'another sales agent'}. Only ${existingAgentName || 'their assigned agent'} or an Admin can process orders for them.`
    );
  }

  const effectiveSalesPersonId = existingAgentId || context.salesPersonId;
  const effectiveSalesPersonName = existingAgentName || context.salesPersonName;

  const { subtotal, totalDiscount, insuranceFee } = computeOrderTotals(
    values.orderItems,
    values.includeInsurance ?? true
  );

  let actualAmountPaid = values.amountPaid ?? 0;
  if (values.isDownpaymentCOD && (values.paymentType === 'Installment' || values.paymentType === 'Lay-away')) {
    actualAmountPaid = 0;
  }

  // Order total is the full price of goods + insurance (not lowered by store credit)
  const totalAmount = subtotal - totalDiscount + insuranceFee;
  const balanceDue = totalAmount - actualAmountPaid;

  if (values.trackingNumber?.trim()) {
    const conflicts = await findDuplicateTrackingConflicts(supabase, values.trackingNumber);
    if (conflicts.length > 0) {
      throw new Error(formatTrackingConflictMessage(conflicts));
    }
  }

  // Upload proof of payment if present
  let proofUrl: string | null = null;
  if (actualAmountPaid > 0 && values.proofOfPayment && values.proofOfPayment.length > 0) {
    proofUrl = await uploadProofOfPayment(supabase, values.proofOfPayment[0]);
  }

  // Construct payload for RPC: overpayment on create is 0 (handled via Store Credit payment)
  const payload = {
    isEdit: false,
    customerId: values.customerId,
    orderStatus: values.orderStatus,
    totalAmount,
    paymentType: values.paymentType,
    shippingDetails: values.shippingDetails,
    installmentMonths: values.paymentType === 'Installment' ? values.installmentMonths : null,
    monthlyPayment: values.paymentType === 'Installment' ? values.monthlyPayment : null,
    orderDate: values.orderDate.toISOString(),
    subtotal,
    totalDiscount,
    insuranceFee,
    balanceDue,
    salesPersonId: effectiveSalesPersonId,
    salesPersonName: effectiveSalesPersonName,
    platformFees: values.platformFees,
    trackingNumber: values.trackingNumber,
    amountPaid: actualAmountPaid,
    proofUrl,
    orderItems: values.orderItems,
    overpayment: 0,
  };

  const { data: orderId, error } = await supabase.rpc('process_order_transaction', { payload });
  if (error) throw error;

  await saveOrderItemPriceTypes(supabase, orderId, values.orderItems);

  // If the customer was unassigned and a Sales agent created this order, claim the customer for life.
  if (!existingAgentId && context.callerIsSales && !context.callerIsManagement && effectiveSalesPersonId) {
    await supabase
      .from('customers')
      .update({
        assigned_agent_id: effectiveSalesPersonId,
        assigned_agent_name: effectiveSalesPersonName,
        assigned_source: 'first_order',
        assigned_at: new Date().toISOString(),
        assigned_by_name: effectiveSalesPersonName,
      })
      .eq('id', values.customerId)
      .is('assigned_agent_id', null);
  }

  // If customer asked to apply store credit, read fresh store_credit and apply as a Store Credit payment
  if (values.applyOverpayment) {
    let storeCreditAvailable = Number(context.selectedCustomerStoreCredit || 0);
    if (values.customerId) {
      const { data: freshCust } = await supabase
        .from('customers')
        .select('store_credit')
        .eq('id', values.customerId)
        .maybeSingle();
      if (freshCust && freshCust.store_credit != null) {
        storeCreditAvailable = Number(freshCust.store_credit) || 0;
      }
    }
    const creditToApply = Math.round(Math.min(storeCreditAvailable, balanceDue) * 100) / 100;
    if (creditToApply > 0.009) {
      try {
        if (typeof window !== 'undefined') {
          const res = await fetch('/api/payments/store-credit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderId,
              amount: creditToApply,
              note: 'Store credit applied at order creation',
            }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            const msg = typeof err?.error === 'string' ? err.error : `Store credit failed (HTTP ${res.status})`;
            console.error('Failed to apply store credit at order creation:', err);
            context.onStoreCreditError?.(msg);
          }
        } else {
          await applyStoreCredit(supabase, {
            orderId,
            amount: creditToApply,
            actorName: context.salesPersonName,
            note: 'Store credit applied at order creation',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to apply store credit';
        console.error('Failed to apply store credit at order creation:', err);
        context.onStoreCreditError?.(msg);
      }
    }
  }

  // Trigger OCR in background (fire-and-forget). The RPC inserts the payment row
  // server-side and only returns the order id, so look up the payment id it created.
  if (proofUrl) {
    (async () => {
      const { data: payment } = await supabase
        .from('payments')
        .select('id')
        .eq('order_id', orderId)
        .eq('proof_url', proofUrl)
        .limit(1)
        .maybeSingle();
      if (!payment) return;
      await fetch('/api/payments/extract-ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proofUrl, paymentId: payment.id }),
      });
    })().catch((err: unknown) => console.error('OCR trigger failed:', err));
  }

  return orderId;
}
