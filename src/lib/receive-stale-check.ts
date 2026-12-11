/**
 * Receiving guard shared by Pending Incoming and Delivery Slips.
 *
 * The same purchase line can be received from two screens (Pending Incoming,
 * a Delivery Slip) and from several accounts of one person (Jas has three).
 * A screen that was loaded before someone else received the line would add
 * the same pieces to stock again. Each receive can say how many pieces were
 * still left when its screen was loaded (`seenRemainingQty`); if the line has
 * changed since, the whole request is refused before anything is written.
 */

export class ReceiveConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ReceiveConflictError';
  }
}

export function validateReceiveQuantities(
  receives: Array<{
    itemId?: unknown;
    receivedQty?: unknown;
    variantCounts?: Array<{ productId?: unknown; qty?: unknown }>;
  }>,
  unexpectedItems: Array<{ productId?: unknown; receivedQty?: unknown }>,
): string | null {
  for (const r of receives) {
    if (typeof r.itemId !== 'string' || r.itemId.trim().length === 0) {
      return 'Invalid purchase item selected. Refresh the page and try again.';
    }
    const q = Number(r.receivedQty);
    if (!Number.isFinite(q) || !Number.isInteger(q) || q <= 0) {
      return 'Received quantity must be a whole number of at least 1.';
    }
    if (Array.isArray(r.variantCounts)) {
      for (const c of r.variantCounts) {
        if (typeof c.productId !== 'string' || c.productId.trim().length === 0) {
          return 'Invalid variant selected. Refresh the page and try again.';
        }
        const vq = Number(c.qty);
        if (!Number.isFinite(vq) || !Number.isInteger(vq) || vq < 0) {
          return 'Variant quantity must be a whole number of 0 or more.';
        }
      }
    }
  }
  for (const u of unexpectedItems) {
    if (typeof u.productId !== 'string' || u.productId.trim().length === 0) {
      return 'Invalid product selected. Refresh the page and try again.';
    }
    const q = Number(u.receivedQty);
    if (!Number.isFinite(q) || !Number.isInteger(q) || q <= 0) {
      return 'Received quantity must be a whole number of at least 1.';
    }
  }
  return null;
}

export type ReceiveRequestItem = {
  itemId: string;
  receivedQty: number;
  seenRemainingQty?: number | null;
};

export type ReceiveLineState = {
  id: string;
  expected_qty: number | string | null;
  received_qty: number | string | null;
  status: string | null;
  products?: { name?: string | null; variant_name?: string | null } | null;
};

const nameOf = (line: ReceiveLineState | undefined) => {
  const p = line?.products;
  if (!p?.name) return 'an item';
  return p.variant_name && !p.name.includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : p.name;
};

/** Returns an error message for staff, or null when every receive is current. */
export function findStaleReceive(
  receives: ReceiveRequestItem[],
  lines: ReceiveLineState[],
): string | null {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const seen = new Set<string>();

  for (const r of receives) {
    if (seen.has(r.itemId)) return `${nameOf(byId.get(r.itemId))} is listed twice. Refresh the page and try again.`;
    seen.add(r.itemId);

    const line = byId.get(r.itemId);
    if (!line) return 'A purchase line was removed or changed. Refresh the page.';
    if (line.status !== 'pending_receipt') {
      return `${nameOf(line)} was already received. Refresh the page.`;
    }

    if (r.seenRemainingQty == null) continue;
    const left = Math.max(0, (Number(line.expected_qty) || 0) - (Number(line.received_qty) || 0));
    if (left !== Math.round(Number(r.seenRemainingQty))) {
      return `Someone already received some of ${nameOf(line)} (${left} left now, your screen showed ${r.seenRemainingQty}). Refresh the page and enter only what is left.`;
    }
  }
  return null;
}
