import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActivityDirectory } from '@/lib/services/inventory/staff-activity-people';
import type {
  OverdueReceivableItem,
  ReadyToRepitchCustomerItem,
  ReceivableHealthSummary,
} from '@/types';
import { createEmptyReceivableSummary } from './sales-incentive-calc';

export interface RawOrderRow {
  id: string;
  customer_id: string | null;
  order_date: string | null;
  created_at: string;
  completed_at: string | null;
  status: string;
  payment_method: string | null;
  total_amount: number | null;
  shipping_fee: number | null;
  balance_due: number | null;
  next_due_date: string | null;
  sales_person_id: string | null;
  sales_person_name: string | null;
}

export interface AgentSalesReceivablesAcc {
  personKey: string;
  name: string;
  roles: string[];
  ordersCreated: number;
  shippedOrders: number;
  shippedSales: number;
  bigItemsShippedAmount: number;
  bigItemsQty: number;
  perfumeKitQty: number;
  cancelOrRtsCount: number;
  newHuluganCount: number;
  newHuluganAmount: number;
  unshippedReceivables: ReceivableHealthSummary;
  deliveredInstallments: ReceivableHealthSummary;
  collectionsInPeriod: number;
  layawayCohortCount: number;
  layawayCompletedCount: number;
  buyerIds: Set<string>;
  repeatOrdersCount: number;
  finishedLayawayBuyerIds: Set<string>;
  finishedLayawayReorderedIds: Set<string>;
}

export interface SalesReceivablesResult {
  agentsByKey: Map<string, AgentSalesReceivablesAcc>;
  overdueReceivables: OverdueReceivableItem[];
  readyToRepitch: ReadyToRepitchCustomerItem[];
  psidByCustomerId: Map<string, string | null>;
  latestAgentByCustomerId: Map<string, { personKey: string; name: string }>;
}

export function makeReceivablesAcc(
  personKey: string,
  name: string,
  roles: string[]
): AgentSalesReceivablesAcc {
  return {
    personKey,
    name,
    roles,
    ordersCreated: 0,
    shippedOrders: 0,
    shippedSales: 0,
    bigItemsShippedAmount: 0,
    bigItemsQty: 0,
    perfumeKitQty: 0,
    cancelOrRtsCount: 0,
    newHuluganCount: 0,
    newHuluganAmount: 0,
    unshippedReceivables: createEmptyReceivableSummary(),
    deliveredInstallments: createEmptyReceivableSummary(),
    collectionsInPeriod: 0,
    layawayCohortCount: 0,
    layawayCompletedCount: 0,
    buyerIds: new Set<string>(),
    repeatOrdersCount: 0,
    finishedLayawayBuyerIds: new Set<string>(),
    finishedLayawayReorderedIds: new Set<string>(),
  };
}

export function resolveOrderAgent(
  directory: ActivityDirectory,
  order: RawOrderRow
): { personKey: string; name: string; roles: string[] } {
  const match = directory.findByActor({
    id: order.sales_person_id,
    name: order.sales_person_name,
  });
  if (match) return { personKey: match.key, name: match.name, roles: match.roles };
  if (order.sales_person_name) {
    const clean = order.sales_person_name.trim();
    return { personKey: `name:${clean.toLowerCase()}`, name: clean, roles: [] };
  }
  return { personKey: 'unassigned', name: 'Unassigned', roles: [] };
}

export async function fetchCustomerBasicMap(
  supabase: SupabaseClient,
  customerIds: string[]
): Promise<Map<string, { fullName: string; psid: string | null }>> {
  const map = new Map<string, { fullName: string; psid: string | null }>();
  for (let i = 0; i < customerIds.length; i += 200) {
    const { data, error } = await supabase
      .from('customers')
      .select('id, full_name, psid')
      .in('id', customerIds.slice(i, i + 200));
    if (error) throw error;
    for (const c of data ?? []) {
      map.set(String(c.id), {
        fullName: String(c.full_name || 'Unknown Customer'),
        psid: c.psid ? String(c.psid) : null,
      });
    }
  }
  return map;
}

export async function fetchLatestOrderPaymentDates(
  supabase: SupabaseClient,
  orderIds: string[]
): Promise<Map<string, string>> {
  const latest = new Map<string, string>();
  for (let i = 0; i < orderIds.length; i += 200) {
    const { data, error } = await supabase
      .from('payments')
      .select('order_id, payment_date, payment_method, status')
      .in('order_id', orderIds.slice(i, i + 200))
      .neq('payment_method', 'Store Credit')
      .neq('status', 'Rejected')
      .order('payment_date', { ascending: false });
    if (error) throw error;
    for (const p of data ?? []) {
      const oid = String(p.order_id);
      if (!latest.has(oid) && p.payment_date) {
        latest.set(oid, String(p.payment_date));
      }
    }
  }
  return latest;
}
