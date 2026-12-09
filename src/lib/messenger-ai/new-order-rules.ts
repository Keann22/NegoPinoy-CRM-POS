/**
 * Pure (zero-DB) rules for Phase 2 New Orders:
 * - Add-to-existing vs Create-new-order default decision
 * - Confirmed order details check for Urgent Pop-up
 * - Best-effort phone/name/address extraction from chat excerpt
 */
import { extractPhones } from '@/lib/messenger-ai/card-guard-rules';
import type { MessengerAiAction, OrderEditItemChange } from '@/types';

export interface AddOrNewOrderOption {
  id: string;
  shortId: string;
  status: string;
  paymentMethod: string;
  isPrinted?: boolean;
}

export interface AddOrNewDecision {
  defaultMode: 'add' | 'new';
  targetOrderId: string | null;
  targetShortId: string | null;
  canAddToOrderId: string | null;
  canAddShortId: string | null;
  reprintWarning: boolean;
  reason: string;
}

const CLOSED_STATUSES = new Set(['Cancelled', 'Returned']);
const UNPICKED_STATUSES = new Set(['Processing', 'Pending Payment', 'Waiting for Stock', 'On-Hold']);
const PICKED_STATUSES = new Set(['Picked', 'Picked (with issue)']);
const PACKED_OR_LATER_STATUSES = new Set([
  'Photo',
  'Packed',
  'For Shipping',
  'For Pick-up',
  'Shipped',
  'Delivered',
  'Completed',
  'Payment Received (COD)',
]);

/**
 * Decides whether a new-order chat should default to adding to an existing open order or creating a new one:
 * - Open Lay-away / Installment → New order
 * - Unpicked & unprinted COD → Add to that order (opens Edit Order pre-filled)
 * - Picked / printed COD (not yet Photo/Packed) → New order, with optional "Add to #…" (reprint warning)
 * - Packed or later → New order only
 */
export function decideAddOrNew(openOrders: AddOrNewOrderOption[]): AddOrNewDecision {
  const active = openOrders.filter((o) => !CLOSED_STATUSES.has(o.status));
  const codOrders = active.filter((o) => o.paymentMethod === 'COD');

  const unpickedCod = codOrders.find((o) => UNPICKED_STATUSES.has(o.status) && !o.isPrinted);
  if (unpickedCod) {
    return {
      defaultMode: 'add',
      targetOrderId: unpickedCod.id,
      targetShortId: unpickedCod.shortId,
      canAddToOrderId: unpickedCod.id,
      canAddShortId: unpickedCod.shortId,
      reprintWarning: false,
      reason: `Open COD order ${unpickedCod.shortId} is not picked yet`,
    };
  }

  const pickedCod = codOrders.find(
    (o) => !PACKED_OR_LATER_STATUSES.has(o.status) && (PICKED_STATUSES.has(o.status) || Boolean(o.isPrinted))
  );
  if (pickedCod) {
    return {
      defaultMode: 'new',
      targetOrderId: null,
      targetShortId: null,
      canAddToOrderId: pickedCod.id,
      canAddShortId: pickedCod.shortId,
      reprintWarning: true,
      reason: `COD order ${pickedCod.shortId} is already picked/printed (adding triggers reprint)`,
    };
  }

  return {
    defaultMode: 'new',
    targetOrderId: null,
    targetShortId: null,
    canAddToOrderId: null,
    canAddShortId: null,
    reprintWarning: false,
    reason: active.some((o) => o.paymentMethod === 'Lay-away' || o.paymentMethod === 'Installment')
      ? 'Open Lay-away / Installment orders start a new order'
      : 'No unpicked COD order to add to',
  };
}

const ADDRESS_HINT_RE =
  /\b(?:brgy\.?|barangay|purok|sitio|blk\.?|block|lot|st\.?|street|subd\.?|subdivision|village|zone|phase|ave\.?|avenue|rd\.?|road|city|province|municipality|metro\s+manila|quezon|cavite|laguna|cebu|davao|bulacan|rizal|pampanga|batangas|iloilo|negros|pangasinan|tarlac|zambales)\b/i;
const ZIP_RE = /\b\d{4}\b/;
const CONFIRM_RE =
  /\b(?:confirm|confirmed|cge|sige|sge|kuha|mine|order|go\s+na|cod|lay-?away|installment|hulugan|padala|ship|deliver|pa-?process|proceed)\b/i;

export function hasAddressSignal(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (ADDRESS_HINT_RE.test(clean)) return true;
  if (clean.split(',').filter((s) => s.trim().length >= 3).length >= 3) return true;
  return ZIP_RE.test(clean) && clean.length >= 20;
}

