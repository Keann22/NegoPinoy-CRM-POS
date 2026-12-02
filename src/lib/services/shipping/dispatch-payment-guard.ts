import { suggestedItemCod } from './courier-cod';

export type DispatchChannel = 'spx' | 'other_courier' | 'walk_in' | 'lalamove' | 'bus_cargo' | 'unknown';

export interface DispatchGateOrder {
  id: string;
  paymentType?: string | null;
  totalAmount?: number | null;
  amountPaid?: number | null;
  balanceDue?: number | null;
  shippingFee?: number | null;
  installmentMonths?: number | null;
  monthlyPayment?: number | null;
  trackingNumber?: string | null;
  notes?: string | null;
  shippingPaymentType?: string | null;
}

export interface DispatchGateResult {
  allowed: boolean;
  channel: DispatchChannel;
  kind?: 'installment_dp_missing' | 'walkin_unpaid' | 'non_spx_unpaid';
  itemBalanceDue: number;
  expectedDpShortfall: number;
  allowRiderCodConfirm: boolean;
  message?: string;
}

export function detectDispatchChannel(
  trackingNumber?: string | null,
  notes?: string | null,
  shippingPaymentType?: string | null,
): DispatchChannel {
  const t = (trackingNumber || '').trim().toUpperCase();
  const n = (notes || '').trim().toUpperCase();
  const combined = `${t} ${n}`;

  if (t.includes('SPEPH')) return 'spx';
  if (/WALK[\s-]?IN|OFFICE\s*PICK/.test(combined)) return 'walk_in';
  if (/LALAMOVE|GRAB|TOKTOK|ANGKAS|MRSPEEDY/.test(combined)) return 'lalamove';
  if (/^(BUS|CARGO):|VICTORY|FIVE STAR|PARTAS|FLORIDA|GENESIS|PRIETO|AP CARGO/.test(t) || /BUS SHIPPING|VICTORY LINER|CARGO/.test(n)) {
    return 'bus_cargo';
  }
  if (t.length >= 8 && t.replace(/\D/g, '').length >= 4) return 'other_courier';
  if ((shippingPaymentType || '').trim().toLowerCase() === 'cod') return 'other_courier';
  return 'unknown';
}

export function evaluateDispatchPaymentGate(
  order: DispatchGateOrder,
  targetStatus: 'Shipped' | 'Completed',
  trackingInput?: string | null,
): DispatchGateResult {
  const channel = detectDispatchChannel(
    trackingInput ?? order.trackingNumber,
    order.notes,
    order.shippingPaymentType,
  );
  const total = Number(order.totalAmount || 0);
  const sf = Number(order.shippingFee || 0);
  const paid = Number(order.amountPaid || 0);
  const itemBalanceDue = Math.round(Math.max(0, (total - sf) - paid) * 100) / 100;
  const paymentType = order.paymentType || '';

  const expectedDpShortfall =
    paymentType === 'Installment'
      ? suggestedItemCod({
          paymentType,
          totalAmount: total - sf,
          amountPaid: paid,
          monthlyPayment: order.monthlyPayment,
          installmentMonths: order.installmentMonths,
        })
      : 0;

  if (channel === 'spx' || channel === 'other_courier') {
    return { allowed: true, channel, itemBalanceDue, expectedDpShortfall, allowRiderCodConfirm: false };
  }

  // 1. Installment downpayment required before non-SPX dispatch
  if (expectedDpShortfall > 0.99 && paid < 1) {
    return {
      allowed: false,
      channel,
      kind: 'installment_dp_missing',
      itemBalanceDue,
      expectedDpShortfall,
      allowRiderCodConfirm: false,
      message: `Installment downpayment (₱${expectedDpShortfall.toFixed(2)}) has not been logged yet. Log the downpayment before marking ${targetStatus}.`,
    };
  }

  // 2. Walk-In / Direct Completion without courier tracking
  if (targetStatus === 'Completed' && (channel === 'walk_in' || channel === 'unknown')) {
    if (['COD', 'Full Payment'].includes(paymentType) && itemBalanceDue > 0.99) {
      return {
        allowed: false,
        channel,
        kind: 'walkin_unpaid',
        itemBalanceDue,
        expectedDpShortfall,
        allowRiderCodConfirm: false,
        message: `Walk-in / direct completion still has ₱${itemBalanceDue.toFixed(2)} unpaid. Log Cash or GCash payment first.`,
      };
    }
  }

  // 3. Lalamove / Bus & Cargo dispatch with unpaid items
  if ((channel === 'lalamove' || channel === 'bus_cargo') && ['COD', 'Full Payment'].includes(paymentType) && itemBalanceDue > 0.99) {
    return {
      allowed: false,
      channel,
      kind: 'non_spx_unpaid',
      itemBalanceDue,
      expectedDpShortfall,
      allowRiderCodConfirm: true,
      message: `Order still has ₱${itemBalanceDue.toFixed(2)} unpaid for items. Log payment first, or confirm if rider/carrier will collect COD/COP.`,
    };
  }

  return { allowed: true, channel, itemBalanceDue, expectedDpShortfall, allowRiderCodConfirm: false };
}
