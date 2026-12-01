import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActivityDirectory } from '@/lib/services/inventory/staff-activity-people';
import {
  fetchAllPages,
  fetchOrderItemsForOrders,
  salesAmount,
} from '@/lib/services/report-orders-service';
import type { OverdueReceivableItem, ReadyToRepitchCustomerItem } from '@/types';
import {
  addReceivableToSummary,
  classifyReceivableBand,
  isGoldCategory,
  isPerfumeKitProduct,
} from './sales-incentive-calc';
import {
  fetchCustomerBasicMap,
  fetchLatestOrderPaymentDates,
  makeReceivablesAcc,
  resolveOrderAgent,
  type AgentSalesReceivablesAcc,
  type RawOrderRow,
  type SalesReceivablesResult,
} from './sales-receivables-queries';

export type { AgentSalesReceivablesAcc, SalesReceivablesResult } from './sales-receivables-queries';

const VOID_STATUSES = new Set(['Cancelled', 'Returned']);
const SHIPPED_STATUSES = new Set(['Shipped', 'Completed', 'Payment Received (COD)']);
const COMPLETED_LAYAWAY_STATUSES = new Set([
  'Packed',
  'For Shipping',
  'For Pick-up',
  'Shipped',
  'Completed',
  'Payment Received (COD)',
]);
const DAY_MS = 86_400_000;

