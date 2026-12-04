import type { SupabaseClient } from '@supabase/supabase-js';
import { people, type Person } from '@/lib/services/staff-tasks/task-people';
import { describeAccountMerge, linkChatToCustomer } from '@/lib/services/chat-link-service';
import type { MessengerAiAction } from '@/types';
import type { ClaimCustomerOption, ClaimOptions, ClaimResult } from '@/types';
import { CopilotError } from './messenger-context-builder';

/**
 * "Is this your customer?" on Messenger AI checks (owner, 2026-12-04).
 * A card on a customer with no sales agent goes to the whole Sales Team. A sales agent can claim it:
 * link the chat to the customer's profile, then the customer is assigned to them (same rule as a
 * first order: only when nobody owns the customer yet). If the profile already has an agent, nothing
 * is taken; the card moves to that agent. "No, not mine" hides the card for that agent only.
 */

export const SALES_TEAM_LABEL = 'Sales Team';
const OPEN_STATUSES = ['pending_confirm', 'auto_applied_pending_check'];
const CLAIM_SOURCE = 'ai_check_claim';

export interface ClaimCaller {
  id: string;
  name: string;
}

type CustomerRow = {
  id: string;
  psid: string | null;
  full_name: string | null;
  mobile_number: string | null;
  city: string | null;
  address_line: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
};
const CUSTOMER_COLS = 'id, psid, full_name, mobile_number, city, address_line, assigned_agent_id, assigned_agent_name';

function isTeamCard(a: Pick<MessengerAiAction, 'assigneeIds' | 'assigneeName'>): boolean {
  return a.assigneeIds.length === 0 || a.assigneeName === SALES_TEAM_LABEL;
}

function personOf(all: Person[], accountId: string): Person | null {
  return all.find((p) => p.ids.includes(accountId)) ?? null;
}

/**
 * Before the queue is filtered: team cards whose customer now has an agent move to that agent
 * (saved, so it happens once); the rest are marked needsOwner. Mutates the given actions.
 */
