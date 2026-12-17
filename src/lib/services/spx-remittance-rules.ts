import type { OrderBoxConfig } from '@/types/order.types';
import type { RemittanceOrderRow } from './spx-remittance-service';

export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function isFreeShippingOrder(order: Pick<RemittanceOrderRow, 'shipping_payment_type'>): boolean {
  return (order.shipping_payment_type || '').trim().toLowerCase() === 'free shipping';
}

export function isPaidItemsSfOnlyOrder(order: Pick<RemittanceOrderRow, 'shipping_payment_type'>): boolean {
  return (order.shipping_payment_type || '').trim().toLowerCase() === 'paid items, sf only';
}

/**
 * Maximum item COD we expect to collect for this order from SPX:
 * - Installment / Lay-away with a fixed schedule: remaining downpayment only.
 * - Lay-away with no schedule / COD / Full Payment: remaining balance_due.
 */
export function expectedCodForOrder(order: RemittanceOrderRow, alreadyApplied: number): number {
  if (order.payment_method === 'Installment' || order.payment_method === 'Lay-away') {
    if ((order.installment_months || 0) > 0 && (order.monthly_payment || 0) > 0) {
      const expectedDp = (order.total_amount || 0) - ((order.installment_months || 0) * (order.monthly_payment || 0));
      return round2(Math.max(0, expectedDp - (order.amount_paid || 0) - alreadyApplied));
    }
    return round2(Math.max(0, (order.balance_due || 0) - alreadyApplied));
  }
  return round2(Math.max(0, (order.balance_due || 0) - alreadyApplied));
}

/** SPX's COD may exceed its shipping charge by this much and still be "shipping fee only". */
export const SF_ONLY_TOLERANCE = 10;

/**
 * True when SPX collected no more than its own shipping charge (+₱10) while the order's balance
 * is clearly more (over ₱50 above the COD): the parcel's COD was only the shipping fee.
 * Never for Free Shipping orders (their COD never includes the SF).
 * When the COD is close to what the order owes, it is item money (SPX didn't add the SF), not SF-only.
 */
export function isSfOnlyCollection(params: {
  order: Pick<RemittanceOrderRow, 'shipping_payment_type'>;
  grossCod: number;
  sfCharge: number;
  owed: number;
}): boolean {
  const { order, grossCod, sfCharge, owed } = params;
  if (isFreeShippingOrder(order) || grossCod <= 0 || sfCharge <= 0.009) return false;
  return grossCod <= sfCharge + SF_ONLY_TOLERANCE && owed > grossCod + 50;
}

/**
 * Computes how much of a parcel's gross SPX COD belongs to item payments:
 * - Never exceeds the verified `box.cod_amount` when present (so SF is never absorbed).
 * - If `box.cod_amount === 0`, returns 0.
 * - Older orders without `box.cod_amount`: what the order still owes, up to the COD. The SPX shipping
 *   charge is NOT subtracted: SPX adds its quoted SF at booking, and the SF it bills later often differs
 *   (or it added none), so subtracting it left paid orders owing ₱5-50 (Oct 30 file replay: 808 orders).
 *   A COD no bigger than the SF charge is a shipping-fee-only parcel (0).
 */
export function computeBoxCodToApply(params: {
  order: RemittanceOrderRow;
  box: OrderBoxConfig | null;
  availableCod: number;
  shippingFee: number;
  processingFee?: number;
  alreadyApplied: number;
}): number {
  const { order, box, availableCod, shippingFee, alreadyApplied } = params;
  if (availableCod <= 0 || isPaidItemsSfOnlyOrder(order)) return 0;

  const balanceNeeded = expectedCodForOrder(order, alreadyApplied);
  if (balanceNeeded <= 0.009) return 0;

  if (box && box.cod_amount !== undefined && box.cod_amount !== null) {
    const explicitBoxCod = Math.max(0, Number(box.cod_amount) || 0);
    if (explicitBoxCod <= 0.009) return 0;
    return round2(Math.min(balanceNeeded, explicitBoxCod, availableCod));
  }

  const sfCharge = Math.max(
    Math.abs(Math.min(0, shippingFee)),
    Math.abs(Math.min(0, shippingFee + (params.processingFee || 0)))
  );
  const balanceLeft = round2(Number(order.balance_due || 0) - alreadyApplied);
  if (isSfOnlyCollection({ order, grossCod: availableCod, sfCharge, owed: balanceLeft })) return 0;

  return round2(Math.min(balanceNeeded, availableCod));
}

/**
 * Flags parcels where SPX only collected the shipping fee while the order still has an unpaid balance.
 */
export function detectSfOnlyUnpaid(
  order: RemittanceOrderRow,
  totalAvailableCod: number,
  totalShippingFee: number,
  totalProcessingFee = 0,
): { isSfOnly: boolean; reason: string } {
  const balanceDue = Number(order.balance_due || 0);
  if (totalAvailableCod <= 0 || balanceDue <= 0.99) {
    return { isSfOnly: false, reason: '' };
  }

  if (isPaidItemsSfOnlyOrder(order)) {
    return { isSfOnly: true, reason: 'Shipping type is "Paid items, SF only"' };
  }

  const boxes = Array.isArray(order.boxes_config) ? order.boxes_config : [];
  const explicitCods = boxes
    .map((b) => (b.cod_amount !== undefined && b.cod_amount !== null ? Number(b.cod_amount) : null))
    .filter((v): v is number => v !== null);
  if (explicitCods.length > 0 && explicitCods.reduce((s, v) => s + v, 0) <= 0.01) {
    return { isSfOnly: true, reason: 'Verified box item COD is ₱0 (SF-only)' };
  }

  const sfCharge = Math.max(
    Math.abs(Math.min(0, totalShippingFee)),
    Math.abs(Math.min(0, totalShippingFee + totalProcessingFee))
  );
  if (isSfOnlyCollection({ order, grossCod: totalAvailableCod, sfCharge, owed: balanceDue })) {
    return { isSfOnly: true, reason: 'SPX COD is no more than its shipping/COD fees while the order remains unpaid' };
  }

  // Legacy Installment guard when box.cod_amount was not saved and fee row is missing
  const hasExplicitPositiveBoxCod = explicitCods.some((v) => v > 0.01);
  if (order.payment_method === 'Installment' && !hasExplicitPositiveBoxCod) {
    const dpRemaining = expectedCodForOrder(order, 0);
    if (dpRemaining >= 600 && totalAvailableCod <= 700 && totalAvailableCod < dpRemaining * 0.5) {
      return {
        isSfOnly: true,
        reason: 'SPX COD is far below the unpaid installment downpayment (likely SF-only)',
      };
    }
  }

  return { isSfOnly: false, reason: '' };
}
