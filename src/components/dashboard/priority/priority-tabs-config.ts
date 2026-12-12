import type { PriorityGroup } from '@/lib/priority/priority-rules';

export type PriorityTab = PriorityGroup | 'to_follow' | 'returns';

export const VALID_PRIORITY_TABS: readonly PriorityTab[] = [
  'send_today',
  'ready_to_pick',
  'ready',
  'waiting',
  'prep',
  'stale',
  'hold',
  'to_follow',
  'returns',
];

export function isValidPriorityTab(value: string | null): value is PriorityTab {
  return value !== null && (VALID_PRIORITY_TABS as readonly string[]).includes(value);
}

export const RETURNS_HINT =
  'Customer returns waiting on someone: owners decide, the warehouse checks parcels, replacements and refunds get done. Tap one to open the Returns page.';
export const TO_FOLLOW_HINT =
  'Items customers are still owed from an earlier order. Add them when the customer orders again (the New Order form reminds you).';

export const STATUS_ORDER = [
  'Processing',
  'Pending Payment',
  'Waiting for Stock',
  'Picked',
  'Picked (with issue)',
  'Photo',
  'Packed',
  'For Shipping',
  'On-Hold',
];

export const PRIORITY_GROUPS: { key: PriorityGroup; label: string; hint: string }[] = [
  {
    key: 'send_today',
    label: 'Send today',
    hint: "Must be booked for the 2 PM pickup (done = moved to For Pick-up by the SPX upload). If one can't go, tap \"Can't send today\" so sales knows why.",
  },
  {
    key: 'ready_to_pick',
    label: 'Ready to pick',
    hint: 'Picked (with issue) and Processing orders with stock on the shelf — sorted Send today & Urgent first, then paid, then oldest. Pick Now or reprint forms here.',
  },
  {
    key: 'ready',
    label: 'Ready to pack',
    hint: 'Already picked (Picked, Photo, Packed, For Shipping) and paid (or COD / installment) — pack and book with courier.',
  },
  {
    key: 'waiting',
    label: 'Waiting for items',
    hint: 'Something is OS or not on the shelf. The owner shows who has to move next: sales decides, the buyer buys, or it is on the way.',
  },
  {
    key: 'prep',
    label: 'Prep now',
    hint: 'Lay-aways 80%+ paid. Check stock now so nothing is missing when the last payment comes in.',
  },
  {
    key: 'stale',
    label: 'No activity 30d+',
    hint: 'Nobody has touched these in 30+ days. Sales: confirm with the customer if we still send it, or cancel the order.',
  },
  {
    key: 'hold',
    label: 'On hold',
    hint: 'Customer asked to wait, the order is On-Hold, or it is packed but sales marked it not for shipping yet (Packed Orders → Waiting to be Shipped, or marked for bus). Dated holds come back on their date; not-for-shipping ones leave when the order is verified for shipping.',
  },
];
