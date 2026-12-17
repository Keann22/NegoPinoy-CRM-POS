import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderBoxConfig } from '@/types/order.types';

export interface TrackingItem {
  originalTrackingNo: string;
  cod: number;
  shippingFee: number;
  processingFee: number;
  sfRefund: number;
  codFeeRefund: number;
  hasRtsRefund: boolean;
}

export interface RemittanceOrderRow {
  id: string;
  tracking_number: string | null;
  balance_due: number | null;
  amount_paid: number | null;
  status: string;
  total_amount: number | null;
  payment_method: string | null;
  installment_months: number | null;
  monthly_payment: number | null;
  shipping_payment_type: string | null;
  boxes_config: OrderBoxConfig[] | null;
  customer_id: string | null;
  customers: { full_name?: string | null } | Array<{ full_name?: string | null }> | null;
  payments: Array<{ id: string; payment_method: string; amount: number }> | null;
}

export interface TrackingOwnerRef {
  id: string;
  shortId: string;
  status: string;
}

/**
 * Parses an SPX Remittance Account Transaction List Excel file.
 * Groups transactions by tracking number and extracts COD amounts and fees.
 */
export async function parseSPXRemittanceWorkbook(fileBuffer: ArrayBuffer): Promise<Map<string, TrackingItem>> {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(fileBuffer);
  const worksheet = workbook.worksheets[0];

  let headersFound = false;
  let trackingCol = -1;
  let typeCol = -1;
  let amountCol = -1;

  const trackingData = new Map<string, TrackingItem>();

  worksheet.eachRow((row) => {
    if (!headersFound) {
      row.eachCell((cell, colNumber) => {
        const val = cell.value?.toString().toLowerCase().trim() || '';
        if (val === 'tracking number') trackingCol = colNumber;
        else if (val === 'transaction type') typeCol = colNumber;
        else if (val.includes('transaction amount')) amountCol = colNumber;
      });

      if (trackingCol !== -1 && typeCol !== -1 && amountCol !== -1) {
        headersFound = true;
      }
      return;
    }

    const rawTracking = row.getCell(trackingCol).value?.toString().trim();
    // Ignore rows without tracking numbers or with '-' placeholder (e.g. wallet releases, deposits, lumped billing)
    if (!rawTracking || rawTracking === '-' || rawTracking.toLowerCase() === 'n/a') {
      return;
    }

    const key = rawTracking.toUpperCase();
    const type = row.getCell(typeCol).value?.toString().toLowerCase().trim() || '';
    const amount = parseFloat(row.getCell(amountCol).value?.toString().replace(/,/g, '') || '0');

    if (!trackingData.has(key)) {
      trackingData.set(key, {
        originalTrackingNo: rawTracking,
        cod: 0,
        shippingFee: 0,
        processingFee: 0,
        sfRefund: 0,
        codFeeRefund: 0,
        hasRtsRefund: false,
      });
    }
    const item = trackingData.get(key)!;

    if (type === 'cod') {
      item.cod += amount;
    } else if (type.includes('shipping fee refund')) {
      item.shippingFee += amount; // Offsets shipping fee deductions
      if (amount > 0) {
        item.sfRefund += amount;
        item.hasRtsRefund = true;
      }
    } else if (type.includes('shipping fee')) {
      item.shippingFee += amount; // Courier shipping charge (negative)
    } else if (type.includes('cod service fee refund')) {
      item.processingFee += amount; // Offsets processing fee deductions
      if (amount > 0) {
        item.codFeeRefund += amount;
        item.hasRtsRefund = true;
      }
    } else if (amount < 0) {
      item.processingFee += amount; // Other negative adjustments/fees
    }
  });

  return trackingData;
}

/**
 * Fetches all orders with tracking numbers, paginating past PostgREST's default 1000-row limit.
 */
export async function fetchAllOrdersWithTracking(
  supabase: SupabaseClient,
  onProgress?: (count: number) => void
): Promise<RemittanceOrderRow[]> {
  const allOrders: RemittanceOrderRow[] = [];
  const pageSize = 1000;
  let page = 0;

  while (true) {
    const { data, error } = await supabase
      .from('orders')
      .select('id, tracking_number, balance_due, amount_paid, status, total_amount, payment_method, installment_months, monthly_payment, shipping_payment_type, boxes_config, customer_id, customers(full_name), payments(id, payment_method, amount)')
      .not('tracking_number', 'is', null)
      .range(page * pageSize, (page + 1) * pageSize - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;

    allOrders.push(...(data as RemittanceOrderRow[]));
    onProgress?.(allOrders.length);

    if (data.length < pageSize) break;
    page++;
  }

  return allOrders;
}

/**
 * Maps each uppercase tracking token across non-cancelled orders so duplicate
 * tracking numbers can be flagged before posting any remittance money.
 */
export function buildTrackingOwnerMap(allOrders: RemittanceOrderRow[]): Map<string, TrackingOwnerRef[]> {
  const map = new Map<string, TrackingOwnerRef[]>();
  for (const order of allOrders) {
    if (!order.tracking_number || order.status === 'Cancelled') continue;
    const tokens = order.tracking_number
      .split(/[\s,\/]+/)
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    for (const token of Array.from(new Set(tokens))) {
      const list = map.get(token) || [];
      list.push({
        id: order.id,
        shortId: order.id.substring(0, 7).toUpperCase(),
        status: order.status,
      });
      map.set(token, list);
    }
  }
  return map;
}

/**
 * Fetches existing SPX fee expense descriptions, paginating past PostgREST's 1000-row limit.
 */
export async function fetchRecordedSPXFeeOrders(supabase: SupabaseClient): Promise<Set<string>> {
  const recordedOrderIds = new Set<string>();
  const pageSize = 1000;
  let page = 0;

  while (true) {
    const { data, error } = await supabase
      .from('expenses')
      .select('description')
      .ilike('description', 'SPX%Fee for Order #%')
      .range(page * pageSize, (page + 1) * pageSize - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;

    data.forEach((e: any) => {
      const match = e.description?.match(/Order #(\w+)/);
      if (match) recordedOrderIds.add(match[1]);
    });

    if (data.length < pageSize) break;
    page++;
  }

  return recordedOrderIds;
}

/**
 * Executes async tasks with controlled concurrency.
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  workerFn: (item: T, index: number) => Promise<R>,
  onProgress?: (completed: number, total: number) => void
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let currentIndex = 0;
  let completed = 0;

  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (currentIndex < items.length) {
      const idx = currentIndex++;
      results[idx] = await workerFn(items[idx], idx);
      completed++;
      onProgress?.(completed, items.length);
    }
  });

  await Promise.all(workers);
  return results;
}