export async function computeSalesAndReceivablesMetrics(
  supabase: SupabaseClient,
  directory: ActivityDirectory,
  params: { fromIso: string; toIso: string }
): Promise<SalesReceivablesResult> {
  const fromMs = new Date(params.fromIso).getTime();
  const toMs = new Date(params.toIso).getTime();
  const nowMs = Date.now();
  const cohortStartMs = toMs - 180 * DAY_MS;
  const cohortEndMs = toMs - 30 * DAY_MS;
  const finished90dStartMs = toMs - 90 * DAY_MS;
  const finished60dStartMs = toMs - 60 * DAY_MS;

  const [allOrders, periodPayments] = await Promise.all([
    fetchAllPages<RawOrderRow>(() =>
      supabase
        .from('orders')
        .select(
          'id, customer_id, order_date, created_at, completed_at, status, payment_method, total_amount, shipping_fee, balance_due, next_due_date, sales_person_id, sales_person_name'
        )
        .order('id', { ascending: true })
    ),
    fetchAllPages<{ order_id: string; amount: number | null }>(() =>
      supabase
        .from('payments')
        .select('order_id, amount, payment_date, payment_method, status')
        .gte('payment_date', params.fromIso)
        .lte('payment_date', params.toIso)
        .neq('payment_method', 'Store Credit')
        .neq('status', 'Rejected')
        .order('id', { ascending: true })
    ),
  ]);

  const agentsByKey = new Map<string, AgentSalesReceivablesAcc>();
  const getAcc = (order: RawOrderRow): AgentSalesReceivablesAcc => {
    const { personKey, name, roles } = resolveOrderAgent(directory, order);
    let acc = agentsByKey.get(personKey);
    if (!acc) {
      acc = makeReceivablesAcc(personKey, name, roles);
      agentsByKey.set(personKey, acc);
    }
    return acc;
  };

  for (const p of directory.people) {
    if (p.roles.includes('Sales')) {
      agentsByKey.set(p.key, makeReceivablesAcc(p.key, p.name, p.roles));
    }
  }

  const orderById = new Map<string, RawOrderRow>();
  const earliestValidByCust = new Map<string, number>();
  const latestValidByCust = new Map<string, number>();
  const latestAgentByCustomerId = new Map<string, { personKey: string; name: string }>();
  const latestOrderTimeByCust = new Map<string, number>();

  for (const o of allOrders) {
    orderById.set(o.id, o);
    const createdMs = new Date(o.order_date || o.created_at).getTime();
    if (!o.customer_id || Number.isNaN(createdMs)) continue;

    if (!VOID_STATUSES.has(o.status)) {
      const prevMin = earliestValidByCust.get(o.customer_id);
      if (prevMin === undefined || createdMs < prevMin) earliestValidByCust.set(o.customer_id, createdMs);
      const prevMax = latestValidByCust.get(o.customer_id);
      if (prevMax === undefined || createdMs > prevMax) latestValidByCust.set(o.customer_id, createdMs);
    }

    const prevAgentTime = latestOrderTimeByCust.get(o.customer_id);
    if (prevAgentTime === undefined || createdMs > prevAgentTime) {
      latestOrderTimeByCust.set(o.customer_id, createdMs);
      const resolved = resolveOrderAgent(directory, o);
      if (resolved.personKey !== 'unassigned') {
        latestAgentByCustomerId.set(o.customer_id, {
          personKey: resolved.personKey,
          name: resolved.name,
        });
      }
    }
  }

  const shippedOrderIds: string[] = [];
  const shippedOrderAgentMap = new Map<string, AgentSalesReceivablesAcc>();
  const openReceivableOrders: RawOrderRow[] = [];
  const repitchCandidates: Array<{
    order: RawOrderRow;
    finishedMs: number;
    agent: { personKey: string; name: string };
  }> = [];

  for (const o of allOrders) {
    const orderMs = new Date(o.order_date || o.created_at).getTime();
    const completionMs = new Date(o.completed_at || o.order_date || o.created_at).getTime();
    const isHulugan = o.payment_method === 'Lay-away' || o.payment_method === 'Installment';
    const amt = Math.max(0, salesAmount(o));
    const acc = getAcc(o);

    if (!Number.isNaN(orderMs) && orderMs >= fromMs && orderMs <= toMs) {
      acc.ordersCreated += 1;
      if (VOID_STATUSES.has(o.status)) {
        acc.cancelOrRtsCount += 1;
      } else {
        if (isHulugan) {
          acc.newHuluganCount += 1;
          acc.newHuluganAmount += amt;
        }
        if (o.customer_id) {
          acc.buyerIds.add(o.customer_id);
          const firstMs = earliestValidByCust.get(o.customer_id);
          if (firstMs !== undefined && firstMs < orderMs) {
            acc.repeatOrdersCount += 1;
          }
        }
      }
    }

    if (
      SHIPPED_STATUSES.has(o.status) &&
      !Number.isNaN(completionMs) &&
      completionMs >= fromMs &&
      completionMs <= toMs
    ) {
      acc.shippedOrders += 1;
      acc.shippedSales += amt;
      shippedOrderIds.push(o.id);
      shippedOrderAgentMap.set(o.id, acc);
    }

    const balance = Number(o.balance_due) || 0;
    if (!VOID_STATUSES.has(o.status) && isHulugan && balance > 100) {
      openReceivableOrders.push(o);
    }

    if (
      o.payment_method === 'Lay-away' &&
      !Number.isNaN(orderMs) &&
      orderMs >= cohortStartMs &&
      orderMs <= cohortEndMs
    ) {
      acc.layawayCohortCount += 1;
      if (!VOID_STATUSES.has(o.status) && (COMPLETED_LAYAWAY_STATUSES.has(o.status) || balance <= 100)) {
        acc.layawayCompletedCount += 1;
      }
    }

    if (
      isHulugan &&
      !VOID_STATUSES.has(o.status) &&
      SHIPPED_STATUSES.has(o.status) &&
      balance <= 100 &&
      o.customer_id
    ) {
      const finMs = new Date(o.completed_at || o.order_date || o.created_at).getTime();
      if (!Number.isNaN(finMs) && finMs >= finished90dStartMs && finMs <= toMs) {
        acc.finishedLayawayBuyerIds.add(o.customer_id);
        const latestCustMs = latestValidByCust.get(o.customer_id);
        const hasReordered = latestCustMs !== undefined && latestCustMs > finMs && latestCustMs > orderMs;
        if (hasReordered) {
          acc.finishedLayawayReorderedIds.add(o.customer_id);
        } else if (finMs >= finished60dStartMs) {
          repitchCandidates.push({
            order: o,
            finishedMs: finMs,
            agent: { personKey: acc.personKey, name: acc.name },
          });
        }
      }
    }
  }

  for (const p of periodPayments) {
    const ord = orderById.get(String(p.order_id));
    if (!ord) continue;
    if (ord.payment_method !== 'Lay-away' && ord.payment_method !== 'Installment') continue;
    getAcc(ord).collectionsInPeriod += Number(p.amount) || 0;
  }

  const [shippedItems, latestPayMap] = await Promise.all([
    shippedOrderIds.length > 0
      ? fetchOrderItemsForOrders(
          supabase,
          shippedOrderIds,
          'order_id, product_id, product_name, quantity, selling_price_at_sale, unit_price, discount, products(category)'
        )
      : Promise.resolve([]),
    openReceivableOrders.length > 0
      ? fetchLatestOrderPaymentDates(
          supabase,
          openReceivableOrders.map((o) => o.id)
        )
      : Promise.resolve(new Map<string, string>()),
  ]);

  for (const item of shippedItems as Array<{
    order_id: string;
    product_name: string | null;
    quantity: number | null;
    selling_price_at_sale: number | null;
    unit_price: number | null;
    discount: number | null;
    products?: { category?: string | null } | Array<{ category?: string | null }> | null;
  }>) {
    const acc = shippedOrderAgentMap.get(String(item.order_id));
    if (!acc) continue;
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) continue;
    const unitPrice = Number(item.selling_price_at_sale ?? item.unit_price ?? 0);
    const lineDiscount = Number(item.discount) || 0;
    const effectiveUnit = qty > 0 ? Math.max(0, unitPrice - lineDiscount / qty) : unitPrice;
    const prod = Array.isArray(item.products) ? item.products[0] : item.products;

    if (effectiveUnit >= 1600 && !isGoldCategory(prod?.category)) {
      acc.bigItemsQty += qty;
      acc.bigItemsShippedAmount += Math.max(0, qty * unitPrice - lineDiscount);
    }
    if (isPerfumeKitProduct(item.product_name)) {
      acc.perfumeKitQty += qty;
    }
  }

  const rawOverdue: Array<{
    order: RawOrderRow;
    bucket: 'unshipped_layaway' | 'delivered_installment';
    band: 'amber' | 'red';
    daysMetric: number;
    lastPaymentDate: string | null;
    acc: AgentSalesReceivablesAcc;
  }> = [];

  for (const o of openReceivableOrders) {
    const acc = getAcc(o);
    const balance = Number(o.balance_due) || 0;
    const lastPay = latestPayMap.get(o.id) ?? null;
    const refDate = lastPay || o.order_date || o.created_at;
    const { band, daysMetric } = classifyReceivableBand({
      nextDueDate: o.next_due_date,
      lastPaymentOrOrderDate: refDate,
      nowMs,
    });
    const bucket = SHIPPED_STATUSES.has(o.status) ? 'delivered_installment' : 'unshipped_layaway';
    if (bucket === 'delivered_installment') {
      addReceivableToSummary(acc.deliveredInstallments, band, balance);
    } else {
      addReceivableToSummary(acc.unshippedReceivables, band, balance);
    }
    if (band === 'amber' || band === 'red') {
      rawOverdue.push({ order: o, bucket, band, daysMetric, lastPaymentDate: lastPay, acc });
    }
  }

  const allCustomerIds = Array.from(
    new Set([
      ...rawOverdue.map((r) => r.order.customer_id).filter((x): x is string => Boolean(x)),
      ...repitchCandidates.map((r) => r.order.customer_id).filter((x): x is string => Boolean(x)),
    ])
  );
  const customerMap: Map<string, { fullName: string; psid: string | null }> =
    allCustomerIds.length > 0 ? await fetchCustomerBasicMap(supabase, allCustomerIds) : new Map();

  const psidByCustomerId = new Map<string, string | null>();
  for (const [cid, info] of customerMap.entries()) {
    psidByCustomerId.set(cid, info.psid);
  }

  const overdueReceivables: OverdueReceivableItem[] = rawOverdue
    .map((r) => {
      const cust = r.order.customer_id ? customerMap.get(r.order.customer_id) : undefined;
      return {
        orderId: r.order.id,
        shortId: `#${r.order.id.slice(0, 7).toUpperCase()}`,
        customerId: r.order.customer_id || '',
        customerName: cust?.fullName || 'Unknown Customer',
        personKey: r.acc.personKey,
        agentName: r.acc.name,
        paymentMethod: r.order.payment_method || 'Lay-away',
        bucket: r.bucket,
        band: r.band,
        balanceDue: Number(r.order.balance_due) || 0,
        daysOverdueOrSilent: r.daysMetric,
        nextDueDate: r.order.next_due_date,
        lastPaymentDate: r.lastPaymentDate,
        orderStatus: r.order.status,
      };
    })
    .sort((a, b) => {
      if (a.band !== b.band) return a.band === 'red' ? -1 : 1;
      return b.balanceDue - a.balanceDue;
    })
    .slice(0, 120);

  const repitchByCust = new Map<string, ReadyToRepitchCustomerItem>();
  for (const c of repitchCandidates.sort((a, b) => b.finishedMs - a.finishedMs)) {
    const cid = c.order.customer_id!;
    if (repitchByCust.has(cid)) continue;
    const cust = customerMap.get(cid);
    repitchByCust.set(cid, {
      customerId: cid,
      customerName: cust?.fullName || 'Unknown Customer',
      psid: cust?.psid || null,
      personKey: c.agent.personKey,
      agentName: c.agent.name,
      completedOrderId: c.order.id,
      completedOrderShortId: `#${c.order.id.slice(0, 7).toUpperCase()}`,
      completedAt: new Date(c.finishedMs).toISOString(),
      completedAmount: Math.max(0, salesAmount(c.order)),
      daysSinceFinished: Math.max(0, Math.floor((nowMs - c.finishedMs) / DAY_MS)),
    });
  }

  return {
    agentsByKey,
    overdueReceivables,
    readyToRepitch: Array.from(repitchByCust.values()).slice(0, 100),
    psidByCustomerId,
    latestAgentByCustomerId,
  };
}
