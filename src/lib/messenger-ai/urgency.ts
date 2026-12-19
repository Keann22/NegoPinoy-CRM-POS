/**
 * urgency.ts — which Messenger AI Copilot cards may interrupt Sales with the Urgent Pop-up.
 * Pure (no DB, no LLM): used by the server queue filter, the pop-up, the badge and the cards.
 * Rules are owner-confirmed (2026-12-04, handover D5/D6); there is no time-based expiry.
 */
import { hasConfirmedOrderDetails } from '@/lib/messenger-ai/new-order-rules';
import type { CopilotActionPayload, CopilotOpenOrderOption, MessengerAiAction, MessengerAiActionType } from '@/types';

export type CopilotQueueFilterKey = 'all' | 'urgent' | 'escalations' | 'payments' | 'new_orders' | 'edits' | 'holds' | 'cancels' | 'promises' | 'other';

/** Maps an action card to its rollout rule row (`order_create` for new orders, else `actionType`). */
export function ruleTypeForAction(
  action: Pick<MessengerAiAction, 'actionType' | 'orderId'> & { proposedPayload?: CopilotActionPayload | null }
): MessengerAiActionType {
  if (
    action.actionType === 'order_edit_items' &&
    action.proposedPayload?.kind === 'order_edit_items' &&
    (Boolean(action.proposedPayload.createNewOrder) || (!action.proposedPayload.orderId && !action.orderId))
  ) {
    return 'order_create';
  }
  return action.actionType;
}

/** Maps an action type to its queue filter chip (keeps future payment promises out of Payments). */
export function queueFilterKeyOf(actionType: MessengerAiActionType): Exclude<CopilotQueueFilterKey, 'all' | 'urgent'> {
  if (actionType === 'chatbot_escalation') return 'escalations';
  if (actionType === 'payment_proof') return 'payments';
  if (actionType === 'payment_promise') return 'promises';
  if (actionType === 'order_create') return 'new_orders';
  if (actionType === 'order_edit_items') return 'edits';
  if (actionType === 'order_hold_or_reschedule' || actionType === 'bus_shipping_request') return 'holds';
  if (actionType === 'order_cancel') return 'cancels';
  return 'other';
}

export interface CopilotUrgency {
  isUrgent: boolean;
  /** Higher = shown first (pop-up, AI Checks, Tasks). */
  priority: number;
  reason: string | null;
}

/** Order statuses where a change must reach the warehouse before booking. */
export const PHOTO_PACKED_STATUSES = ['Photo', 'Packed', 'For Shipping'];
/** Order statuses where a cancel means pieces must go back on the shelf. */
export const CANCEL_RISK_STATUSES = ['Picked', 'Photo', 'Packed', 'For Shipping'];

/** Action types that can ever be urgent; the rest are checklist-only. */
export const URGENT_ELIGIBLE_TYPES: ReadonlySet<MessengerAiActionType> = new Set<MessengerAiActionType>([
  'payment_proof',
  'order_cancel',
  'order_create',
  'order_edit_items',
  'order_hold_or_reschedule',
  'damage_or_complaint',
]);

export function isActionUrgentEligibleType(actionType: MessengerAiActionType): boolean {
  return URGENT_ELIGIBLE_TYPES.has(actionType);
}

/** One-line rule shown under each rule on Accuracy & Rollout Rules. */
export const URGENCY_RULE_HINTS: Record<MessengerAiActionType, string> = {
  payment_proof: 'Urgent when the receiver check fails, or an amount was read at 75%+ confidence.',
  order_cancel: 'Urgent when the order is picked/packed/printed, or the AI is 85%+ sure.',
  order_create: 'Urgent when the chat has name, phone, address and customer confirmation.',
  order_edit_items: 'Urgent on Photo/Packed/For Shipping or printed orders.',
  order_hold_or_reschedule: 'Urgent on Photo/Packed/For Shipping or printed orders (stop it before booking).',
  damage_or_complaint: 'Urgent when the AI is 80%+ sure the customer reported damage or an issue.',
  bus_shipping_request: 'Checklist only (never a pop-up).',
  waiting_prompt_reply: 'Checklist only (never a pop-up).',
  payment_promise: 'Checklist only (never a pop-up).',
  delivery_or_order_note: 'Checklist only (never a pop-up).',
  chatbot_escalation: 'Shows in the Sales Messenger Desk; pops up for the assigned agent after 30 min with no reply.',
};

// Priority bands (D6): receiver warning / risky cancel > payment > new order > hold & edit > damage > other payments.
const P_TOP = 70;
const P_PAYMENT = 60;
const P_NEW_ORDER = 50;
const P_CANCEL = 45;
const P_HOLD_EDIT = 40;
const P_DAMAGE = 30;
const P_PAYMENT_NOT_URGENT = 20;
const P_CANCEL_NOT_URGENT = 10;
const P_NONE = 0;
/** Card Guard checker thinks nothing needs doing: never urgent, listed last. */
const P_CHECKER_NO_ACTION = -10;

