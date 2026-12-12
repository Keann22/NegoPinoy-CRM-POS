import type { ReadyToPickOrder } from '@/types/ready-to-pick.types';

export type ReadyToPickPriorityLayer = 0 | 1 | 2 | 3;

export const READY_TO_PICK_LAYER_LABELS: Record<ReadyToPickPriorityLayer, string> = {
  0: 'Send today — 2 PM pickup',
  1: 'Urgent / OK to ship',
  2: 'Fully paid',
  3: 'Others (COD, installment, 90%+ lay-away)',
};

export type ReadyToPickPriorityFields = Pick<
  ReadyToPickOrder,
  'id' | 'orderDate' | 'sendToday' | 'urgent' | 'okToShip' | 'isPaid'
>;

/** Priority tier for picking display: Send today -> Urgent/OK to ship -> Fully paid -> Others. */
export function readyToPickLayerOf(
  o: Pick<ReadyToPickOrder, 'sendToday' | 'urgent' | 'okToShip' | 'isPaid'>
): ReadyToPickPriorityLayer {
  if (o.sendToday) return 0;
  if (o.urgent || o.okToShip) return 1;
  if (o.isPaid) return 2;
  return 3;
}

/** True when an order has any active priority signal (Send today, Urgent, or OK to ship). */
export function isPriorityPickOrder(
  o: Pick<ReadyToPickOrder, 'sendToday' | 'urgent' | 'okToShip'>
): boolean {
  return Boolean(o.sendToday || o.urgent || o.okToShip);
}

/** True when an order is marked Send today or Urgent (rush badge). */
export function isRushPickOrder(o: Pick<ReadyToPickOrder, 'sendToday' | 'urgent'>): boolean {
  return Boolean(o.sendToday || o.urgent);
}

/**
 * Display sort order for Ready to Pick (shelf allocation itself stays strictly paid-first, oldest-first).
 * Order: layer -> urgent before okToShip-only (layer 1) -> paid first (layers 0-1) -> oldest orderDate -> id.
 */
export function compareReadyToPickPriority(
  a: ReadyToPickPriorityFields,
  b: ReadyToPickPriorityFields
): number {
  const layerA = readyToPickLayerOf(a);
  const layerB = readyToPickLayerOf(b);
  if (layerA !== layerB) return layerA - layerB;

  if (layerA === 1) {
    const urgA = Boolean(a.urgent);
    const urgB = Boolean(b.urgent);
    if (urgA !== urgB) return urgA ? -1 : 1;
  }

  if (layerA <= 1 && a.isPaid !== b.isPaid) {
    return a.isPaid ? -1 : 1;
  }

  const byDate = a.orderDate.localeCompare(b.orderDate);
  return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
}
