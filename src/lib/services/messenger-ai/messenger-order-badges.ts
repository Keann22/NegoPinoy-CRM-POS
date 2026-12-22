import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessengerAiAction, MessengerAiActionType } from '@/types';
import { toAction } from './messenger-copilot-queries';

export interface BadgeCaller {
  id: string;
  isManagement: boolean;
  isSales?: boolean;
}

export interface OrderCopilotBadge {
  actionId: string;
  actionType: MessengerAiActionType;
  status: 'pending_confirm' | 'auto_applied_pending_check';
  label: string;
  amount?: number;
  paymentMethod?: string;
  createdAt: string;
}

const BADGE_PRIORITY: Record<string, number> = {
  payment_proof: 1,
  order_cancel: 2,
  order_hold_or_reschedule: 3,
  order_edit_items: 4,
  damage_or_complaint: 5,
  bus_shipping_request: 6,
  delivery_or_order_note: 7,
  payment_promise: 8,
  waiting_prompt_reply: 9,
};

function formatBadgeLabel(action: MessengerAiAction): { label: string; amount?: number; paymentMethod?: string } {
  const p = action.proposedPayload;
  if (action.actionType === 'payment_proof' && p.kind === 'payment_proof') {
    const amt = Math.round(Number(p.totalAmount || 0));
    const amtStr = amt > 0 ? `₱${amt.toLocaleString('en-PH')}` : 'Payment';
    if (action.status === 'auto_applied_pending_check') {
      return { label: `AI Auto-Logged: ${amtStr}`, amount: p.totalAmount, paymentMethod: p.paymentMethod };
    }
    return { label: `AI: ${amtStr} ${p.paymentMethod}`, amount: p.totalAmount, paymentMethod: p.paymentMethod };
  }
  switch (action.actionType) {
    case 'order_hold_or_reschedule':
      return { label: 'AI: Hold' };
    case 'order_cancel':
      return { label: 'AI: Cancel' };
    case 'order_edit_items':
      return { label: 'AI: Edit' };
    case 'delivery_or_order_note':
      return { label: 'AI: Note' };
    case 'damage_or_complaint':
      return { label: 'AI: Issue' };
    case 'bus_shipping_request':
      return { label: 'AI: Bus' };
    case 'payment_promise':
      return { label: 'AI: Promise' };
    default:
      return { label: 'AI: Check' };
  }
}

function collectOrderIdsForAction(action: MessengerAiAction): string[] {
  const ids = new Set<string>();
  if (action.orderId) ids.add(action.orderId);
  const p = action.proposedPayload;
  if (p.orderId) ids.add(p.orderId);
  if (p.kind === 'payment_proof') {
    for (const s of p.shares || []) {
      if (s.orderId) ids.add(s.orderId);
    }
  } else if (p.kind === 'bus_shipping_request') {
    for (const id of p.orderIds || []) {
      if (id) ids.add(id);
    }
  } else if (p.kind === 'order_hold_or_reschedule') {
    for (const id of p.withOrderIds || []) {
      if (id) ids.add(id);
    }
  }
  return Array.from(ids);
}

/**
 * Pure mapper turning open Copilot cards into prioritized per-order badges for `/dashboard/orders`.
 */
export function buildOrderActionBadges(actions: MessengerAiAction[]): {
  badgesByOrderId: Record<string, OrderCopilotBadge[]>;
  allPendingOrderIds: string[];
} {
  const badgesByOrderId: Record<string, OrderCopilotBadge[]> = {};
  const seenByOrder = new Map<string, Set<string>>();

  for (const action of actions) {
    if (action.actionType === 'chatbot_escalation') continue;
    if (action.status !== 'pending_confirm' && action.status !== 'auto_applied_pending_check') continue;

    const orderIds = collectOrderIdsForAction(action);
    if (orderIds.length === 0) continue;
    const { label, amount, paymentMethod } = formatBadgeLabel(action);

    for (const orderId of orderIds) {
      let seen = seenByOrder.get(orderId);
      if (!seen) {
        seen = new Set<string>();
        seenByOrder.set(orderId, seen);
      }
      if (seen.has(action.id)) continue;
      seen.add(action.id);

      const list = badgesByOrderId[orderId] ?? [];
      list.push({
        actionId: action.id,
        actionType: action.actionType,
        status: action.status,
        label,
        amount,
        paymentMethod,
        createdAt: action.createdAt,
      });
      badgesByOrderId[orderId] = list;
    }
  }

  for (const orderId of Object.keys(badgesByOrderId)) {
    badgesByOrderId[orderId].sort((a, b) => {
      const pa = BADGE_PRIORITY[a.actionType] ?? 99;
      const pb = BADGE_PRIORITY[b.actionType] ?? 99;
      if (pa !== pb) return pa - pb;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
  }

  return {
    badgesByOrderId,
    allPendingOrderIds: Object.keys(badgesByOrderId),
  };
}

function isActionVisibleToCaller(action: MessengerAiAction, caller: BadgeCaller): boolean {
  if (caller.isManagement) return true;
  if (!caller.isSales) return false;
  if (action.assigneeIds.length === 0) return true;
  return action.assigneeIds.includes(caller.id);
}

/**
 * Loads compact open Copilot badges for `/dashboard/orders` respecting Sales ownership.
 */
export async function listOrderActionBadges(
  supabase: SupabaseClient,
  caller: BadgeCaller
): Promise<{ badgesByOrderId: Record<string, OrderCopilotBadge[]>; allPendingOrderIds: string[] }> {
  if (!caller.isManagement && !caller.isSales) {
    return { badgesByOrderId: {}, allPendingOrderIds: [] };
  }

  const { data, error } = await supabase
    .from('messenger_ai_actions')
    .select('*')
    .in('status', ['pending_confirm', 'auto_applied_pending_check'])
    .neq('action_type', 'chatbot_escalation')
    .order('created_at', { ascending: false })
    .limit(200);

  if (error || !data) {
    return { badgesByOrderId: {}, allPendingOrderIds: [] };
  }

  const visible = data
    .map((r) => toAction(r as Record<string, unknown>))
    .filter((a) => isActionVisibleToCaller(a, caller));

  return buildOrderActionBadges(visible);
}

/**
 * Lists Phase 2 `auto_applied_pending_check` payment_proof cards for one order.
 */
export async function listOrderAutoAppliedPayments(
  supabase: SupabaseClient,
  caller: BadgeCaller,
  orderId: string
): Promise<MessengerAiAction[]> {
  if (!caller.isManagement && !caller.isSales) return [];
  const { data, error } = await supabase
    .from('messenger_ai_actions')
    .select('*')
    .eq('action_type', 'payment_proof')
    .eq('status', 'auto_applied_pending_check')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false })
    .limit(10);

  if (error || !data) return [];
  return data
    .map((r) => toAction(r as Record<string, unknown>))
    .filter((a) => isActionVisibleToCaller(a, caller));
}
