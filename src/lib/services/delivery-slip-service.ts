import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  DeliverySlipDaysOption,
  DeliverySlipIgnoredLine,
  DeliverySlipItem,
  DeliverySlipLine,
  DeliverySlipLineStatus,
  DeliverySlipReceiveInfo,
} from '@/types';
import { computeLineReceivableQty } from '@/lib/delivery-slip-receive-rules';
import { getRecentPickerCounts } from '@/lib/services/inventory/picker-shelf-guard-service';
import { getReservations } from '@/lib/services/inventory/reservation-service';
import { leafVariantsOf } from '@/lib/services/variant-receive-service';
import {
  buildReceiptCounterCheckLines,
  chunkArray,
  type ProdRef,
  type RawReceiptLineRow,
} from './purchase-receipt-check-helpers';
import { loadReceiptLineReceivingContext } from './purchase-receipt-check-service';

type SafeReceiptLineRow = {
  id: string;
  created_at: string;
  raw_text: string | null;
  description: string | null;
  code: string | null;
  qty: number | string;
  status: string;
  product_id: string | null;
  po_id: string | null;
  products: ProdRef | null;
};

type SafeReceiptRow = {
  id: string;
  created_at: string;
  purchase_receipt_lines: SafeReceiptLineRow[] | null;
};

const SAFE_RECEIPT_SELECT = `
  id, created_at,
  purchase_receipt_lines(
    id, created_at, raw_text, description, code, qty,
    status, product_id, po_id,
    products(id, name, variant_name)
  )
`;

const phtDayKey = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(iso));

// Fresh-start cutoff for staff Delivery Slips on Receiving (preserves older
// receipts in Owner Counter-Check while keeping Receiving focused from Dec 2).
const DELIVERY_SLIP_START_ISO = '2026-12-02T00:00:00+08:00';

/** Midnight (PHT) of the day `daysBack` days before today, as ISO. */
const phtDayStartIso = (daysBack: number) => {
  const today = phtDayKey(new Date().toISOString());
  const ms = new Date(`${today}T00:00:00+08:00`).getTime() - daysBack * 86400000;
  return new Date(ms).toISOString();
};

/**
 * Slip numbers count every snapped receipt (with lines) of that PHT day, oldest
 * first, so a receipt keeps the same number on Receiving, in the owners' Staff
 * Slip preview and whatever date range is picked.
 */
async function slipNumbersFor(supabase: SupabaseClient, receipts: { created_at: string }[]) {
  const numbers = new Map<string, number>();
  const days = Array.from(new Set(receipts.map((r) => phtDayKey(r.created_at)))).sort();
  if (days.length === 0) return numbers;
  const from = new Date(`${days[0]}T00:00:00+08:00`).toISOString();
  const to = new Date(new Date(`${days[days.length - 1]}T00:00:00+08:00`).getTime() + 86400000).toISOString();
  const { data, error } = await supabase
    .from('purchase_receipts')
    .select('id, created_at, purchase_receipt_lines(id)')
    .gte('created_at', from)
    .lt('created_at', to)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw error;
  const perDay = new Map<string, number>();
  for (const r of (data || []) as { id: string; created_at: string; purchase_receipt_lines: { id: string }[] | null }[]) {
    if (!r.purchase_receipt_lines || r.purchase_receipt_lines.length === 0) continue;
    const day = phtDayKey(r.created_at);
    const n = (perDay.get(day) || 0) + 1;
    perDay.set(day, n);
    numbers.set(r.id, n);
  }
  return numbers;
}

// Strip any accidental trailing peso/price text from an OCR item description.
const sanitizeDescription = (s: string | null | undefined): string =>
  String(s || '')
    .replace(/\s*(?:₱|php)\s*[\d,.]+$/i, '')
    .trim() || 'Unnamed item';

/**
 * Staff-safe Delivery Slips from snapped receipts.
 * STRICT CONFIDENTIALITY: never selects or returns supplier_id, supplier names,
 * unit_cost, totals, receipt uploader, or receipt photo paths/URLs.
 */