/**
 * Urgent when the chat has name, phone, and address AND the customer confirmed (or 80%+ AI confidence).
 */
export function hasConfirmedOrderDetails(
  action: Pick<MessengerAiAction, 'chatExcerpt' | 'customerName' | 'confidence'>
): boolean {
  const text = String(action.chatExcerpt || '');
  const phones = extractPhones(text);
  if (phones.length === 0) return false;
  if (!hasAddressSignal(text)) return false;
  const hasName =
    Boolean(action.customerName && action.customerName.trim().length >= 2) ||
    /\b(?:name|pangalan)\s*[:\-]\s*[a-z]{2,}/i.test(text);
  if (!hasName) return false;
  return CONFIRM_RE.test(text) || Number(action.confidence || 0) >= 0.8;
}

export function extractChatShippingDetails(
  text: string,
  fallbackName: string | null
): { phone: string | null; name: string | null; address: string | null } {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const phones = extractPhones(text);
  const phone = phones[0] ? `0${phones[0]}` : null;

  let name = fallbackName?.trim() || null;
  for (const line of lines) {
    const m = line.match(/^(?:name|full\s*name|pangalan|receiver)\s*[:\-]\s*(.+)$/i);
    if (m && m[1].trim().length >= 2) {
      name = m[1].trim();
      break;
    }
  }

  let address: string | null = null;
  for (const line of lines) {
    const m = line.match(/^(?:address|delivery\s*address|shipping\s*address|loc|location)\s*[:\-]\s*(.+)$/i);
    if (m && m[1].trim().length >= 6) {
      address = m[1].trim();
      break;
    }
  }
  if (!address) {
    const addrLine = lines.find((l) => hasAddressSignal(l) && l.length >= 12);
    if (addrLine) address = addrLine.replace(/^(?:address|loc)\s*[:\-]\s*/i, '').trim();
  }

  return { phone, name, address };
}

/**
 * Computes the item-level delta between `originalItems` and `savedItems` so Edit Order
 * form saves grade the AI only on what changed, not on the whole order's existing items.
 */
export function computeOrderEditDelta(
  originalItems: Array<{ productId: string; productName: string; quantity: number }>,
  savedItems: Array<{ productId: string; productName: string; quantity: number; sellingPriceAtSale?: number }>,
  proposedItems?: OrderEditItemChange[]
): OrderEditItemChange[] {
  const origById = new Map<string, { productName: string; quantity: number }>();
  for (const o of originalItems) {
    if (!o.productId) continue;
    const prev = origById.get(o.productId);
    origById.set(o.productId, {
      productName: o.productName,
      quantity: (prev?.quantity ?? 0) + Number(o.quantity || 0),
    });
  }

  const savedById = new Map<string, { productName: string; quantity: number; unitPrice?: number }>();
  for (const s of savedItems) {
    if (!s.productId) continue;
    const prev = savedById.get(s.productId);
    savedById.set(s.productId, {
      productName: s.productName,
      quantity: (prev?.quantity ?? 0) + Number(s.quantity || 0),
      unitPrice: s.sellingPriceAtSale,
    });
  }

  const added: OrderEditItemChange[] = [];
  const removed: OrderEditItemChange[] = [];
  const changed: OrderEditItemChange[] = [];

  for (const [pid, s] of savedById) {
    const orig = origById.get(pid);
    if (!orig) {
      added.push({ op: 'add', productId: pid, productName: s.productName, quantity: s.quantity, unitPrice: s.unitPrice });
    } else if (s.quantity !== orig.quantity) {
      const deltaQty = s.quantity - orig.quantity;
      const aiHadAdd = deltaQty > 0 && proposedItems?.some((p) => p.op === 'add' && p.productId === pid && p.quantity === deltaQty);
      changed.push(
        aiHadAdd
          ? { op: 'add', productId: pid, productName: s.productName, quantity: deltaQty, unitPrice: s.unitPrice }
          : { op: 'set_qty', productId: pid, productName: s.productName, quantity: s.quantity, unitPrice: s.unitPrice }
      );
    }
  }

  for (const [pid, o] of origById) {
    if (!savedById.has(pid)) {
      removed.push({ op: 'remove', productId: pid, productName: o.productName, quantity: o.quantity });
    }
  }

  if (added.length === 1 && removed.length === 1 && proposedItems?.some((p) => p.op === 'swap')) {
    return [
      {
        op: 'swap',
        productId: added[0].productId,
        productName: added[0].productName,
        replaceProductId: removed[0].productId,
        replaceProductName: removed[0].productName,
        quantity: added[0].quantity,
        unitPrice: added[0].unitPrice,
      },
      ...changed,
    ];
  }

  return [...added, ...changed, ...removed];
}
