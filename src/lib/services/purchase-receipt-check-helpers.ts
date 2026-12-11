import type {
  SnapReceiptCheckSummary,
  SnapReceiptCounterCheckLine,
  SnapReceiptLineCheckStatus,
  SnapReceiptLineRawStatus,
  SnapReceiptOtherPoHint,
  SnapReceiptOverallStatus,
  SnapReceiptReceiveEvent,
  SnapReceiptVariantSplit,
} from '@/types';

export type ProdRef = {
  id: string;
  name: string | null;
  variant_name: string | null;
  parent_id?: string | null;
};

export type RawReceiptLineRow = {
  id: string;
  photo_id: string | null;
  created_at: string;
  raw_text: string | null;
  description: string | null;
  code: string | null;
  qty: number | string;
  unit_cost: number | string;
  status: string;
  product_id: string | null;
  po_id: string | null;
  matched_by: string | null;
  resolved_by_name: string | null;
  resolved_at: string | null;
  products: ProdRef | null;
};

export type RawPoItemRow = {
  id: string;
  po_id: string;
  product_id: string;
  expected_qty: number | string | null;
  received_qty: number | string | null;
  unit_cost: number | string | null;
  status: string | null;
  products: ProdRef | null;
};

export type RawMovementRow = {
  id: string;
  product_id: string;
  po_item_id: string | null;
  quantity_change: number | string | null;
  timestamp: string;
  performed_by_name: string | null;
  reason: string | null;
};

export const formatProductName = (p: ProdRef | null | undefined): string | null => {
  if (!p?.name) return null;
  if (p.variant_name && !p.name.includes(p.variant_name)) {
    return `${p.name} [${p.variant_name}]`;
  }
  return p.name;
};

export const chunkArray = <T,>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

const isShortDeliveryReason = (reason: string | null): boolean =>
  typeof reason === 'string' && reason.startsWith('Short delivery');

function classifyQtyStatus(
  boughtQty: number,
  receivedQty: number,
  closedShort = false,
): SnapReceiptLineCheckStatus {
  if (receivedQty === 0) return closedShort && boughtQty > 0 ? 'short' : 'pending';
  if (receivedQty < boughtQty) return 'short';
  if (receivedQty > boughtQty) return 'over';
  return 'matched';
}

export function summarizeLines(
  lines: SnapReceiptCounterCheckLine[],
  checkedAt: string | null,
): SnapReceiptCheckSummary {
  let exactMatch = 0;
  let shortCount = 0;
  let overCount = 0;
  let pending = 0;
  let unmatched = 0;
  let notInList = 0;
  let removed = 0;
  let activeLines = 0;
  let totalBoughtQty = 0;
  let totalReceivedQty = 0;
  let totalBoughtCost = 0;

  for (const l of lines) {
    if (l.lineStatus !== 'not_product') {
      activeLines += 1;
      totalBoughtQty += l.boughtQty;
      totalReceivedQty += l.receivedQty;
      totalBoughtCost += l.lineTotal;
    }
    switch (l.checkStatus) {
      case 'matched':
        exactMatch += 1;
        break;
      case 'short':
        shortCount += 1;
        break;
      case 'over':
        overCount += 1;
        break;
      case 'pending':
        pending += 1;
        break;
      case 'removed':
        removed += 1;
        break;
      case 'unmatched':
        unmatched += 1;
        break;
      case 'not_in_list':
        notInList += 1;
        break;
      case 'not_product':
        break;
    }
  }

  const mismatched = shortCount + overCount;
  let overallStatus: SnapReceiptOverallStatus = 'complete';
  if (checkedAt) overallStatus = 'verified';
  else if (mismatched > 0 || removed > 0) overallStatus = 'mismatch';
  else if (pending > 0 || unmatched > 0 || notInList > 0) overallStatus = 'waiting';

  return {
    totalLines: lines.length,
    activeLines,
    exactMatch,
    mismatched,
    shortCount,
    overCount,
    pending,
    unmatched,
    notInList,
    removed,
    totalBoughtQty,
    totalReceivedQty,
    totalBoughtCost,
    overallStatus,
  };
}

