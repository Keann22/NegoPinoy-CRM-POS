'use client';

import { useEffect, useState } from 'react';
import { useSupabase } from '@/lib/supabase/hooks';
import {
  extractBoxTrackingNumber,
  hasBoxesConfigItems,
  MERGEABLE_ORDER_STATUSES,
} from '@/lib/services/orders/order-merge-rules';
import type { OrderStatus, PaymentType } from '@/types/order.types';
import type { MergeCandidateOrder } from '@/types/order-merge.types';

interface CustomerOrderRow {
  id: string;
  customer_id: string;
  order_date: string;
  status: string;
  payment_method: string;
  total_amount: number | string | null;
  amount_paid: number | string | null;
  balance_due: number | string | null;
  shipping_fee: number | string | null;
  tracking_number: string | null;
  installment_months: number | null;
  boxes_config: unknown;
  packed_at: string | null;
  shipping_verified: boolean | null;
  shipping_payment_type: string | null;
}

/**
 * Fetches all pre-shipping, untracked orders belonging to `customerId`
 * for the Merge Orders button on Order Detail.
 */
export function useCustomerMergeableOrders(
  customerId: string | undefined,
  customerName: string | undefined,
  enabled: boolean
) {
  const supabase = useSupabase();
  const [candidates, setCandidates] = useState<MergeCandidateOrder[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!enabled || !supabase || !customerId) {
      setCandidates([]);
      return;
    }
    let cancelled = false;

    const load = async () => {
      const { data, error } = await supabase
        .from('orders')
        .select(
          'id, customer_id, order_date, status, payment_method, total_amount, amount_paid, balance_due, shipping_fee, tracking_number, installment_months, boxes_config, packed_at, shipping_verified, shipping_payment_type'
        )
        .eq('customer_id', customerId)
        .in('status', [...MERGEABLE_ORDER_STATUSES])
        .order('order_date', { ascending: true });

      if (cancelled || error) return;

      const rows = ((data || []) as CustomerOrderRow[]).filter(
        (r) => (!r.tracking_number || r.tracking_number.trim() === '') && !extractBoxTrackingNumber(r.boxes_config)
      );
      setCandidates(
        rows.map((r) => ({
          id: r.id,
          customerId: r.customer_id,
          customerName: customerName || 'Customer',
          orderDate: r.order_date,
          orderStatus: r.status as OrderStatus,
          paymentType: r.payment_method as PaymentType,
          totalAmount: Number(r.total_amount || 0),
          amountPaid: Number(r.amount_paid || 0),
          balanceDue: Number(r.balance_due || 0),
          shippingFee: Number(r.shipping_fee || 0),
          trackingNumber: r.tracking_number,
          installmentMonths: r.installment_months,
          hasBoxesConfig: hasBoxesConfigItems(r.boxes_config),
          hasPackedMetadata: Boolean(r.packed_at || r.shipping_verified),
          shippingPaymentType: r.shipping_payment_type,
        }))
      );
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [enabled, supabase, customerId, customerName, refreshTick]);

  return {
    candidates,
    reloadCandidates: () => setRefreshTick((n) => n + 1),
  };
}
