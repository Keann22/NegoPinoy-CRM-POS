import type { SupabaseClient } from '@supabase/supabase-js';
import { people } from '@/lib/services/staff-tasks/task-people';
import type { TaskCaller } from '@/lib/services/staff-tasks/staff-task-service';
import { OPEN_ORDER_STATUSES } from '@/lib/shipping/ship-hold-rules';
import type { AssignableSalesAgent, CustomerAssignmentLog } from '@/types';

export class CustomerAssignmentError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export interface CustomerOwnerRef {
  assigned_agent_id?: string | null;
  assigned_agent_name?: string | null;
}

/**
 * CRM customer owner ALWAYS wins over order/chat fallbacks.
 * Falls back to order/chat agent only when the customer has no CRM owner yet.
 */
export function resolveEffectiveOwner(
  customer: CustomerOwnerRef | null | undefined,
  orderFallbackName?: string | null
): { agentId: string | null; agentName: string | null; fromCustomer: boolean } {
  const custName = customer?.assigned_agent_name?.trim() || null;
  const custId = customer?.assigned_agent_id?.trim() || null;
  if (custId || custName) {
    return { agentId: custId, agentName: custName, fromCustomer: true };
  }
  const fallback = orderFallbackName?.trim() || null;
  return { agentId: null, agentName: fallback, fromCustomer: false };
}

/** Active Sales agents who can own customer accounts (excludes Admin-only / .test accounts). */
export async function listAssignableSalesAgents(
  supabase: SupabaseClient,
  includeCounts = false
): Promise<AssignableSalesAgent[]> {
  const all = await people(supabase);
  const salesPeople = all.filter((p) =>
    p.roles.some((r) => r.toLowerCase() === 'sales')
  );

  let countMap = new Map<string, number>();
  if (includeCounts && salesPeople.length > 0) {
    const counts = await Promise.all(
      salesPeople.map(async (p) => {
        const { count } = await supabase
          .from('customers')
          .select('id', { count: 'exact', head: true })
          .in('assigned_agent_id', p.ids);
        return [p.ids[0], count ?? 0] as const;
      })
    );
    countMap = new Map(counts);
  }

  return salesPeople.map((p) => ({
    id: p.ids[0],
    ids: p.ids,
    name: p.name,
    roles: p.roles,
    ...(includeCounts ? { customerCount: countMap.get(p.ids[0]) ?? 0 } : {}),
  }));
}

export interface ReassignCustomersInput {
  customerIds: string[];
  toAgentId: string | null;
  transferOpenOrders?: boolean;
  reason?: string | null;
}

export interface ReassignCustomersResult {
  updatedCount: number;
  transferredOpenOrders: number;
  toAgentId: string | null;
  toAgentName: string | null;
}

/**
 * Admin/Owner-only: assign or reassign customer accounts.
 * Historical shipped/completed/cancelled/returned orders are NEVER altered.
 * When `transferOpenOrders` is true (default), open/unshipped orders and open
 * Copilot/follow-up cards move to the new owner.
 */
