'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSupabase } from '@/lib/supabase/hooks';
import type { Order, OrderItem } from '@/types';
import {
  REFUND_EXPENSE_CATEGORY,
  REFUND_STORE_CREDIT_EXPENSE_CATEGORY,
  REFUND_VOIDED_SALE_EXPENSE_CATEGORY,
} from '@/types/customer-returns.types';
import {
  REFUND_CANCELLED_ORDER_EXPENSE_CATEGORY,
  STORE_CREDIT_LIABILITY_EXPENSE_CATEGORY,
} from '@/types/store-credit.types';

export type OrderExpensesSummary = {
  shippingFee: number;
  processingFee: number;
  storeCreditIssued: number;
  cancelledOrderCreditIssued: number;
  cancelAlreadyHandled: boolean;
  refundedAmount: number;
};

const EMPTY_EXPENSES: OrderExpensesSummary = {
  shippingFee: 0,
  processingFee: 0,
  storeCreditIssued: 0,
  cancelledOrderCreditIssued: 0,
  cancelAlreadyHandled: false,
  refundedAmount: 0,
};

type OrderDetailCustomer = {
  id: string;
  fullName: string;
  email: string;
  address?: string;
  assignedAgentId?: string | null;
};

export type OrderDetailPayment = {
  id: string;
  orderId: string;
  paymentDate: string;
  amount: number;
  paymentMethod: string;
  status?: string | null;
  feeType?: string | null;
  feeAmount?: number | null;
  notes?: string;
  proofUrl?: string;
};

/**
 * useOrderDetail
 * Consolidates the 4 separate useEffect fetches in orders/[id]/page.tsx
 * into a single, reusable hook.
 */
