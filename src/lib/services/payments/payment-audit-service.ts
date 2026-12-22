import type { SupabaseClient } from '@supabase/supabase-js';
import { extractCourierWaybills } from '@/lib/services/shipping/tracking-validation';
import type { OrderBoxConfig } from '@/types/order.types';
import type {
  AuditChannel,
  AuditDuplicateTrackingGroup,
  AuditStoreCreditOrder,
  AuditUnremittedOrder,
  AuditZeroPaymentOrder,
  PaymentAuditResponse,
} from '@/types/payment-audit.types';

const AUDIT_START_DATE = '2026-07-01T00:00:00+08:00';
const OVERDUE_DAYS = 10;
// Completed with no ship date (walk-in, Lalamove/Grab pick-up, rider COD): the money should come in
// within days, not after a courier remittance (review 2026-12-23: 40 such orders owed ~₱119k unlisted).
const NO_SHIP_DATE_OVERDUE_DAYS = 3;
const DAY_MS = 86400000;

interface RawAuditOrder {
  id: string;
  customer_id: string | null;
  order_date: string | null;
  created_at: string;
  shipped_at: string | null;
  completed_at: string | null;
  status: string;
  payment_method: string | null;
  shipping_payment_type: string | null;
  total_amount: number | string | null;
  amount_paid: number | string | null;
  balance_due: number | string | null;
  subtotal: number | string | null;
  total_discount: number | string | null;
  insurance_fee: number | string | null;
  shipping_fee: number | string | null;
  tracking_number: string | null;
  notes: string | null;
  sales_person_name: string | null;
  boxes_config: OrderBoxConfig[] | null;
  customers:
    | { full_name?: string | null; store_credit?: number | string | null }
    | Array<{ full_name?: string | null; store_credit?: number | string | null }>
    | null;
  payments: Array<{ amount: number | string | null; status: string | null }> | null;
}

