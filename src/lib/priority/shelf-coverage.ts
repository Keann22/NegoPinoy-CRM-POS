/**
 * Can the shelf cover the orders that aren't picked yet? (owner, 2026-11-26)
 *
 * Found 2026-11-26: Ready to pack listed 180 orders, but 60 of the 96 not
 * picked yet were missing items on the shelf. An item only counted as missing
 * after a picker reported it OS, so nobody had checked the shelf.
 *
 * The shelf is shared out like the Ready to Pick page: paid orders first, then
 * the oldest. An order only takes pieces when the shelf covers all of it, so an
 * order that's short anyway doesn't keep the last pieces from one that can go.
 * What the shelf can't cover is then matched against purchases on the way
 * (bought, not received yet), in the same order.
 *
 * Picked (with issue) orders are already picked except their OS items, so each
 * OS item is its own unit (owner, 2026-12-04): an item the shelf covers takes
 * its pieces and can be re-picked now, even if another OS item on the order is
 * still out. Found 2026-12-04: 112 of 290 OS items were on the shelf, 59 of
 * them still asking sales to decide.
 */

export interface CoverageOrder {
  id: string;
  /** Paid in full (COD doesn't count): gets the shelf first. */
  paid: boolean;
  orderDate: string;
  /** Pieces needed per product, sets already split into their parts. */
  needs: Map<string, number>;
  /**
   * Picked (with issue): each OS item on its own (key = the OS product, needs =
   * its pieces, sets split). When set, `needs` is ignored.
   */
  units?: CoverageUnit[];
}

export interface CoverageUnit {
  key: string;
  needs: Map<string, number>;
}

export interface ShelfAllocation {
  /** Short items per order; orders the shelf fully covers aren't in the map. */
  short: Map<string, ShelfShortItem[]>;
  /** Units (OS items) the shelf covers, per order with units. */
  coveredUnits: Map<string, string[]>;
}

export interface ShelfShortItem {
  productId: string;
  /** Pieces this order can't get from the shelf. */
  qty: number;
  /** Pieces the shelf has (taken by orders ahead of this one, or not enough). */
  onShelf: number;
  /** A purchase on the way covers the short pieces. */
  incoming: boolean;
}

export function coverageOrderCompare(a: CoverageOrder, b: CoverageOrder): number {
  if (a.paid !== b.paid) return a.paid ? -1 : 1;
  const byDate = a.orderDate.localeCompare(b.orderDate);
  return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
}

/** Short items per order; orders the shelf fully covers aren't in the map. */
export function allocateShelf(
  orders: CoverageOrder[],
  shelfOf: (productId: string) => number,
  incomingOf: (productId: string) => number
): Map<string, ShelfShortItem[]> {
  return allocateShelfUnits(orders, shelfOf, incomingOf).short;
}

/** Shares the shelf out; also says which OS items (units) the shelf covers. */
export function allocateShelfUnits(
  orders: CoverageOrder[],
  shelfOf: (productId: string) => number,
  incomingOf: (productId: string) => number
): ShelfAllocation {
  const shelfLeft = new Map<string, number>();
  const incomingLeft = new Map<string, number>();
  const left = (map: Map<string, number>, id: string, start: (id: string) => number) =>
    map.has(id) ? map.get(id)! : Math.max(0, start(id));

  const short = new Map<string, ShelfShortItem[]>();
  const coveredUnits = new Map<string, string[]>();
  for (const order of [...orders].sort(coverageOrderCompare)) {
    const units = order.units
      ? [...order.units].sort((a, b) => a.key.localeCompare(b.key))
      : [{ key: '', needs: order.needs }];
    const uncovered = new Map<string, number>();
    const coveredKeys: string[] = [];
    for (const unit of units) {
      const needs = Array.from(unit.needs.entries()).filter(([, qty]) => qty > 0);
      if (needs.length === 0) continue;
      if (needs.every(([id, qty]) => left(shelfLeft, id, shelfOf) >= qty)) {
        needs.forEach(([id, qty]) => shelfLeft.set(id, left(shelfLeft, id, shelfOf) - qty));
        if (order.units) coveredKeys.push(unit.key);
      } else {
        needs.forEach(([id, qty]) => uncovered.set(id, (uncovered.get(id) || 0) + qty));
      }
    }
    if (coveredKeys.length) coveredUnits.set(order.id, coveredKeys);
    if (uncovered.size === 0) continue;

    const items: ShelfShortItem[] = [];
    for (const [id, qty] of uncovered) {
      const onShelf = left(shelfLeft, id, shelfOf);
      if (onShelf >= qty) continue;
      const missing = qty - onShelf;
      const coming = left(incomingLeft, id, incomingOf);
      const incoming = coming >= missing;
      if (incoming) incomingLeft.set(id, coming - missing);
      items.push({ productId: id, qty: missing, onShelf, incoming });
    }
    if (items.length) short.set(order.id, items);
  }
  return { short, coveredUnits };
}