export function useOrderDetail(orderId: string) {
  const supabase = useSupabase();

  const [order, setOrder] = useState<Order | null>(null);
  const [customer, setCustomer] = useState<OrderDetailCustomer | null>(null);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [payments, setPayments] = useState<OrderDetailPayment[]>([]);
  const [expenses, setExpenses] = useState<OrderExpensesSummary>(EMPTY_EXPENSES);

  const [isLoadingOrder, setIsLoadingOrder] = useState(true);
  const [isLoadingCustomer, setIsLoadingCustomer] = useState(false);
  const [isLoadingItems, setIsLoadingItems] = useState(true);
  const [isLoadingPayments, setIsLoadingPayments] = useState(true);

  const [refetchTrigger, setRefetchTrigger] = useState(0);
  const refetch = useCallback(() => setRefetchTrigger(n => n + 1), []);

  // Fetch order
  useEffect(() => {
    if (!supabase || !orderId) return;
    const load = async () => {
      setIsLoadingOrder(true);
      try {
        const { data, error } = await supabase.from('orders').select('*').eq('id', orderId).single();
        if (error) throw error;
        if (data) {
          setOrder({
            id: data.id,
            customerId: data.customer_id,
            orderDate: data.order_date,
            orderStatus: data.status,
            totalAmount: data.total_amount,
            balanceDue: data.balance_due,
            amountPaid: data.amount_paid,
            subtotal: data.subtotal,
            totalDiscount: data.total_discount,
            paymentType: data.payment_method,
            installmentMonths: data.installment_months,
            monthlyPayment: data.monthly_payment,
            salesPersonName: data.sales_person_name,
            insurance_fee: data.insurance_fee,
            shipping_fee: data.shipping_fee,
            shipping_payment_type: data.shipping_payment_type,
            boxes_config: data.boxes_config,
            packed_at: data.packed_at ?? null,
            shipping_verified: data.shipping_verified ?? null,
            tracking_number: data.tracking_number,
            spx_sync_data: data.spx_sync_data,
            notes: data.notes,
          } as Order);
        }
      } catch (err) {
        console.error('Order fetch error:', err);
      } finally {
        setIsLoadingOrder(false);
      }
    };
    load();
  }, [supabase, orderId, refetchTrigger]);

  // Fetch customer once order is loaded
  useEffect(() => {
    if (!supabase || !order?.customerId) return;
    const load = async () => {
      setIsLoadingCustomer(true);
      try {
        const { data, error } = await supabase
          .from('customers')
          .select('id, full_name, email, assigned_agent_id, address_line, region, province, city, barangay, street_address')
          .eq('id', order.customerId)
          .single();
        if (error) throw error;
        if (data) {
          let address = '';
          if (data.region || data.province) {
            const parts: string[] = [];
            if (data.street_address) parts.push(data.street_address);
            if (data.barangay) parts.push(data.barangay);
            if (data.city) parts.push(data.city);
            if (data.province) parts.push(data.province);
            address = parts.join(', ');
          } else if (data.address_line) {
            address = data.address_line;
          }
          setCustomer({ id: data.id, fullName: data.full_name, email: data.email, address, assignedAgentId: data.assigned_agent_id ?? null });
        }
      } catch (err) {
        console.error('Customer fetch error:', err);
      } finally {
        setIsLoadingCustomer(false);
      }
    };
    load();
  }, [supabase, order?.customerId]);

  // Fetch order items
  useEffect(() => {
    if (!supabase || !orderId) return;
    const load = async () => {
      setIsLoadingItems(true);
      try {
        const { data, error } = await supabase.from('order_items').select('*').eq('order_id', orderId);
        if (error) throw error;
        setOrderItems(
          ((data as Record<string, unknown>[]) || []).map((item) => ({
            id: String(item.id),
            orderId: String(item.order_id),
            productId: (item.product_id as string | null) ?? null,
            productName: String(item.product_name || ''),
            quantity: Number(item.quantity || 0),
            costPriceAtSale: Number(item.cost_price_at_sale || 0),
            sellingPriceAtSale: Number(item.selling_price_at_sale || 0),
            discount: Number(item.discount || 0),
            priceType: (item.price_type as string | null) ?? null,
            priceOverrideReason: (item.price_override_reason as string | null) ?? null,
            priceOverrideBy: (item.price_override_by as string | null) ?? null,
          })) as unknown as OrderItem[]
        );
      } catch (err) {
        console.error('Order items fetch error:', err);
      } finally {
        setIsLoadingItems(false);
      }
    };
    load();
  }, [supabase, orderId, refetchTrigger]);

  // Fetch payments
  useEffect(() => {
    if (!supabase || !orderId) return;
    const load = async () => {
      setIsLoadingPayments(true);
      try {
        const { data, error } = await supabase
          .from('payments')
          .select('*')
          .eq('order_id', orderId)
          .order('payment_date', { ascending: false });
        if (error) throw error;
        setPayments(
          ((data as Record<string, unknown>[]) || []).map((p) => ({
            id: String(p.id),
            orderId: String(p.order_id),
            paymentDate: String(p.payment_date || ''),
            amount: Number(p.amount) || 0,
            paymentMethod: String(p.payment_method || ''),
            status: (p.status as string | null) ?? null,
            feeType: (p.fee_type as string | null) ?? null,
            feeAmount: p.fee_amount != null ? Number(p.fee_amount) : null,
            notes: p.notes as string | undefined,
            proofUrl: p.proof_url as string | undefined,
          }))
        );
      } catch (err) {
        console.error('Payments fetch error:', err);
      } finally {
        setIsLoadingPayments(false);
      }
    };
    load();
  }, [supabase, orderId, refetchTrigger]);

  const isLoading = isLoadingOrder || isLoadingCustomer || isLoadingItems || isLoadingPayments;

  // Fetch order-linked expenses (shipping, courier processing fees, store credit, refunds)
  useEffect(() => {
    if (!supabase || !orderId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const [{ data, error }, { data: ledger }, { data: cancelLogs }] = await Promise.all([
          supabase
            .from('expenses')
            .select('amount, category')
            .ilike('description', `%#${orderId.substring(0, 7).toUpperCase()}%`),
          // Edits / early settlements / cancelled-order credits write the ledger, not an expense.
          supabase
            .from('store_credit_entries')
            .select('amount, reason')
            .eq('order_id', orderId)
            .in('reason', ['edit_refund', 'early_settlement', 'cancelled_order', 'returned_on_cancel'])
            .gt('amount', 0),
          supabase
            .from('order_logs')
            .select('snapshot_data')
            .eq('order_id', orderId)
            .eq('status', 'Cancelled'),
        ]);
        if (error) throw error;
        if (cancelled) return;
        const next: OrderExpensesSummary = { ...EMPTY_EXPENSES };
        for (const row of (data || []) as { amount: number | null; category: string | null }[]) {
          const amt = Number(row.amount) || 0;
          switch (row.category) {
            case 'Shipping Fee':
              next.shippingFee += amt;
              break;
            case 'Processing Fee':
              next.processingFee += amt;
              break;
            case STORE_CREDIT_LIABILITY_EXPENSE_CATEGORY: // edits/settlements before 2026-12-09
            case REFUND_STORE_CREDIT_EXPENSE_CATEGORY:
              next.storeCreditIssued += amt;
              break;
            case REFUND_EXPENSE_CATEGORY:
            case REFUND_VOIDED_SALE_EXPENSE_CATEGORY:
            case REFUND_CANCELLED_ORDER_EXPENSE_CATEGORY:
              next.refundedAmount += amt;
              break;
            default:
              break;
          }
        }
        for (const row of (ledger || []) as { amount: number | null; reason: string | null }[]) {
          const amt = Number(row.amount) || 0;
          next.storeCreditIssued += amt;
          if (row.reason === 'cancelled_order' || row.reason === 'returned_on_cancel') {
            next.cancelledOrderCreditIssued += amt;
          }
        }
        next.cancelAlreadyHandled = ((cancelLogs || []) as { snapshot_data: { paidDisposition?: string } | null }[])
          .some((l) => l.snapshot_data?.paidDisposition === 'already_handled');
        setExpenses(next);
      } catch (err) {
        console.error('Order expenses fetch error:', err);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [supabase, orderId, refetchTrigger]);

  return { order, customer, orderItems, payments, expenses, isLoading, refetch };
}