export function buildReceiptCounterCheckLines(
  rawLines: RawReceiptLineRow[],
  receiptCreatedAt: string,
  deps: {
    matchPoItems: (poId: string, productId: string) => RawPoItemRow[];
    movementsByPoItem: Map<string, RawMovementRow[]>;
    fallbackMovementsByRoot: Map<string, RawMovementRow[]>;
    poIdByFallbackItem: Map<string, string>;
  },
): SnapReceiptCounterCheckLine[] {
  const sorted = [...rawLines].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  // Group recorded lines by (po_id, product_id) to distribute PO received qty without double-counting.
  const groupTotals = new Map<string, number>();
  const groupIndex = new Map<string, number>();
  const groupCount = new Map<string, number>();

  for (const l of sorted) {
    if (l.status !== 'recorded' || !l.po_id || !l.product_id) continue;
    const key = `${l.po_id}:${l.product_id}`;
    groupCount.set(key, (groupCount.get(key) || 0) + 1);
  }

  const rMs = new Date(receiptCreatedAt).getTime();

  return sorted.map((l) => {
    const boughtQty = Math.max(0, Number(l.qty) || 0);
    const unitCost = Number(l.unit_cost) || 0;
    const lineTotal = boughtQty * unitCost;
    const lineStatus = (l.status as SnapReceiptLineRawStatus) || 'unmatched';
    const productName = formatProductName(l.products);

    const base = {
      id: l.id,
      photoId: l.photo_id,
      rawText: l.raw_text,
      description: l.description || l.raw_text || 'Unnamed line',
      code: l.code,
      boughtQty,
      unitCost,
      lineTotal,
      lineStatus,
      matchedBy: l.matched_by,
      resolvedByName: l.resolved_by_name,
      resolvedAt: l.resolved_at,
      productId: l.product_id,
      productName,
      poId: l.po_id,
    };

    if (lineStatus === 'unmatched' || lineStatus === 'not_in_list' || lineStatus === 'not_product') {
      return {
        ...base,
        receivedQty: 0,
        diff: lineStatus === 'not_product' ? null : -boughtQty,
        checkStatus: lineStatus,
        variantSplits: [],
        receiveEvents: [],
        otherPoHint: null,
        cancelledAfterPartial: false,
      };
    }

    const matchedPois = l.po_id && l.product_id ? deps.matchPoItems(l.po_id, l.product_id) : [];

    if (matchedPois.length > 0 && l.po_id && l.product_id) {
      const key = `${l.po_id}:${l.product_id}`;
      const totalOnPo = matchedPois.reduce((sum, p) => sum + (Number(p.received_qty) || 0), 0);
      const alreadyAllocated = groupTotals.get(key) || 0;
      const idx = (groupIndex.get(key) || 0) + 1;
      groupIndex.set(key, idx);
      const totalInGroup = groupCount.get(key) || 1;
      const remaining = Math.max(0, totalOnPo - alreadyAllocated);
      const receivedQty = idx === totalInGroup ? remaining : Math.min(boughtQty, remaining);
      groupTotals.set(key, alreadyAllocated + receivedQty);

      const isVariantSplit =
        matchedPois.length > 1 || matchedPois.some((p) => p.product_id !== l.product_id);
      const variantSplits: SnapReceiptVariantSplit[] = isVariantSplit
        ? matchedPois.map((p) => ({
            productId: p.product_id,
            productName: formatProductName(p.products) || 'Variant',
            expectedQty: Number(p.expected_qty) || 0,
            receivedQty: Number(p.received_qty) || 0,
          }))
        : [];

      const receiveEvents: SnapReceiptReceiveEvent[] = matchedPois
        .flatMap((p) => deps.movementsByPoItem.get(p.id) || [])
        .map((m) => ({
          movementId: m.id,
          qty: Number(m.quantity_change) || 0,
          at: m.timestamp,
          by: m.performed_by_name,
          reason: m.reason,
        }))
        .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

      const hasWaitingPoi = matchedPois.some(
        (p) =>
          p.status === 'pending_receipt' &&
          Math.max(0, (Number(p.expected_qty) || 0) - (Number(p.received_qty) || 0)) > 0,
      );

      return {
        ...base,
        receivedQty,
        diff: receivedQty - boughtQty,
        checkStatus: classifyQtyStatus(boughtQty, receivedQty, !hasWaitingPoi),
        variantSplits,
        receiveEvents,
        otherPoHint: null,
        cancelledAfterPartial: false,
      };
    }

    // PO item missing/removed: check fallback movements near receipt creation.
    const candidates = (l.product_id ? deps.fallbackMovementsByRoot.get(l.product_id) || [] : []).filter(
      (m) => {
        const mMs = new Date(m.timestamp).getTime();
        return mMs >= rMs - 12 * 3600000 && mMs <= rMs + 7 * 86400000;
      },
    );

    const orphanedShort = candidates.filter((m) => m.po_item_id === null && isShortDeliveryReason(m.reason));
    if (orphanedShort.length > 0) {
      const receivedQty = orphanedShort.reduce((s, m) => s + (Number(m.quantity_change) || 0), 0);
      return {
        ...base,
        receivedQty,
        diff: receivedQty - boughtQty,
        checkStatus: classifyQtyStatus(boughtQty, receivedQty),
        variantSplits: [],
        receiveEvents: orphanedShort.map((m) => ({
          movementId: m.id,
          qty: Number(m.quantity_change) || 0,
          at: m.timestamp,
          by: m.performed_by_name,
          reason: m.reason,
        })),
        otherPoHint: null,
        cancelledAfterPartial: true,
      };
    }

    const otherPoMv = candidates.find((m) => m.po_item_id !== null) || candidates[0] || null;
    const otherPoHint: SnapReceiptOtherPoHint | null = otherPoMv
      ? {
          qty: Number(otherPoMv.quantity_change) || 0,
          at: otherPoMv.timestamp,
          by: otherPoMv.performed_by_name,
          poId: otherPoMv.po_item_id ? deps.poIdByFallbackItem.get(otherPoMv.po_item_id) || null : null,
        }
      : null;

    return {
      ...base,
      receivedQty: 0,
      diff: -boughtQty,
      checkStatus: 'removed',
      variantSplits: [],
      receiveEvents: [],
      otherPoHint,
      cancelledAfterPartial: false,
    };
  });
}