async function allAuditOrders(supabase: SupabaseClient): Promise<RawAuditOrder[]> {
  const out: RawAuditOrder[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('orders')
      .select(
        'id, customer_id, order_date, created_at, shipped_at, completed_at, status, payment_method, shipping_payment_type, total_amount, amount_paid, balance_due, subtotal, total_discount, insurance_fee, shipping_fee, tracking_number, notes, sales_person_name, boxes_config, customers(full_name, store_credit), payments(amount, status)',
      )
      .gte('created_at', AUDIT_START_DATE)
      .neq('status', 'Cancelled')
      .order('created_at', { ascending: false })
      .range(from, from + 999);
    if (error) throw error;
    const rows = (data || []) as RawAuditOrder[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

function custOf(o: RawAuditOrder): { name: string; storeCredit: number } {
  const c = Array.isArray(o.customers) ? o.customers[0] : o.customers;
  return {
    name: c?.full_name || 'Unknown Customer',
    storeCredit: Number(c?.store_credit || 0),
  };
}

function classifyChannel(o: RawAuditOrder): AuditChannel {
  if (o.payment_method === 'Installment' || o.payment_method === 'Lay-away') {
    return 'installment_layaway';
  }
  const t = (o.tracking_number || '').toUpperCase();
  if (t.includes('SPEPH')) return 'spx';
  const waybills = extractCourierWaybills(o.tracking_number);
  if (waybills.length > 0) return 'other_courier';
  return 'walkin_bus_lalamove';
}

function isSfOnlyUnpaidOrder(o: RawAuditOrder): boolean {
  if (!['For Pick-up', 'Shipped', 'Completed'].includes(o.status)) return false;
  if (!['COD', 'Full Payment'].includes(o.payment_method || '')) return false;
  if (Number(o.balance_due || 0) <= 0.99) return false;
  if ((o.shipping_payment_type || '').trim().toLowerCase() === 'paid items, sf only') return true;
  const boxes = Array.isArray(o.boxes_config) ? o.boxes_config : [];
  const cods = boxes
    .map((b) => (b.cod_amount !== undefined && b.cod_amount !== null ? Number(b.cod_amount) : null))
    .filter((v): v is number => v !== null);
  return cods.length > 0 && cods.reduce((s, v) => s + v, 0) <= 0.01;
}

export async function getPaymentAuditData(supabase: SupabaseClient): Promise<PaymentAuditResponse> {
  const rows = await allAuditOrders(supabase);
  const now = Date.now();

  const unremittedCod: AuditUnremittedOrder[] = [];
  const zeroPaymentAnomalies: AuditZeroPaymentOrder[] = [];
  const unappliedStoreCredit: AuditStoreCreditOrder[] = [];
  const trackingGroups = new Map<string, AuditDuplicateTrackingGroup['orders']>();

  for (const o of rows) {
    const cust = custOf(o);
    const total = Number(o.total_amount || 0);
    const paid = Number(o.amount_paid || 0);
    const balance = Number(o.balance_due || 0);
    const discount = Number(o.total_discount || 0);
    const expectedBeforeCredit =
      Number(o.subtotal || 0) - discount + Number(o.insurance_fee || 0) + Number(o.shipping_fee || 0);
    const legacyCreditApplied = Number(o.subtotal || 0) > 0 ? Math.max(0, expectedBeforeCredit - total) : 0;
    const shortId = o.id.substring(0, 7).toUpperCase();
    const orderDate = o.order_date || o.created_at;

    // 1. Unremitted Shipped (>10d)
    // A Completed order with no ship date left the warehouse when it was completed (walk-in,
    // customer pick-up, Lalamove rider COD). Installment / lay-away balances there are expected.
    const leftAt =
      o.shipped_at ||
      (o.status === 'Completed' &&
      o.completed_at &&
      !['Installment', 'Lay-away'].includes(o.payment_method || '')
        ? o.completed_at
        : null);
    const overdueAfterDays = o.shipped_at ? OVERDUE_DAYS : NO_SHIP_DATE_OVERDUE_DAYS;
    if (['Shipped', 'Completed'].includes(o.status) && balance > 0.99 && leftAt) {
      const daysSinceShipped = Math.max(0, Math.floor((now - new Date(leftAt).getTime()) / DAY_MS));
      if (daysSinceShipped >= overdueAfterDays) {
        unremittedCod.push({
          id: o.id,
          shortId,
          customerId: o.customer_id,
          customerName: cust.name,
          salesPersonName: o.sales_person_name,
          paymentMethod: o.payment_method || 'COD',
          orderStatus: o.status,
          trackingNumber: o.tracking_number,
          shippedAt: leftAt,
          daysSinceShipped,
          totalAmount: total,
          amountPaid: paid,
          balanceDue: balance,
          channel: classifyChannel(o),
        });
      }
    }

    // 2. Zero-payment or SF-only unpaid anomalies
    if (o.status !== 'Returned' && total > 0) {
      const verifiedPaySum = (o.payments || [])
        .filter((p) => p.status !== 'Rejected')
        .reduce((s, p) => s + Number(p.amount || 0), 0);

      if (balance <= 0.01 && verifiedPaySum <= 0.01 && legacyCreditApplied <= 0.01 && discount < total) {
        zeroPaymentAnomalies.push({
          id: o.id,
          shortId,
          customerId: o.customer_id,
          customerName: cust.name,
          salesPersonName: o.sales_person_name,
          paymentMethod: o.payment_method || 'COD',
          shippingPaymentType: o.shipping_payment_type,
          orderStatus: o.status,
          trackingNumber: o.tracking_number,
          orderDate,
          totalAmount: total,
          amountPaid: paid,
          balanceDue: balance,
          anomalyType: 'zero_balance_no_payment',
        });
      } else if (isSfOnlyUnpaidOrder(o)) {
        zeroPaymentAnomalies.push({
          id: o.id,
          shortId,
          customerId: o.customer_id,
          customerName: cust.name,
          salesPersonName: o.sales_person_name,
          paymentMethod: o.payment_method || 'COD',
          shippingPaymentType: o.shipping_payment_type,
          orderStatus: o.status,
          trackingNumber: o.tracking_number,
          orderDate,
          totalAmount: total,
          amountPaid: paid,
          balanceDue: balance,
          anomalyType: 'sf_only_unpaid',
        });
      }
    }

    // 3. Unapplied store credit
    if (o.status !== 'Returned' && balance > 0.99 && o.customer_id && cust.storeCredit > 0.99) {
      unappliedStoreCredit.push({
        id: o.id,
        shortId,
        customerId: o.customer_id,
        customerName: cust.name,
        orderStatus: o.status,
        paymentMethod: o.payment_method || 'COD',
        orderDate,
        balanceDue: balance,
        customerStoreCredit: cust.storeCredit,
        applicableAmount: Math.round(Math.min(balance, cust.storeCredit) * 100) / 100,
      });
    }

    // 4. Duplicate tracking
    for (const w of extractCourierWaybills(o.tracking_number)) {
      const list = trackingGroups.get(w) || [];
      list.push({
        id: o.id,
        shortId,
        customerName: cust.name,
        orderStatus: o.status,
        totalAmount: total,
        amountPaid: paid,
        balanceDue: balance,
        orderDate,
      });
      trackingGroups.set(w, list);
    }
  }

  const duplicateTracking: AuditDuplicateTrackingGroup[] = [];
  for (const [trackingNumber, orders] of trackingGroups.entries()) {
    if (orders.length > 1) {
      duplicateTracking.push({ trackingNumber, orders });
    }
  }

  unremittedCod.sort((a, b) => b.daysSinceShipped - a.daysSinceShipped);

  return {
    unremittedCod,
    zeroPaymentAnomalies,
    unappliedStoreCredit,
    duplicateTracking,
    checkedAt: new Date(now).toISOString(),
  };
}
