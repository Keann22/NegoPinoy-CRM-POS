import type { SupabaseClient } from '@supabase/supabase-js';
import { people } from '@/lib/services/staff-tasks/task-people';
import { listActiveFlags } from '@/lib/services/supplier-stock/supplier-flag-service';
import type { SupplierFlag } from '@/types/supplier-stock.types';

export class ShopOrderError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PSID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const HIDDEN_NAME_RE = /\[(DELETED|ARCHIVED)\]/i;
const PAYMENT_OPTION_RE = /install|cash\s*basis/i;

export function isUuid(v: string | null | undefined): boolean {
  return Boolean(v && UUID_RE.test(v.trim()));
}

export function isValidPsid(v: string | null | undefined): boolean {
  return Boolean(v && PSID_RE.test(v.trim()));
}

export function sanitizePostgrestSearch(raw: string): string {
  return raw
    .trim()
    .replace(/[,()\\*%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function isHiddenOrInvalidShopProduct(row: {
  name?: unknown;
  category?: unknown;
  variant_name?: unknown;
}): boolean {
  const name = typeof row.name === 'string' ? row.name.trim() : '';
  const category = typeof row.category === 'string' ? row.category.trim() : '';
  const variantName = typeof row.variant_name === 'string' ? row.variant_name.trim() : '';
  return (
    !name ||
    HIDDEN_NAME_RE.test(name) ||
    category === 'Archived' ||
    name === 'Kaisa 22cm Multicooker' ||
    PAYMENT_OPTION_RE.test(variantName)
  );
}

export async function resolveCallerAgentIds(
  supabase: SupabaseClient,
  caller: { id: string }
): Promise<Set<string>> {
  const staffPeople = await people(supabase).catch(() => []);
  const me = staffPeople.find((p) => p.ids.includes(caller.id));
  return new Set(me?.ids?.length ? me.ids : [caller.id]);
}

export async function assertShopCustomerAccess(
  supabase: SupabaseClient,
  caller: { id: string; isManagement?: boolean },
  opts: {
    customerId?: string | null;
    psid?: string | null;
    assignedAgentId?: string | null;
    callerAgentIds?: Set<string>;
  }
): Promise<{ ownerAgentId: string | null; ownerAgentName: string | null }> {
  type CustOwnerRow = { assigned_agent_id?: string | null; assigned_agent_name?: string | null } | null;
  let cust: CustOwnerRow = null;

  if (isUuid(opts.customerId)) {
    const { data } = await supabase
      .from('customers')
      .select('assigned_agent_id, assigned_agent_name')
      .eq('id', opts.customerId!.trim())
      .maybeSingle();
    cust = data as CustOwnerRow;
  } else if (opts.psid?.trim()) {
    const { data } = await supabase
      .from('customers')
      .select('assigned_agent_id, assigned_agent_name')
      .eq('psid', opts.psid.trim())
      .maybeSingle();
    cust = data as CustOwnerRow;
  }

  const ownerAgentId = cust?.assigned_agent_id
    ? String(cust.assigned_agent_id)
    : opts.assignedAgentId || null;
  const ownerAgentName = cust?.assigned_agent_name ? String(cust.assigned_agent_name) : null;

  if (!caller.isManagement && ownerAgentId) {
    const allowed = opts.callerAgentIds ?? (await resolveCallerAgentIds(supabase, caller));
    if (!allowed.has(ownerAgentId)) {
      throw new ShopOrderError(
        `Customer is assigned to ${ownerAgentName || 'another sales agent'}.`,
        403
      );
    }
  }

  return { ownerAgentId, ownerAgentName };
}

export async function loadEffectiveFlagsForProducts(
  supabase: SupabaseClient,
  prodRows: Array<{ id: string; parent_id?: string | null }>
): Promise<Record<string, SupplierFlag>> {
  const allIds = Array.from(
    new Set(
      prodRows.flatMap((p) => [String(p.id), p.parent_id ? String(p.parent_id) : '']).filter(Boolean)
    )
  );
  if (allIds.length === 0) return {};

  const activeFlags = await listActiveFlags(supabase, allIds);
  const flagById = new Map(activeFlags.map((f) => [f.productId, f]));
  const result: Record<string, SupplierFlag> = {};

  for (const row of prodRows) {
    const childId = String(row.id);
    const direct = flagById.get(childId);
    if (direct) {
      result[childId] = direct;
      continue;
    }
    const parentId = row.parent_id ? String(row.parent_id) : '';
    const parentFlag = parentId ? flagById.get(parentId) : undefined;
    if (parentFlag) {
      result[childId] = { ...parentFlag, productId: childId };
    }
  }

  return result;
}

export async function filterShopOrdersForAgent<
  T extends { assignedAgentId: string | null; customerId: string | null }
>(supabase: SupabaseClient, rows: T[], allowedAgentIds?: Set<string>): Promise<T[]> {
  if (!allowedAgentIds) return rows;
  const preliminary = rows.filter(
    (r) => !r.assignedAgentId || allowedAgentIds.has(r.assignedAgentId)
  );
  const customerIds = Array.from(
    new Set(preliminary.map((r) => r.customerId).filter((id): id is string => Boolean(id)))
  );
  if (customerIds.length === 0) return preliminary;

  const { data: custRows } = await supabase
    .from('customers')
    .select('id, assigned_agent_id')
    .in('id', customerIds);
  const ownerByCust = new Map<string, string | null>();
  for (const c of custRows ?? []) {
    ownerByCust.set(String(c.id), c.assigned_agent_id ? String(c.assigned_agent_id) : null);
  }
  return preliminary.filter((r) => {
    if (!r.customerId) return true;
    const owner = ownerByCust.get(r.customerId);
    return !owner || allowedAgentIds.has(owner);
  });
}

export async function logStaffShopMessengerSend(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string;
    staffName: string;
    text: string;
    channel: 'pancake' | 'meta';
    fbMid: string | null;
    sendStartedMs: number;
    shopOrderId: string;
    orderCode: string;
  }
) {
  const metadata: Record<string, unknown> = {
    sent_by_staff: params.staffName,
    delivery: 'sent',
    delivery_channel: params.channel,
    messenger_shop_order_id: params.shopOrderId,
    order_code: params.orderCode,
    ...(params.fbMid ? { fb_mid: params.fbMid } : {}),
  };
  const recentCut = new Date(params.sendStartedMs - 10_000).toISOString();
  const { data: recentEchoes } = await supabase
    .from('conversation_logs')
    .select('id, metadata')
    .eq('customer_psid', params.psid)
    .eq('sender_type', 'agent')
    .eq('message_text', params.text)
    .gte('created_at', recentCut)
    .order('created_at', { ascending: false })
    .limit(5);

  const echoRow = (recentEchoes ?? []).find((row) => {
    const meta = (row.metadata as Record<string, unknown> | null) ?? null;
    return !meta?.sent_by_bot && !meta?.sent_by_staff && meta?.delivery !== 'failed';
  });
  if (echoRow) {
    await supabase
      .from('conversation_logs')
      .update({ metadata: { ...((echoRow.metadata as Record<string, unknown>) || {}), ...metadata } })
      .eq('id', echoRow.id);
    return;
  }

  const { error } = await supabase.from('conversation_logs').insert({
    customer_psid: params.psid,
    customer_name: params.customerName,
    message_text: params.text,
    sender_type: 'agent',
    chatbot_processed_at: new Date().toISOString(),
    metadata,
  });
  if (error?.code === '23505' && params.fbMid) {
    await supabase
      .from('conversation_logs')
      .update({ metadata })
      .eq('customer_psid', params.psid)
      .eq('metadata->>fb_mid', params.fbMid);
  }
}