export async function listDeliverySlips(
  supabase: SupabaseClient,
  opts: { days?: DeliverySlipDaysOption; receiptId?: string; includeReceiveMeta?: boolean } = {},
): Promise<DeliverySlipItem[]> {
  const includeReceiveMeta = opts.includeReceiveMeta ?? !opts.receiptId;
  let rawReceipts: SafeReceiptRow[] = [];

  if (opts.receiptId) {
    const { data, error } = await supabase
      .from('purchase_receipts')
      .select(SAFE_RECEIPT_SELECT)
      .eq('id', opts.receiptId);
    if (error) throw error;
    rawReceipts = (data || []) as unknown as SafeReceiptRow[];
  } else {
    const numDays = Math.max(1, Number(opts.days || '7') || 7);
    // Whole PHT days ("Last 3 days" = today and the 2 days before), from the fresh start.
    const startMs = new Date(DELIVERY_SLIP_START_ISO).getTime();
    const since = new Date(Math.max(new Date(phtDayStartIso(numDays - 1)).getTime(), startMs)).toISOString();

    const [{ data, error }, { data: unmatchedLines, error: uErr }, { data: pendingPoiRows, error: pErr }] =
      await Promise.all([
        supabase
          .from('purchase_receipts')
          .select(SAFE_RECEIPT_SELECT)
          .gte('created_at', since)
          .order('created_at', { ascending: true }),
        supabase
          .from('purchase_receipt_lines')
          .select('receipt_id')
          .eq('status', 'unmatched'),
        supabase
          .from('purchase_order_items')
          .select('po_id, expected_qty, received_qty, purchase_orders!inner(created_at, notes)')
          .eq('status', 'pending_receipt')
          .gte('purchase_orders.created_at', DELIVERY_SLIP_START_ISO),
      ]);
    if (error) throw error;
    if (uErr) throw uErr;
    if (pErr) throw pErr;

    rawReceipts = (data || []) as unknown as SafeReceiptRow[];
    const seenIds = new Set(rawReceipts.map((r) => r.id));
    const extraReceiptIds = new Set<string>(
      (unmatchedLines || []).map((l: { receipt_id: string }) => l.receipt_id),
    );

    const pendingPoIds = Array.from(
      new Set(
        ((pendingPoiRows || []) as unknown as Array<{
          po_id: string;
          expected_qty: number | string | null;
          received_qty: number | string | null;
          purchase_orders: { notes: string | null } | { notes: string | null }[] | null;
        }>)
          .filter((row) => {
            const po = Array.isArray(row.purchase_orders) ? row.purchase_orders[0] : row.purchase_orders;
            return po?.notes !== 'STAFF_DRAFT' && Math.max(0, (Number(row.expected_qty) || 0) - (Number(row.received_qty) || 0)) > 0;
          })
          .map((row) => row.po_id),
      ),
    );

    for (const chunk of chunkArray(pendingPoIds, 200)) {
      const { data: pendingReceiptLines, error: prlErr } = await supabase
        .from('purchase_receipt_lines')
        .select('receipt_id')
        .eq('status', 'recorded')
        .in('po_id', chunk);
      if (prlErr) throw prlErr;
      for (const l of (pendingReceiptLines || []) as { receipt_id: string }[]) {
        extraReceiptIds.add(l.receipt_id);
      }
    }

    const missingExtraIds = Array.from(extraReceiptIds).filter((id) => !seenIds.has(id));

    if (missingExtraIds.length > 0) {
      const { data: extra, error: exErr } = await supabase
        .from('purchase_receipts')
        .select(SAFE_RECEIPT_SELECT)
        // Lines still to match or receive always show, even from before the date window:
        // matching the last unmatched line on an older slip must not close it before receiving.
        .in('id', missingExtraIds)
        .order('created_at', { ascending: true });
      if (exErr) throw exErr;
      rawReceipts.push(...((extra || []) as unknown as SafeReceiptRow[]));
      rawReceipts.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    }
  }

  if (rawReceipts.length === 0) return [];

  // Adapt to RawReceiptLineRow with zeroed confidential fields so we can reuse
  // the exact same PO/variant/cancelled-short receiving matcher.
  const adapted = rawReceipts.map((r) => ({
    id: r.id,
    created_at: r.created_at,
    purchase_receipt_lines: (r.purchase_receipt_lines || []).map(
      (l): RawReceiptLineRow => ({
        id: l.id,
        photo_id: null,
        created_at: l.created_at,
        raw_text: l.raw_text,
        description: l.description,
        code: l.code,
        qty: l.qty,
        unit_cost: 0,
        status: l.status,
        product_id: l.product_id,
        po_id: l.po_id,
        matched_by: null,
        resolved_by_name: null,
        resolved_at: null,
        products: l.products,
      }),
    ),
  }));

  const [deps, slipNumbers] = await Promise.all([
    loadReceiptLineReceivingContext(supabase, adapted),
    slipNumbersFor(supabase, adapted),
  ]);
  const slips: DeliverySlipItem[] = [];
  const pendingMetaByLineId = new Map<
    string,
    { poItemId: string; productId: string; remainingQty: number; poItemRemainingQty: number }
  >();
  const pendingProductIds = new Set<string>();
  // Lines whose rest waits on variant purchase lines (the main product was split): the
  // slip has no per-variant receive form, so it points staff to Pending Incoming Items.
  const pendingOnVariants = new Set<string>();

  for (const r of adapted) {
    const checkedLines = buildReceiptCounterCheckLines(r.purchase_receipt_lines, r.created_at, deps);
    const lines: DeliverySlipLine[] = checkedLines
      .filter((l) => l.checkStatus !== 'not_product')
      .map((l) => {
        if (includeReceiveMeta && l.poId && l.productId && l.lineStatus === 'recorded') {
          const waiting = deps.matchPoItems(l.poId, l.productId).filter((p) => {
            const rem = Math.max(0, (Number(p.expected_qty) || 0) - (Number(p.received_qty) || 0));
            return p.status === 'pending_receipt' && rem > 0;
          });
          const pendingPoi = waiting.find((p) => p.product_id === l.productId);
          if (!pendingPoi && waiting.length > 0) pendingOnVariants.add(l.id);
          if (pendingPoi) {
            const poiRemaining = Math.max(
              0,
              (Number(pendingPoi.expected_qty) || 0) - (Number(pendingPoi.received_qty) || 0),
            );
            const receivableQty = computeLineReceivableQty(l.boughtQty, l.receivedQty, poiRemaining);
            if (receivableQty > 0) {
              pendingMetaByLineId.set(l.id, {
                poItemId: pendingPoi.id,
                productId: l.productId,
                remainingQty: receivableQty,
                poItemRemainingQty: poiRemaining,
              });
              pendingProductIds.add(l.productId);
            }
          }
        }

        return {
          id: l.id,
          description: sanitizeDescription(l.description),
          matchedProductName: l.productName,
          qty: l.boughtQty,
          receivedQty: l.receivedQty,
          status: l.checkStatus as DeliverySlipLineStatus,
          variantSplits: l.variantSplits.map((v) => ({
            productName: v.productName,
            receivedQty: v.receivedQty,
          })),
          receivedElsewhere: l.checkStatus === 'removed' && !!l.otherPoHint,
          receive: null,
          receiveOnPendingList: pendingOnVariants.has(l.id),
        };
      });

    const ignoredLines: DeliverySlipIgnoredLine[] = checkedLines
      .filter((l) => l.checkStatus === 'not_product')
      .map((l) => ({
        id: l.id,
        description: sanitizeDescription(l.description),
        qty: l.boughtQty,
      }));

    if (lines.length === 0 && ignoredLines.length === 0) continue;

    const dayKey = phtDayKey(r.created_at);
    const slipNumber = slipNumbers.get(r.id) || 1;

    slips.push({
      id: r.id,
      slipNumber,
      slipLabel: `Slip #${slipNumber}`,
      createdAt: r.created_at,
      dayKey,
      totalItems: lines.length,
      totalQty: lines.reduce((s, l) => s + l.qty, 0),
      totalReceivedQty: lines.reduce((s, l) => s + l.receivedQty, 0),
      matchedCount: lines.filter((l) => l.status === 'matched').length,
      pendingCount: lines.filter((l) => l.status === 'pending').length,
      shortCount: lines.filter((l) => l.status === 'short').length,
      unmatchedCount: lines.filter((l) => l.status === 'unmatched').length,
      notInListCount: lines.filter((l) => l.status === 'not_in_list').length,
      lines,
      ignoredLines,
    });
  }

  if (includeReceiveMeta && pendingProductIds.size > 0) {
    const productIds = Array.from(pendingProductIds);
    const [pickerCounts, reservations, variantsOf] = await Promise.all([
      getRecentPickerCounts(supabase, productIds),
      getReservations(supabase, { productIds }),
      leafVariantsOf(supabase, productIds),
    ]);

    for (const slip of slips) {
      for (const line of slip.lines) {
        const meta = pendingMetaByLineId.get(line.id);
        if (!meta) continue;
        const res = reservations.get(meta.productId);
        const receive: DeliverySlipReceiveInfo = {
          poItemId: meta.poItemId,
          productId: meta.productId,
          remainingQty: meta.remainingQty,
          poItemRemainingQty: meta.poItemRemainingQty,
          variants: variantsOf.get(meta.productId) || null,
          pickerCount: pickerCounts.get(meta.productId) || null,
          reservedFor: res
            ? {
                qty: res.qty,
                orders: res.orders.map((o) => ({
                  shortId: o.shortId,
                  customerName: o.customerName,
                  qty: o.qty,
                })),
              }
            : null,
        };
        line.receive = receive;
      }
    }
  }

  // Slips with unmatched lines first (newest first), then the rest newest-first.
  return slips.sort((a, b) => {
    const aHas = a.unmatchedCount > 0 ? 1 : 0;
    const bHas = b.unmatchedCount > 0 ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}
