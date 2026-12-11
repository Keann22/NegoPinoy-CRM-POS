import type {
  DeliverySlipLine,
  DeliverySlipLineDraft,
  DeliverySlipVariantOption,
  PendingPosReceivePayloadItem,
} from '@/types';

export type ParsedLineReceiveDraft =
  | { kind: 'empty' }
  | { kind: 'error'; message: string }
  | {
      kind: 'valid';
      itemId: string;
      receivedQty: number;
      variantCounts?: { productId: string; qty: number }[];
      discrepancyReason?: string;
      isShort: boolean;
    };

export type BuildReceivesResult =
  | { ok: true; receives: PendingPosReceivePayloadItem[]; lineIds: string[] }
  | { ok: false; error: string };

/**
 * Computes how many pieces are still receivable for a single delivery-slip line,
 * capped by both the line's own remaining expected qty and the linked PO item's
 * remaining qty.
 */
export function computeLineReceivableQty(
  boughtQty: number,
  receivedQty: number,
  poItemRemainingQty: number,
): number {
  const lineRemaining = Math.max(0, (Number(boughtQty) || 0) - (Number(receivedQty) || 0));
  const poiRemaining = Math.max(0, Number(poItemRemainingQty) || 0);
  return Math.max(0, Math.min(lineRemaining, poiRemaining));
}

const WHOLE_NUMBER_RE = /^\d+$/;

function parseNonNegWhole(raw: string | undefined): { empty: true } | { empty: false; value: number } | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { empty: true };
  if (!WHOLE_NUMBER_RE.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 0) return null;
  return { empty: false, value: n };
}

/**
 * Sums positive whole-number counts across the allowed variants for a parent product.
 */
export function sumVariantDraftQty(
  variants: DeliverySlipVariantOption[],
  variantCounts: Record<string, string> | undefined,
): number {
  if (!variantCounts) return 0;
  let total = 0;
  for (const v of variants) {
    const parsed = parseNonNegWhole(variantCounts[v.id]);
    if (parsed && !parsed.empty && parsed.value > 0) total += parsed.value;
  }
  return total;
}

/**
 * Validates and parses a single line's receive draft into a normalized result.
 */
export function parseLineReceiveDraft(
  line: DeliverySlipLine,
  draft: DeliverySlipLineDraft | undefined,
): ParsedLineReceiveDraft {
  const receive = line.receive;
  if (!receive || receive.remainingQty <= 0) {
    return { kind: 'empty' };
  }

  const label = line.matchedProductName || line.description;
  const reason = (draft?.discrepancyReason || '').trim();

  if (receive.variants && receive.variants.length > 0) {
    const variantCounts: { productId: string; qty: number }[] = [];
    for (const v of receive.variants) {
      const parsed = parseNonNegWhole(draft?.variantCounts?.[v.id]);
      if (parsed === null) {
        return {
          kind: 'error',
          message: `Enter whole numbers (0 or more) for: ${label}`,
        };
      }
      if (!parsed.empty && parsed.value > 0) {
        variantCounts.push({ productId: v.id, qty: parsed.value });
      }
    }

    const total = variantCounts.reduce((s, c) => s + c.qty, 0);
    if (total <= 0) {
      return { kind: 'empty' };
    }

    const isShort = total < receive.remainingQty;
    if (isShort && !reason) {
      return {
        kind: 'error',
        message: `Please provide a shortage reason for: ${label}`,
      };
    }

    return {
      kind: 'valid',
      itemId: receive.poItemId,
      receivedQty: total,
      variantCounts,
      discrepancyReason: isShort ? reason : undefined,
      isShort,
    };
  }

  const parsedQty = parseNonNegWhole(draft?.qty);
  if (parsedQty?.empty) {
    return { kind: 'empty' };
  }
  if (parsedQty === null || parsedQty.value < 1) {
    return {
      kind: 'error',
      message: `Enter a whole number of at least 1 for: ${label}`,
    };
  }
  const qty = parsedQty.value;

  const isShort = qty < receive.remainingQty;
  if (isShort && !reason) {
    return {
      kind: 'error',
      message: `Please provide a shortage reason for: ${label}`,
    };
  }

  return {
    kind: 'valid',
    itemId: receive.poItemId,
    receivedQty: qty,
    discrepancyReason: isShort ? reason : undefined,
    isShort,
  };
}

/**
 * Builds the `receives` payload for `POST /api/inventory/receive/pending-pos`.
 * Aggregates entries that share the same `poItemId` (e.g. two receipt lines
 * for the same product merged onto one PO item during OCR processing).
 */
export function buildPendingPosReceivesPayload(
  lines: DeliverySlipLine[],
  drafts: Record<string, DeliverySlipLineDraft>,
): BuildReceivesResult {
  const byPoItem = new Map<
    string,
    {
      itemId: string;
      receivedQty: number;
      seenRemainingQty: number;
      variantMap: Map<string, number>;
      reasons: string[];
    }
  >();
  const lineIds: string[] = [];

  for (const line of lines) {
    const parsed = parseLineReceiveDraft(line, drafts[line.id]);
    if (parsed.kind === 'error') {
      return { ok: false, error: parsed.message };
    }
    if (parsed.kind === 'empty') continue;

    lineIds.push(line.id);
    const existing = byPoItem.get(parsed.itemId) || {
      itemId: parsed.itemId,
      receivedQty: 0,
      seenRemainingQty: line.receive!.poItemRemainingQty,
      variantMap: new Map<string, number>(),
      reasons: [],
    };
    existing.receivedQty += parsed.receivedQty;
    if (parsed.variantCounts) {
      for (const vc of parsed.variantCounts) {
        existing.variantMap.set(vc.productId, (existing.variantMap.get(vc.productId) || 0) + vc.qty);
      }
    }
    if (parsed.discrepancyReason && !existing.reasons.includes(parsed.discrepancyReason)) {
      existing.reasons.push(parsed.discrepancyReason);
    }
    byPoItem.set(parsed.itemId, existing);
  }

  if (byPoItem.size === 0) {
    return { ok: false, error: 'Enter the received quantity for at least one item.' };
  }

  const receives: PendingPosReceivePayloadItem[] = Array.from(byPoItem.values()).map((entry) => {
    const item: PendingPosReceivePayloadItem = {
      itemId: entry.itemId,
      receivedQty: entry.receivedQty,
      seenRemainingQty: entry.seenRemainingQty,
    };
    if (entry.variantMap.size > 0) {
      item.variantCounts = Array.from(entry.variantMap, ([productId, qty]) => ({ productId, qty }));
    }
    if (entry.reasons.length > 0 && entry.receivedQty < entry.seenRemainingQty) {
      item.discrepancyReason = entry.reasons.join('; ');
    }
    return item;
  });

  return { ok: true, receives, lineIds };
}
