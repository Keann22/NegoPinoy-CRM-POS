import type { SupabaseClient } from '@supabase/supabase-js';
import type { RemittanceResult } from '@/types/accounting.types';
import type { OrderBoxConfig } from '@/types/order.types';
import {
  buildTrackingOwnerMap,
  runWithConcurrency,
  type RemittanceOrderRow,
  type TrackingItem,
} from './spx-remittance-service';

interface MatchedOrderWork {
  order: RemittanceOrderRow;
  customerName: string;
  joinedTracking: string;
  shortOrderId: string;
  totalCod: number;
  totalAvailableCod: number;
  totalShippingFee: number;
  totalProcessingFee: number;
  rtsTrackings: string[];
  rtsBoxIds: string[];
  rtsRefundAmount: number;
  isPartialRts: boolean;
  isSfOnlyUnpaid: boolean;
  isAlreadySettled: boolean;
  settledMessage: string;
  updatedBoxesConfig: OrderBoxConfig[] | null;
}

function customerNameOf(order: RemittanceOrderRow): string {
  const c = Array.isArray(order.customers) ? order.customers[0] : order.customers;
  return c?.full_name || 'Unknown Customer';
}

function expectedCodForOrder(order: RemittanceOrderRow, alreadyApplied: number): number {
  if (order.payment_method === 'Installment' || order.payment_method === 'Lay-away') {
    const expectedDp = (order.total_amount || 0) - ((order.installment_months || 0) * (order.monthly_payment || 0));
    return Math.max(0, expectedDp - (order.amount_paid || 0) - alreadyApplied);
  }
  return Math.max(0, (order.balance_due || 0) - alreadyApplied);
}

function detectSfOnlyUnpaid(
  order: RemittanceOrderRow,
  totalAvailableCod: number,
  totalShippingFee: number,
): boolean {
  const balanceDue = Number(order.balance_due || 0);
  if (totalAvailableCod <= 0 || balanceDue <= 0.99) return false;
  if ((order.shipping_payment_type || '').trim().toLowerCase() === 'paid items, sf only') {
    return true;
  }
  const boxes = Array.isArray(order.boxes_config) ? order.boxes_config : [];
  const explicitCods = boxes
    .map((b) => (b.cod_amount !== undefined && b.cod_amount !== null ? Number(b.cod_amount) : null))
    .filter((v): v is number => v !== null);
  if (explicitCods.length > 0 && explicitCods.reduce((s, v) => s + v, 0) <= 0.01) {
    return true;
  }
  if (totalShippingFee < 0 && Math.abs(totalAvailableCod - Math.abs(totalShippingFee)) <= 2 && balanceDue > totalAvailableCod + 50) {
    return true;
  }
  return false;
}

async function insertCourierExpenses(
  supabase: SupabaseClient,
  shortOrderId: string,
  totalShippingFee: number,
  totalProcessingFee: number,
  feeAlreadyRecordedFor: Set<string>,
): Promise<boolean> {
  if (feeAlreadyRecordedFor.has(shortOrderId)) return false;

  // Only negative net fees are courier charges; positive net values are refunds (never expenses).
  const shipExpense = totalShippingFee < -0.009 ? Math.abs(totalShippingFee) : 0;
  const procExpense = totalProcessingFee < -0.009 ? Math.abs(totalProcessingFee) : 0;
  if (shipExpense <= 0 && procExpense <= 0) return false;

  if (shipExpense > 0) {
    const { error } = await supabase.from('expenses').insert({
      amount: shipExpense,
      category: 'Shipping Fee',
      expense_date: new Date().toISOString(),
      description: `SPX Shipping Fee for Order #${shortOrderId}`,
    });
    if (error) throw error;
  }
  if (procExpense > 0) {
    const { error } = await supabase.from('expenses').insert({
      amount: procExpense,
      category: 'Processing Fee',
      expense_date: new Date().toISOString(),
      description: `SPX Courier Fee for Order #${shortOrderId}`,
    });
    if (error) throw error;
  }
  feeAlreadyRecordedFor.add(shortOrderId);
  return true;
}