export async function syncTeamCardOwners(supabase: SupabaseClient, actions: MessengerAiAction[]): Promise<void> {
  const team = actions.filter(isTeamCard);
  if (team.length === 0) return;

  const customerIds = [...new Set(team.map((a) => a.customerId).filter((v): v is string => Boolean(v)))];
  const psids = [...new Set(team.map((a) => a.psid).filter(Boolean))];
  const [{ data: byId }, { data: byPsid }] = await Promise.all([
    customerIds.length
      ? supabase.from('customers').select('id, psid, assigned_agent_id, assigned_agent_name').in('id', customerIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    psids.length
      ? supabase.from('customers').select('id, psid, assigned_agent_id, assigned_agent_name').in('psid', psids)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ]);
  const ownerById = new Map<string, { id: string; name: string | null }>();
  const ownerByPsid = new Map<string, { id: string; name: string | null }>();
  for (const c of byId ?? []) {
    if (c.assigned_agent_id) ownerById.set(String(c.id), { id: String(c.assigned_agent_id), name: (c.assigned_agent_name as string) || null });
  }
  for (const c of byPsid ?? []) {
    if (c.assigned_agent_id) ownerByPsid.set(String(c.psid), { id: String(c.assigned_agent_id), name: (c.assigned_agent_name as string) || null });
  }

  let staff: Person[] | null = null;
  for (const a of team) {
    const owner = (a.customerId && ownerById.get(a.customerId)) || ownerByPsid.get(a.psid);
    if (!owner) {
      a.needsOwner = Boolean(a.psid);
      continue;
    }
    staff = staff ?? (await people(supabase).catch(() => [] as Person[]));
    const person = personOf(staff, owner.id);
    const ids = person?.ids ?? [owner.id];
    const name = owner.name || person?.name || 'Sales agent';
    const { error } = await supabase
      .from('messenger_ai_actions')
      .update({ assignee_ids: ids, assignee_name: name })
      .eq('id', a.id)
      .in('status', OPEN_STATUSES);
    if (error) console.error('Failed to move team card to the customer agent:', error);
    a.assigneeIds = ids;
    a.assigneeName = name;
    a.needsOwner = false;
  }
}

async function loadOpenCard(supabase: SupabaseClient, actionId: string) {
  const { data, error } = await supabase
    .from('messenger_ai_actions')
    .select('id, psid, status, customer_id, customer_name, not_mine_ids')
    .eq('id', actionId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new CopilotError('Check not found.', 404);
  if (!OPEN_STATUSES.includes(String(data.status))) throw new CopilotError('This check is already closed.', 409);
  if (!data.psid) throw new CopilotError('This check has no Messenger chat to link.', 400);
  return data as { id: string; psid: string; customer_id: string | null; customer_name: string | null; not_mine_ids: string[] | null };
}

async function orderCounts(supabase: SupabaseClient, ids: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (ids.length === 0) return counts;
  const { data } = await supabase.from('orders').select('customer_id').in('customer_id', ids).limit(2000);
  for (const o of data ?? []) counts.set(String(o.customer_id), (counts.get(String(o.customer_id)) ?? 0) + 1);
  return counts;
}

function toOption(c: CustomerRow, orders: number, psid: string, reason: string | null): ClaimCustomerOption {
  return {
    id: c.id,
    name: c.full_name || 'No name',
    phone: c.mobile_number,
    city: c.city,
    orderCount: orders,
    ownerName: c.assigned_agent_id ? c.assigned_agent_name || 'Another agent' : null,
    linkedToOtherChat: Boolean(c.psid && c.psid !== psid),
    isThisChat: c.psid === psid,
    matchReason: reason,
  };
}

/** The chat's own record plus accounts with the same phone or name ("not the same person" left out). */
export async function getClaimOptions(supabase: SupabaseClient, actionId: string): Promise<ClaimOptions> {
  const card = await loadOpenCard(supabase, actionId);
  const { data: chat } = await supabase.from('customers').select(CUSTOMER_COLS).eq('psid', card.psid).maybeSingle();
  const chatRow = (chat as CustomerRow | null) ?? null;

  const name = chatRow?.full_name || card.customer_name || null;
  const { data: matches } = await supabase.rpc('find_matching_customers_for_chat', {
    p_psid: card.psid,
    p_name: name,
    p_phone: chatRow?.mobile_number || null,
  });
  const matchList = (Array.isArray(matches) ? matches : []) as Array<{ id: string; phone_match?: boolean; name_match?: string | null }>;
  const matchIds = matchList.map((m) => String(m.id)).filter((id) => id !== chatRow?.id).slice(0, 8);
  const { data: rows } = matchIds.length
    ? await supabase.from('customers').select(CUSTOMER_COLS).in('id', matchIds)
    : { data: [] as CustomerRow[] };
  const counts = await orderCounts(supabase, [...matchIds, ...(chatRow ? [chatRow.id] : [])]);
  const reasonOf = (id: string) => {
    const m = matchList.find((x) => String(x.id) === id);
    if (!m) return null;
    if (m.phone_match && m.name_match) return 'Same phone and name';
    return m.phone_match ? 'Same phone' : 'Similar name';
  };

  return {
    chatName: name,
    chatRecord: chatRow ? toOption(chatRow, counts.get(chatRow.id) ?? 0, card.psid, null) : null,
    candidates: ((rows ?? []) as CustomerRow[]).map((c) => toOption(c, counts.get(c.id) ?? 0, card.psid, reasonOf(c.id))),
  };
}

/** Search customer profiles by name or phone for the link step. */
export async function searchClaimCustomers(
  supabase: SupabaseClient,
  actionId: string,
  query: string
): Promise<ClaimCustomerOption[]> {
  const card = await loadOpenCard(supabase, actionId);
  const q = query.trim().replace(/[%_,()*\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (q.length < 2) return [];
  const digits = q.replace(/\D/g, '');
  const filters = [`full_name.ilike.%${q}%`];
  if (digits.length >= 4) filters.push(`mobile_number.ilike.%${digits.slice(-10)}%`);
  const { data, error } = await supabase.from('customers').select(CUSTOMER_COLS).or(filters.join(',')).limit(12);
  if (error) throw error;
  const rows = (data ?? []) as CustomerRow[];
  const counts = await orderCounts(supabase, rows.map((r) => r.id));
  return rows
    .map((c) => toOption(c, counts.get(c.id) ?? 0, card.psid, null))
    .sort((a, b) => Number(a.linkedToOtherChat) - Number(b.linkedToOtherChat) || b.orderCount - a.orderCount);
}

/** Point every open card of this chat/customer at its owner (and the customer record that survived a merge). */
async function routeOpenCards(
  supabase: SupabaseClient,
  psid: string,
  customer: { id: string; full_name: string | null },
  ownerIds: string[],
  ownerName: string
) {
  const patch = { assignee_ids: ownerIds, assignee_name: ownerName, customer_id: customer.id, customer_name: customer.full_name };
  await supabase.from('messenger_ai_actions').update(patch).eq('psid', psid).in('status', OPEN_STATUSES);
  await supabase.from('messenger_ai_actions').update(patch).eq('customer_id', customer.id).in('status', OPEN_STATUSES);
  await supabase.from('chat_followups').update({ assigned_user_ids: ownerIds }).eq('customer_psid', psid).eq('status', 'open');
}

/**
 * "Yes, my customer". customerId = the profile to link the chat to; null = the chat's own record
 * (a new customer with no profile yet). Linking uses the agent's session so it's logged under them.
 */
export async function claimCardCustomer(
  supabase: SupabaseClient,
  session: SupabaseClient,
  input: { actionId: string; customerId: string | null; mergeAccounts?: boolean },
  caller: ClaimCaller
): Promise<ClaimResult> {
  const card = await loadOpenCard(supabase, input.actionId);
  const { data: chat } = await supabase.from('customers').select('id, full_name').eq('psid', card.psid).maybeSingle();

  let targetId = input.customerId && input.customerId !== chat?.id ? input.customerId : chat?.id ?? null;
  if (input.customerId && input.customerId !== chat?.id) {
    const { data: target } = await supabase.from('customers').select('full_name').eq('id', input.customerId).maybeSingle();
    const linked = await linkChatToCustomer(session, card.psid, input.customerId, {
      mergeAccounts: input.mergeAccounts,
      method: CLAIM_SOURCE,
    });
    if (linked.status === 'needs_merge') {
      return { status: 'needs_merge', mergeText: describeAccountMerge(linked.detail, target?.full_name ?? null) };
    }
    if (linked.status === 'has_other_chat') throw new CopilotError(linked.message, 409);
    if (linked.status === 'error') throw new CopilotError(linked.message, 400);
  }
  if (!targetId) {
    // No customer record for this chat at all: start one, named like the chat.
    const { data: created, error } = await supabase
      .from('customers')
      .insert({ psid: card.psid, full_name: card.customer_name })
      .select('id')
      .single();
    if (error) throw error;
    targetId = String(created.id);
  }

  const { data: target, error: tErr } = await supabase
    .from('customers')
    .select('id, full_name, assigned_agent_id, assigned_agent_name')
    .eq('id', targetId)
    .single();
  if (tErr) throw tErr;

  const staff = await people(supabase);
  const me = personOf(staff, caller.id);
  const myIds = me?.ids ?? [caller.id];
  const myName = me?.name ?? caller.name;

  let ownerId = target.assigned_agent_id as string | null;
  let ownerName = (target.assigned_agent_name as string | null) ?? null;
  if (!ownerId) {
    const { data: claimed, error } = await supabase
      .from('customers')
      .update({
        assigned_agent_id: caller.id,
        assigned_agent_name: myName,
        assigned_source: CLAIM_SOURCE,
        assigned_at: new Date().toISOString(),
        assigned_by_name: caller.name,
      })
      .eq('id', targetId)
      .is('assigned_agent_id', null)
      .select('id');
    if (error) throw error;
    if ((claimed ?? []).length > 0) {
      const { error: logErr } = await supabase.from('customer_assignment_logs').insert({
        customer_id: targetId,
        from_agent_id: null,
        from_agent_name: null,
        to_agent_id: caller.id,
        to_agent_name: myName,
        source: CLAIM_SOURCE,
        reason: 'Claimed from a Messenger AI check ("Is this your customer?")',
        changed_by_id: caller.id,
        changed_by_name: caller.name,
        transferred_open_orders: 0,
      });
      if (logErr) console.error('Failed to write customer_assignment_logs:', logErr);
      await routeOpenCards(supabase, card.psid, target, myIds, myName);
      return { status: 'claimed', ownerName: myName, customerName: target.full_name };
    }
    // Someone claimed it a moment ago: read who.
    const { data: again } = await supabase.from('customers').select('assigned_agent_id, assigned_agent_name').eq('id', targetId).single();
    ownerId = (again?.assigned_agent_id as string | null) ?? null;
    ownerName = (again?.assigned_agent_name as string | null) ?? null;
  }

  const owner = ownerId ? personOf(staff, ownerId) : null;
  const ownerIds = owner?.ids ?? (ownerId ? [ownerId] : myIds);
  const name = ownerName || owner?.name || 'Another agent';
  await routeOpenCards(supabase, card.psid, target, ownerIds, name);
  const mine = ownerId ? myIds.includes(ownerId) : false;
  return { status: mine ? 'already_yours' : 'owned_by_other', ownerName: name, customerName: target.full_name };
}

/** "No, not mine": hide this card for every account of this agent. */
export async function markCardNotMine(supabase: SupabaseClient, actionId: string, caller: ClaimCaller): Promise<void> {
  const card = await loadOpenCard(supabase, actionId);
  const staff = await people(supabase).catch(() => [] as Person[]);
  const myIds = personOf(staff, caller.id)?.ids ?? [caller.id];
  const next = [...new Set([...(card.not_mine_ids ?? []).map(String), ...myIds])];
  const { error } = await supabase.from('messenger_ai_actions').update({ not_mine_ids: next }).eq('id', actionId);
  if (error) throw error;
}
