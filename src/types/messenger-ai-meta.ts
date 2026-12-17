import type { MessengerAiActionType, MessengerAiErrorCategory } from './messenger-ai.types';

export const ACTION_TYPE_META: Record<
  MessengerAiActionType,
  { label: string; shortLabel: string; badgeClass: string; description: string }
> = {
  order_create: {
    label: 'New Order',
    shortLabel: 'New Order',
    badgeClass: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
    description: 'Create a new order from a confirmed Messenger chat.',
  },
  order_edit_items: {
    label: 'Order Edit',
    shortLabel: 'Edit Order',
    badgeClass: 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25',
    description: 'Add, remove, or swap items on an existing order.',
  },
  order_hold_or_reschedule: {
    label: 'Hold / Reschedule',
    shortLabel: 'Ship Hold',
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
    description: 'Hold shipping, wait for payday, or combine orders.',
  },
  order_cancel: {
    label: 'Cancel Order',
    shortLabel: 'Cancel',
    badgeClass: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
    description: 'Cancel an open order (triggers put-back if picked).',
  },
  payment_proof: {
    label: 'Payment Proof (GCash/Bank)',
    shortLabel: 'Payment',
    badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    description: 'Reads payment receipt & pre-fills single or split order shares.',
  },
  payment_promise: {
    label: 'Payment Promise',
    shortLabel: 'Promise',
    badgeClass: 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/25',
    description: 'Sets follow-up reminder & due date when customer promises a date.',
  },
  bus_shipping_request: {
    label: 'Bus Shipping',
    shortLabel: 'Bus Ship',
    badgeClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25',
    description: 'Mark open orders for bus terminal delivery.',
  },
  damage_or_complaint: {
    label: 'Damage / Complaint',
    shortLabel: 'Complaint',
    badgeClass: 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25',
    description: 'Pre-fill a Customer Return / Damage case.',
  },
  waiting_prompt_reply: {
    label: 'Waiting Prompt Reply',
    shortLabel: 'Reply',
    badgeClass: 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25',
    description: 'Pre-select customer answer on RTS / Supplier / Hold.',
  },
  delivery_or_order_note: {
    label: 'Delivery / Order Note',
    shortLabel: 'Note',
    badgeClass: 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25',
    description: 'Append delivery or receiver note.',
  },
  chatbot_escalation: {
    label: 'Needs Sales Reply',
    shortLabel: 'Needs Reply',
    badgeClass: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
    description: 'Customer question the chatbot escalated to sales for a human reply.',
  },
};

export const ERROR_CATEGORY_META: Record<MessengerAiErrorCategory, { label: string; hint: string }> = {
  inquiry_only: { label: 'Only asking', hint: 'Customer was only asking, not confirming an order or change.' },
  wrong_variant: { label: 'Wrong item / color', hint: 'Wrong product or color/size variant picked.' },
  wrong_order: { label: 'Wrong order', hint: 'Picked the wrong open order (or should be a new order).' },
  wrong_amount: { label: 'Wrong amount', hint: 'Amount, ref #, or order split was wrong.' },
  already_done: { label: 'I already did it', hint: 'Sales already updated this manually.' },
  other: { label: 'Other', hint: 'Other mistake (explain in note).' },
};

/** Reasons on "Done — Why was the AI wrong?" ("already done and AI was right" is Done — AI is right now). */
export const REJECT_DIALOG_CATEGORIES = (
  Object.entries(ERROR_CATEGORY_META) as [MessengerAiErrorCategory, { label: string; hint: string }][]
).filter(([key]) => key !== 'already_done');

/** Fields an Edit can change (computePayloadDiff) that aren't also a "wrong" reason. */
const DIFF_FIELD_LABELS: Record<string, string> = {
  wrong_qty: 'Wrong quantity',
  wrong_date: 'Wrong date',
  wrong_action_type: 'Wrong action',
};

/** Readable label for a mistake reason or an edited-field key (e.g. "wrong_order" → "Wrong order"). */
export function copilotMistakeLabel(key: string): string {
  return (
    ERROR_CATEGORY_META[key as MessengerAiErrorCategory]?.label ??
    DIFF_FIELD_LABELS[key] ??
    key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
  );
}

/** "Already handled" on a Copilot card: closes it with no lesson (done outside Copilot). */
export const HANDLED_REASONS = {
  already_logged: 'Already logged',
  no_order_yet: 'No order yet',
  done_myself: 'I did it myself',
  replied_to_customer: 'Replied to customer',
  just_a_question: 'Just a question / nothing to do',
  // Handoff cards only (bot first, owner 2026-12-17): who answers the customer next.
  handed_back_to_bot: 'Bot can continue',
  agent_keeps_chat: 'Agent keeps the chat',
} as const;
export type HandledReason = keyof typeof HANDLED_REASONS;
