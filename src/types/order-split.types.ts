/** Sale type of the new order (orders.payment_method), never a payment channel like GCash. */
export type SplitSaleType = 'COD' | 'Lay-away' | 'Full Payment' | 'Installment';

export interface SplitItemSelection {
  orderItemId: string;
  quantity: number;
}

export interface SplitShippingDetails {
  name: string;
  phone: string;
  street: string;
  barangay: string;
  city: string;
  province: string;
  region?: string;
  postalCode?: string;
  deliveryInstructions?: string;
}

export interface SplitOrderInput {
  sourceOrderId: string;
  items: SplitItemSelection[];
  includeInsurance: boolean;
  /** Part of what was paid on the original that moves to the new order (0 = none). */
  moveAmount: number;
  /** Sale type of the new order; defaults to the original's. */
  saleType?: SplitSaleType;
  /** Only when the new order ships to another address / recipient. */
  shippingDetails?: SplitShippingDetails;
  /** Mark the new order for the same bus + station as the original. */
  copyBus?: boolean;
  /** Give the new order the original's ship hold (same group for "Ship with other orders"). */
  copyHold?: boolean;
}

/** What the dialog needs to know about the original beyond its money (GET /api/orders/split). */
export interface SplitContext {
  /** Item part of the payments (fee parts excluded): the most that can move. */
  movablePaid: number;
  /** All payments; amount_paid above this can't be split. */
  backedPaid: number;
  bus: { busCompany: string; destination: string } | null;
  hold: { kind: string; text: string; shipVia: string; grouped: boolean } | null;
}

export interface SplitOrderResult {
  sourceOrderId: string;
  sourceShortCode: string;
  sourceStatus: string;
  sourceOrderTotal: number;
  sourceOrderBalanceDue: number;
  newOrderId: string;
  newShortCode: string;
  newStatus: string;
  newOrderTotal: number;
  newOrderBalanceDue: number;
  movedPieceCount: number;
  movedPaymentAmount: number;
  storeCreditAdded: number;
  revertedFromPacked: boolean;
  /** 'picked': the moved pieces are already picked (they stay with the new order). */
  stage?: 'picked' | 'unpicked';
  wasPrinted?: boolean;
  copiedBus?: boolean;
  copiedHold?: boolean;
}

export interface SplitSourceItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  /** selling_price_at_sale */
  unitPrice: number;
  /** order_items.discount: PER UNIT (line discount = discount x quantity). */
  discount: number;
}

/** Money on the original order the preview needs (same fields the database reads). */
export interface SplitSourceMoney {
  subtotal: number;
  totalDiscount: number;
  insuranceFee: number;
  shippingFee: number;
  totalAmount: number;
  amountPaid: number;
  /** From SplitContext once loaded; caps the move like the database does. */
  movablePaid?: number;
  backedPaid?: number;
}