/** Orders the card is about: payload.orderId (or the only open order), plus withOrderIds for holds. */
export function targetOrdersOf(action: MessengerAiAction): CopilotOpenOrderOption[] {
  const payload = action.proposedPayload;
  const snapshot = action.openOrdersSnapshot || [];
  if (!payload) return [];
  const ids = new Set<string>();
  const orderId = 'orderId' in payload ? payload.orderId : null;
  if (orderId) ids.add(orderId);
  else if (snapshot.length === 1) ids.add(snapshot[0].id);
  if (payload.kind === 'order_hold_or_reschedule') {
    for (const id of payload.withOrderIds || []) ids.add(id);
  }
  return snapshot.filter((o) => ids.has(o.id));
}

function anyOrderIn(orders: CopilotOpenOrderOption[], statuses: string[]): boolean {
  return orders.some((o) => statuses.includes(o.status) || o.isPrinted === true);
}

const notUrgent = (priority: number): CopilotUrgency => ({ isUrgent: false, priority, reason: null });
const urgent = (priority: number, reason: string): CopilotUrgency => ({ isUrgent: true, priority, reason });

export function evaluateCopilotUrgency(action: MessengerAiAction): CopilotUrgency {
  const payload = action.proposedPayload;
  const conf = Number(action.confidence) || 0;
  if (!payload) return notUrgent(P_NONE);
  if (action.guardVerdict === 'not_an_action') return notUrgent(P_CHECKER_NO_ACTION);

  switch (payload.kind) {
    case 'payment_proof':
      if (payload.receiverVerified === false) return urgent(P_TOP, 'Receiver check warning');
      if (payload.totalAmount > 0 && conf >= 0.75) return urgent(P_PAYMENT, 'Payment proof waiting');
      return notUrgent(P_PAYMENT_NOT_URGENT);
    case 'order_cancel': {
      const waitMatch = String(action.staffNote || '').match(/Waiting for customer reply until\s+(\S+)/i);
      if (waitMatch?.[1] && new Date(waitMatch[1]).getTime() > Date.now()) {
        return notUrgent(P_CANCEL_NOT_URGENT);
      }
      if (anyOrderIn(targetOrdersOf(action), CANCEL_RISK_STATUSES)) return urgent(P_TOP, 'Cancel on picked/packed order');
      if (conf >= 0.85) return urgent(P_CANCEL, 'Customer asked to cancel');
      return notUrgent(P_CANCEL_NOT_URGENT);
    }
    case 'order_edit_items':
      if (payload.createNewOrder || !payload.orderId) {
        return (payload.items || []).length > 0 && hasConfirmedOrderDetails(action)
          ? urgent(P_NEW_ORDER, 'Confirmed order with details')
          : notUrgent(P_NONE);
      }
      return anyOrderIn(targetOrdersOf(action), PHOTO_PACKED_STATUSES)
        ? urgent(P_HOLD_EDIT, 'Order change before shipping')
        : notUrgent(P_NONE);
    case 'order_hold_or_reschedule':
      return anyOrderIn(targetOrdersOf(action), PHOTO_PACKED_STATUSES)
        ? urgent(P_HOLD_EDIT, 'Stop shipment before booking')
        : notUrgent(P_NONE);
    case 'damage_or_complaint':
      return conf >= 0.8 ? urgent(P_DAMAGE, 'Customer reported damage/issue') : notUrgent(P_NONE);
    default:
      return notUrgent(P_NONE);
  }
}

/** Highest priority first, then newest first. */
export function sortByCopilotUrgency(list: MessengerAiAction[]): MessengerAiAction[] {
  const pri = new Map(list.map((a) => [a.id, evaluateCopilotUrgency(a).priority]));
  return [...list].sort((a, b) => {
    const diff = (pri.get(b.id) ?? 0) - (pri.get(a.id) ?? 0);
    return diff !== 0 ? diff : b.createdAt.localeCompare(a.createdAt);
  });
}

/** True when the card directly targets `orderId` or lists it as a split/hold/bus share. */
export function isPrimaryForOrder(a: MessengerAiAction, orderId: string): boolean {
  if (a.orderId === orderId) return true;
  const p = a.proposedPayload;
  if (!p) return false;
  if ('orderId' in p && p.orderId === orderId) return true;
  if (p.kind === 'payment_proof' && p.shares.some((s) => s.orderId === orderId)) return true;
  if (p.kind === 'order_hold_or_reschedule' && (p.withOrderIds || []).includes(orderId)) return true;
  if (p.kind === 'bus_shipping_request' && (p.orderIds || []).includes(orderId)) return true;
  return false;
}

/** True when a payment card for the same customer points at a different order (or none). */
export function isHintForOrder(a: MessengerAiAction, orderId: string, customerId: string | null): boolean {
  if (isPrimaryForOrder(a, orderId) || a.actionType !== 'payment_proof') return false;
  if (customerId && a.customerId === customerId) return true;
  return (a.openOrdersSnapshot || []).some((o) => o.id === orderId);
}
