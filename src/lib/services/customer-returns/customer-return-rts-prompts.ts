import type { SupabaseClient } from '@supabase/supabase-js';
import type { RtsDecisionPrompt } from '@/types/customer-returns.types';
import { hasRecentDelegatedTask, type DelegatedTaskCheckRow } from '@/lib/shipping/ship-hold-rules';
import { loadRecentOpenTasksForOrders, loadSalesUserIds } from '@/lib/services/shipping/pick-skip-service';
import { isEscalated, isHoldActive } from './customer-return-service';
import { pieceLabel } from './customer-return-parts';
import { isSupersededWholeOrderRts } from './customer-return-rts';

const HOUR_MS = 3600 * 1000;
const ALL_SALES_AFTER_HOURS = 2;

export interface RtsPromptCandidate {
  prompt: RtsDecisionPrompt;
  mine: boolean;
}

/**
 * Hides owner-escalated RTS pop-up cards when an open regular task has been
 * delegated to a Sales Agent within the last 3 days, while keeping the card
 * visible to Sales agents and to the assigned agent.
 */
export function filterDelegatedRtsPrompts(
  candidates: RtsPromptCandidate[],
  caller: { id?: string; isManagement: boolean },
  recentTasks: DelegatedTaskCheckRow[],
  nowMs: number,
  salesUserIds?: ReadonlySet<string>,
): RtsDecisionPrompt[] {
  return candidates
    .filter((c) => {
      if (!caller.isManagement || c.mine) return true;
      if (!c.prompt.escalated) return true;
      return !hasRecentDelegatedTask([c.prompt.orderId], recentTasks, caller.id, nowMs, salesUserIds);
    })
    .map((c) => c.prompt);
}

/**
 * Courier returns waiting on this person's resend / cancel answer (pop-up).
 * Assigned agent sees them immediately, all Sales after 2h, and owners after 3d
 * (unless an open regular task was recently delegated to a Sales Agent).
 */
export async function listRtsPrompts(
  supabase: SupabaseClient,
  caller: { id?: string; name: string; isManagement: boolean; isSales: boolean },
): Promise<RtsDecisionPrompt[]> {
  const { data, error } = await supabase
    .from('customer_returns')
    .select('*, customer_return_items(product_name, qty), orders!customer_returns_order_id_fkey(status, sales_person_name, customers(full_name, assigned_agent_name))')
    .eq('status', 'open').eq('source', 'rts').is('decided_at', null);
  if (error) throw error;
  const now = Date.now();
  const me = caller.name.trim().toLowerCase();

  const candidates: RtsPromptCandidate[] = [];
  for (const r of data || []) {
    if (isHoldActive(r, now)) continue;
    if (isSupersededWholeOrderRts(r, r.orders?.status)) continue;
    if (r.ask_again_at && new Date(r.ask_again_at).getTime() > now) continue;

    const agent = String(r.orders?.customers?.assigned_agent_name || r.orders?.sales_person_name || '').trim().toLowerCase();
    const mine = !!agent && agent === me;
    const askedAt = new Date(r.created_at).getTime();
    const escalated = isEscalated(r, now);
    const visible = mine
      || (caller.isSales && now - askedAt >= ALL_SALES_AFTER_HOURS * HOUR_MS)
      || (caller.isManagement && escalated);
    if (!visible) continue;

    candidates.push({
      mine,
      prompt: {
        id: r.id,
        caseNo: Number(r.case_no),
        orderId: r.order_id,
        customerName: r.orders?.customers?.full_name || 'Customer',
        salesPersonName: r.orders?.customers?.assigned_agent_name || r.orders?.sales_person_name || null,
        items: (r.customer_return_items || []).map((i: any) => `${i.qty}× ${pieceLabel(i)}`).join(', '),
        loggedAt: r.arrived_at || r.created_at,
        arrived: !!r.arrived_at,
        waitingCustomerAt: r.waiting_customer_at,
        escalated,
        partial: !!r.partial,
        boxNames: r.box_names || null,
      },
    });
  }

  const escalatedOrderIds = caller.isManagement
    ? candidates.filter((c) => !c.mine && c.prompt.escalated).map((c) => c.prompt.orderId)
    : [];
  const [recentTasks, salesUserIds] = escalatedOrderIds.length > 0
    ? await Promise.all([
        loadRecentOpenTasksForOrders(supabase, escalatedOrderIds, now),
        loadSalesUserIds(supabase),
      ])
    : [[], undefined];

  return filterDelegatedRtsPrompts(candidates, caller, recentTasks, now, salesUserIds);
}
