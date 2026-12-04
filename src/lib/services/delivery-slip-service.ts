import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  DeliverySlipDaysOption,
  DeliverySlipIgnoredLine,
  DeliverySlipItem,
  DeliverySlipLine,
  DeliverySlipLineStatus,
} from '@/types';
import {
  buildReceiptCounterCheckLines,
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
  opts: { days?: DeliverySlipDaysOption; receiptId?: string } = {},
): Promise<DeliverySlipItem[]> {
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
    const startMs = new Date(DELIVERY_SLIP_START_ISO).getTime();
    const since = new Date(Math.max(Date.now() - numDays * 86400000, startMs)).toISOString();

    const [{ data, error }, { data: unmatchedLines, error: uErr }] = await Promise.all([
      supabase
        .from('purchase_receipts')
        .select(SAFE_RECEIPT_SELECT)
        .gte('created_at', since)
        .order('created_at', { ascending: true }),
      supabase
        .from('purchase_receipt_lines')
        .select('receipt_id')
        .eq('status', 'unmatched'),
    ]);
    if (error) throw error;
    if (uErr) throw uErr;

    rawReceipts = (data || []) as unknown as SafeReceiptRow[];
    const seenIds = new Set(rawReceipts.map((r) => r.id));
    const missingUnmatchedIds = Array.from(
      new Set((unmatchedLines || []).map((l: { receipt_id: string }) => l.receipt_id)),
    ).filter((id) => !seenIds.has(id));

    if (missingUnmatchedIds.length > 0) {
      const { data: extra, error: exErr } = await supabase
        .from('purchase_receipts')
        .select(SAFE_RECEIPT_SELECT)
        .in('id', missingUnmatchedIds)
        .gte('created_at', DELIVERY_SLIP_START_ISO)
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

  const deps = await loadReceiptLineReceivingContext(supabase, adapted);
  const perDayCount = new Map<string, number>();
  const slips: DeliverySlipItem[] = [];

  for (const r of adapted) {
    const checkedLines = buildReceiptCounterCheckLines(r.purchase_receipt_lines, r.created_at, deps);
    const lines: DeliverySlipLine[] = checkedLines
      .filter((l) => l.checkStatus !== 'not_product')
      .map((l) => ({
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
      }));

    const ignoredLines: DeliverySlipIgnoredLine[] = checkedLines
      .filter((l) => l.checkStatus === 'not_product')
      .map((l) => ({
        id: l.id,
        description: sanitizeDescription(l.description),
        qty: l.boughtQty,
      }));

    if (lines.length === 0 && ignoredLines.length === 0) continue;

    const dayKey = phtDayKey(r.created_at);
    const slipNumber = (perDayCount.get(dayKey) || 0) + 1;
    perDayCount.set(dayKey, slipNumber);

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

  // Slips with unmatched lines first (newest first), then the rest newest-first.
  return slips.sort((a, b) => {
    const aHas = a.unmatchedCount > 0 ? 1 : 0;
    const bHas = b.unmatchedCount > 0 ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}
