import type { SupabaseClient } from '@supabase/supabase-js';
import type { Order, OrderStatus } from '@/types';

export type OrderDialogRef = { kind: 'id' | 'prefix'; value: string };

/**
 * Loads an Order + Customer name for OverdueOrderDialog (used by NotificationBell
 * and the All Notifications page).
 */
export async function fetchOrderForNotificationDialog(
  supabase: SupabaseClient,
  ref: OrderDialogRef,
): Promise<{ order: Order; customerName: string } | null> {
  let query = supabase.from('orders').select('*');
  if (ref.kind === 'id') {
    query = query.eq('id', ref.value);
  } else {
    query = query
      .gte('id', `${ref.value}0-0000-0000-0000-000000000000`)
      .lte('id', `${ref.value}f-ffff-ffff-ffff-ffffffffffff`);
  }

  const { data: orderRow, error } = await query.limit(1).maybeSingle();
  if (error || !orderRow) return null;

  let customerName = 'Unknown Customer';
  if (orderRow.customer_id) {
    const { data: customer } = await supabase
      .from('customers')
      .select('full_name')
      .eq('id', orderRow.customer_id)
      .maybeSingle();
    if (customer?.full_name) customerName = customer.full_name;
  }

  return {
    customerName,
    order: {
      ...orderRow,
      customerId: orderRow.customer_id,
      orderDate: orderRow.order_date,
      totalAmount: orderRow.total_amount,
      amountPaid: orderRow.amount_paid,
      balanceDue: orderRow.balance_due,
      orderStatus: orderRow.status as OrderStatus,
      paymentType: orderRow.payment_method,
      installmentMonths: orderRow.installment_months,
      monthlyPayment: orderRow.monthly_payment,
      salesPersonName: orderRow.sales_person_name,
      totalDiscount: orderRow.total_discount,
    },
  };
}