export async function processSPXRemittanceBatch(params: {
  supabase: SupabaseClient;
  trackingData: Map<string, TrackingItem>;
  allOrders: RemittanceOrderRow[];
  feeAlreadyRecordedFor: Set<string>;
  onProgress?: (completed: number, total: number) => void;
}): Promise<RemittanceResult[]> {
  const { supabase, trackingData, allOrders, feeAlreadyRecordedFor, onProgress } = params;
  const trackingOwnerMap = buildTrackingOwnerMap(allOrders);
  const processedTracking = new Set<string>();
  const workList: MatchedOrderWork[] = [];
  const immediateResults: RemittanceResult[] = [];
  const duplicateSeen = new Set<string>();

  for (const order of allOrders) {
    if (!order.tracking_number) continue;

    const trackingList = order.tracking_number
      .split(/[\s,\/]+/)
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);

    const matchedTokens = trackingList.filter((t) => trackingData.has(t));
    if (matchedTokens.length === 0) continue;

    const duplicateOwners = matchedTokens.flatMap((t) => {
      const owners = trackingOwnerMap.get(t) || [];
      return owners.length > 1 ? [{ tracking: t, owners }] : [];
    });

    if (duplicateOwners.length > 0) {
      for (const d of duplicateOwners) {
        processedTracking.add(d.tracking);
        if (duplicateSeen.has(d.tracking)) continue;
        duplicateSeen.add(d.tracking);
        const item = trackingData.get(d.tracking);
        const ownerLabels = d.owners.map((o) => `#${o.shortId} (${o.status})`).join(', ');
        immediateResults.push({
          trackingNumber: item?.originalTrackingNo || d.tracking,
          orderId: d.owners.map((o) => o.shortId).join(' / '),
          duplicateOrderIds: d.owners.map((o) => o.id),
          codAmount: item?.cod || 0,
          shippingFee: (item?.shippingFee || 0) + (item?.processingFee || 0),
          category: 'duplicate_tracking',
          message: `Duplicate tracking shared by ${ownerLabels}. Skipped auto-posting — resolve the duplicate tracking first.`,
        });
      }
      continue;
    }

    const boxes = Array.isArray(order.boxes_config) ? order.boxes_config.map((b) => ({ ...b })) : null;
    const anyBoxHasTracking = Boolean(boxes?.some((b) => Boolean(b.tracking_number)));
    let boxesChanged = false;

    let totalCod = 0;
    let totalAvailableCod = 0;
    let totalShippingFee = 0;
    let totalProcessingFee = 0;
    let rtsRefundAmount = 0;
    const matchedTrackingNos: string[] = [];
    const rtsTrackings: string[] = [];
    const rtsBoxIds: string[] = [];

    for (let idx = 0; idx < trackingList.length; idx++) {
      const t = trackingList[idx];
      const item = trackingData.get(t);
      if (!item) continue;

      const availableCod = item.cod;
      totalAvailableCod += availableCod;
      totalShippingFee += item.shippingFee;
      totalProcessingFee += item.processingFee;

      const isBoxRts = item.hasRtsRefund && availableCod <= 0;
      if (isBoxRts) {
        rtsTrackings.push(item.originalTrackingNo || t);
        rtsRefundAmount += item.sfRefund + item.codFeeRefund;
      }

      if (boxes && boxes.length > 0) {
        let boxIdx = boxes.findIndex((b) => (b.tracking_number || '').trim().toUpperCase() === t);
        if (boxIdx === -1 && !anyBoxHasTracking && boxes.length === trackingList.length) {
          boxIdx = idx;
        }
        if (boxIdx !== -1) {
          const box = boxes[boxIdx];
          if (!box.tracking_number) {
            box.tracking_number = item.originalTrackingNo || t;
            boxesChanged = true;
          }
          if (isBoxRts) {
            box.remittance_status = 'rts';
            box.sf_refunded = Math.round((item.sfRefund + item.codFeeRefund) * 100) / 100;
            box.remitted_at = new Date().toISOString();
            boxesChanged = true;
            rtsBoxIds.push(box.id);
          } else if (availableCod > 0) {
            box.remittance_status = 'remitted';
            box.cod_remitted = Math.round(availableCod * 100) / 100;
            box.remitted_at = new Date().toISOString();
            boxesChanged = true;
          }
        }
      }

      const balanceNeeded = expectedCodForOrder(order, totalCod);
      const codToApply = balanceNeeded > 0 ? Math.min(balanceNeeded, availableCod) : 0;
      totalCod += codToApply;

      item.cod -= codToApply;
      item.shippingFee = 0;
      item.processingFee = 0;

      matchedTrackingNos.push(item.originalTrackingNo || t);
      processedTracking.add(t);
    }

    const hasSpxPayment = Boolean(order.payments?.some((p) => p.payment_method === 'SPX COD Remittance'));
    const alreadyCoveredElsewhere = totalAvailableCod > 0 && totalCod === 0;
    const isAlreadySettled = Boolean(hasSpxPayment || order.status === 'Payment Received (COD)' || alreadyCoveredElsewhere);
    const isPartialRts = trackingList.length > 1 && rtsTrackings.length > 0 && rtsTrackings.length < trackingList.length;
    const isSfOnlyUnpaid = !isAlreadySettled && rtsTrackings.length === 0 && detectSfOnlyUnpaid(order, totalAvailableCod, totalShippingFee);

    workList.push({
      order,
      customerName: customerNameOf(order),
      joinedTracking: matchedTrackingNos.join(', '),
      shortOrderId: order.id.substring(0, 7).toUpperCase(),
      totalCod: isSfOnlyUnpaid ? 0 : totalCod,
      totalAvailableCod,
      totalShippingFee,
      totalProcessingFee,
      rtsTrackings,
      rtsBoxIds,
      rtsRefundAmount: Math.round(rtsRefundAmount * 100) / 100,
      isPartialRts,
      isSfOnlyUnpaid,
      isAlreadySettled,
      settledMessage: alreadyCoveredElsewhere
        ? 'Down payment/balance already recorded via another payment — SPX collection was not added again to avoid double counting.'
        : 'Order COD has already been synced or is fully paid.',
      updatedBoxesConfig: boxesChanged ? boxes : null,
    });
  }

  const syncResults = await runWithConcurrency(
    workList,
    6,
    async (work): Promise<RemittanceResult> => {
      const { order, customerName, joinedTracking, shortOrderId, totalCod, totalAvailableCod, totalShippingFee, totalProcessingFee } = work;

      try {
        if (work.updatedBoxesConfig) {
          await supabase.from('orders').update({ boxes_config: work.updatedBoxesConfig }).eq('id', order.id);
        }

        if (work.rtsTrackings.length > 0 && !work.isPartialRts) {
          return {
            trackingNumber: joinedTracking,
            orderId: shortOrderId,
            fullOrderId: order.id,
            customerName,
            orderStatus: order.status,
            balanceDue: Number(order.balance_due || 0),
            isPartialRts: false,
            rtsTrackingNumbers: work.rtsTrackings,
            rtsBoxIds: work.rtsBoxIds,
            refundAmount: work.rtsRefundAmount,
            codAmount: totalAvailableCod,
            shippingFee: totalShippingFee + totalProcessingFee,
            category: 'rts_detected',
            message: `RTS refund detected (₱${work.rtsRefundAmount.toFixed(2)}) while order is "${order.status}". Open an RTS return case.`,
          };
        }

        if (work.isSfOnlyUnpaid) {
          await insertCourierExpenses(supabase, shortOrderId, totalShippingFee, totalProcessingFee, feeAlreadyRecordedFor);
          return {
            trackingNumber: joinedTracking,
            orderId: shortOrderId,
            fullOrderId: order.id,
            customerName,
            orderStatus: order.status,
            balanceDue: Number(order.balance_due || 0),
            codAmount: totalAvailableCod,
            shippingFee: totalShippingFee + totalProcessingFee,
            category: 'sf_only_unpaid',
            message: `SF-only parcel (SPX remitted ₱${totalAvailableCod.toFixed(2)}), but order still owes ₱${Number(order.balance_due || 0).toFixed(2)}. Log the customer's GCash/Bank/Store Credit payment.`,
          };
        }

        if (work.isAlreadySettled && !work.isPartialRts) {
          const feeRecorded = await insertCourierExpenses(supabase, shortOrderId, totalShippingFee, totalProcessingFee, feeAlreadyRecordedFor);
          return {
            trackingNumber: joinedTracking,
            orderId: shortOrderId,
            fullOrderId: order.id,
            customerName,
            codAmount: totalAvailableCod,
            shippingFee: totalShippingFee + totalProcessingFee,
            category: 'already_paid',
            message: feeRecorded ? 'Order already settled. Courier fee recorded as an expense.' : work.settledMessage,
          };
        }

        if (totalCod > 0) {
          const newAmountPaid = (order.amount_paid || 0) + totalCod;
          const newBalanceDue = Math.max(0, (order.balance_due || 0) - totalCod);
          const { error: orderError } = await supabase
            .from('orders')
            .update({
              amount_paid: newAmountPaid,
              balance_due: newBalanceDue,
              status: newBalanceDue <= 0 ? 'Payment Received (COD)' : order.status,
            })
            .eq('id', order.id);
          if (orderError) throw orderError;

          const { error: paymentError } = await supabase.from('payments').insert({
            order_id: order.id,
            amount: totalCod,
            payment_date: new Date().toISOString(),
            payment_method: 'SPX COD Remittance',
            notes: 'Auto-synced from SPX Remittance file',
            status: 'Verified',
          });
          if (paymentError) throw paymentError;
        }

        await insertCourierExpenses(supabase, shortOrderId, totalShippingFee, totalProcessingFee, feeAlreadyRecordedFor);

        if (work.isPartialRts) {
          return {
            trackingNumber: joinedTracking,
            orderId: shortOrderId,
            fullOrderId: order.id,
            customerName,
            orderStatus: order.status,
            balanceDue: Math.max(0, Number(order.balance_due || 0) - totalCod),
            isPartialRts: true,
            rtsTrackingNumbers: work.rtsTrackings,
            rtsBoxIds: work.rtsBoxIds,
            refundAmount: work.rtsRefundAmount,
            codAmount: totalCod,
            shippingFee: totalShippingFee + totalProcessingFee,
            category: 'rts_detected',
            message: `Partial box RTS (${work.rtsTrackings.join(', ')}, refund ₱${work.rtsRefundAmount.toFixed(2)}).${totalCod > 0 ? ` Delivered box COD ₱${totalCod.toFixed(2)} was posted.` : ''}`,
          };
        }

        if (totalCod > 0 || totalShippingFee < -0.009 || totalProcessingFee < -0.009) {
          return {
            trackingNumber: joinedTracking,
            orderId: shortOrderId,
            fullOrderId: order.id,
            customerName,
            codAmount: totalCod,
            shippingFee: totalShippingFee + totalProcessingFee,
            category: 'success',
            message: totalCod > 0 ? 'Payment verified and expenses recorded.' : 'Courier fee deducted for zero-COD order.',
          };
        }

        return {
          trackingNumber: joinedTracking,
          orderId: shortOrderId,
          fullOrderId: order.id,
          customerName,
          codAmount: 0,
          shippingFee: 0,
          category: 'already_paid',
          message: 'No changes required.',
        };
      } catch (err) {
        return {
          trackingNumber: joinedTracking,
          orderId: shortOrderId,
          fullOrderId: order.id,
          customerName,
          codAmount: totalCod,
          shippingFee: totalShippingFee,
          category: 'error',
          message: err instanceof Error ? err.message : 'Database error occurred.',
        };
      }
    },
    onProgress,
  );

  const combined = [...immediateResults, ...syncResults];
  for (const [key, item] of trackingData.entries()) {
    if (!processedTracking.has(key)) {
      combined.push({
        trackingNumber: item.originalTrackingNo || key,
        codAmount: item.cod,
        shippingFee: item.shippingFee + item.processingFee,
        category: 'not_found',
        message: 'Tracking number not found on any order in the database.',
      });
    }
  }
  return combined;
}