export async function reassignCustomers(
  supabase: SupabaseClient,
  input: ReassignCustomersInput,
  caller: TaskCaller
): Promise<ReassignCustomersResult> {
  if (!caller.isManagement) {
    throw new CustomerAssignmentError('Only Admins/Owners can assign or reassign customers.', 403);
  }

  const customerIds = Array.from(new Set((input.customerIds || []).map((id) => String(id).trim()).filter(Boolean)));
  if (customerIds.length === 0) {
    throw new CustomerAssignmentError('Select at least one customer.');
  }
  if (customerIds.length > 200) {
    throw new CustomerAssignmentError('Reassign at most 200 customers at a time.');
  }

  let toAgentId: string | null = input.toAgentId ? String(input.toAgentId).trim() : null;
  let toAgentName: string | null = null;
  let targetUserIds: string[] = [];

  if (toAgentId) {
    const all = await people(supabase);
    const match = all.find((p) => p.ids.includes(toAgentId!));
    if (!match) {
      throw new CustomerAssignmentError('Selected sales agent not found.');
    }
    toAgentId = match.ids[0];
    toAgentName = match.name;
    targetUserIds = match.ids;
  }

  const { data: existingRows, error: fetchErr } = await supabase
    .from('customers')
    .select('id, psid, assigned_agent_id, assigned_agent_name')
    .in('id', customerIds);
  if (fetchErr) throw fetchErr;
  const existing = (existingRows || []) as Array<{
    id: string;
    psid: string | null;
    assigned_agent_id: string | null;
    assigned_agent_name: string | null;
  }>;
  if (existing.length === 0) {
    throw new CustomerAssignmentError('Customer not found.', 404);
  }

  const now = new Date().toISOString();
  const transferOpen = input.transferOpenOrders !== false;
  const reason = input.reason?.trim() || null;

  // Update customers
  const { error: updErr } = await supabase
    .from('customers')
    .update({
      assigned_agent_id: toAgentId,
      assigned_agent_name: toAgentName,
      assigned_source: 'manual_admin',
      assigned_at: toAgentId ? now : null,
      assigned_by_name: caller.name,
    })
    .in('id', existing.map((c) => c.id));
  if (updErr) throw updErr;

  // Optionally transfer open/unshipped orders (never touch Shipped/Completed/Cancelled/Returned)
  let transferredOpenOrders = 0;
  const perCustomerTransfers = new Map<string, number>();

  if (transferOpen && toAgentId && toAgentName) {
    const { data: movedOrders, error: ordErr } = await supabase
      .from('orders')
      .update({
        sales_person_id: toAgentId,
        sales_person_name: toAgentName,
      })
      .in('customer_id', existing.map((c) => c.id))
      .in('status', OPEN_ORDER_STATUSES)
      .select('id, customer_id');
    if (ordErr) throw ordErr;
    for (const o of movedOrders || []) {
      transferredOpenOrders++;
      const cid = String(o.customer_id);
      perCustomerTransfers.set(cid, (perCustomerTransfers.get(cid) ?? 0) + 1);
    }

    // Re-route open Copilot cards & 24h chat follow-ups
    const psids = existing.map((c) => c.psid).filter((p): p is string => Boolean(p));
    await supabase
      .from('messenger_ai_actions')
      .update({ assignee_ids: targetUserIds, assignee_name: toAgentName })
      .in('customer_id', existing.map((c) => c.id))
      .in('status', ['pending_confirm', 'auto_applied_pending_check']);

    if (psids.length > 0) {
      await supabase
        .from('messenger_ai_actions')
        .update({ assignee_ids: targetUserIds, assignee_name: toAgentName })
        .in('psid', psids)
        .in('status', ['pending_confirm', 'auto_applied_pending_check']);

      await supabase
        .from('chat_followups')
        .update({ assigned_user_ids: targetUserIds })
        .in('customer_psid', psids)
        .eq('status', 'open');
    }
  }

  // Insert audit logs
  const logs = existing.map((c) => ({
    customer_id: c.id,
    from_agent_id: c.assigned_agent_id,
    from_agent_name: c.assigned_agent_name,
    to_agent_id: toAgentId,
    to_agent_name: toAgentName,
    source: 'manual_admin',
    reason,
    changed_by_id: caller.id,
    changed_by_name: caller.name,
    transferred_open_orders: perCustomerTransfers.get(c.id) ?? 0,
  }));
  const { error: logErr } = await supabase.from('customer_assignment_logs').insert(logs);
  if (logErr) console.error('Failed to write customer_assignment_logs:', logErr);

  return {
    updatedCount: existing.length,
    transferredOpenOrders,
    toAgentId,
    toAgentName,
  };
}

export async function getCustomerAssignmentHistory(
  supabase: SupabaseClient,
  customerId: string
): Promise<CustomerAssignmentLog[]> {
  const { data, error } = await supabase
    .from('customer_assignment_logs')
    .select('*')
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  return (data || []).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    customerId: String(r.customer_id),
    fromAgentId: r.from_agent_id ? String(r.from_agent_id) : null,
    fromAgentName: r.from_agent_name ? String(r.from_agent_name) : null,
    toAgentId: r.to_agent_id ? String(r.to_agent_id) : null,
    toAgentName: r.to_agent_name ? String(r.to_agent_name) : null,
    source: String(r.source || 'manual_admin'),
    reason: r.reason ? String(r.reason) : null,
    changedById: r.changed_by_id ? String(r.changed_by_id) : null,
    changedByName: r.changed_by_name ? String(r.changed_by_name) : null,
    transferredOpenOrders: Number(r.transferred_open_orders || 0),
    createdAt: String(r.created_at),
  }));
}
