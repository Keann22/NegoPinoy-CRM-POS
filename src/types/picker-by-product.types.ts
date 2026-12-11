/**
 * Picker → Find by product (phase 1, 2026-12-12). Staff-safe: no supplier names
 * or costs anywhere in these shapes. Plan: docs/handover/2026-12-12_picker_by_product_phase1_plan.md
 */

export type PickByProductKind = 'finish_now' | 'open_in_picker' | 'not_ready';

/** What the Finish tap expects to find; the database refuses the pick if anything changed. */
export interface PickFinishExpected {
  status: string;
  /** Processing: the order's one line. Picked (with issue): empty. */
  lineIds: string[];
  /** Processing: the line quantity. Picked (with issue): the missing pieces (largest open report). */
  qty: number;
  /** Picked (with issue): the open missing-item reports for this product. Processing: empty. */
  issueIds: string[];
}

export interface PickOrderTags {
  /** Send-today mark for today or earlier (book before the 2 PM pickup). */
  sendToday: boolean;
  okToShip: boolean;
  urgent: boolean;
  paid: boolean;
  /** Lay-away only: how much is paid (0-100). */
  paidPercent: number | null;
  printed: boolean;
  /** A "don't ship yet" hold that isn't a ship date (ship with other orders, waiting for payment...). */
  holdLabel: string | null;
}

export interface PickByProductOrder {
  orderId: string;
  orderNo: string;
  customerName: string;
  status: string;
  kind: PickByProductKind;
  /** Pieces of this product the order still needs from the shelf. */
  need: number;
  /** Lines on the order (sets count once). */
  itemCount: number;
  orderDate: string;
  tags: PickOrderTags;
  /** not_ready: why ("Lay-away · 45% paid (picked from 90%)"). open_in_picker: why not one tap. */
  reason: string | null;
  expected: PickFinishExpected | null;
}

export interface PickByProductHeader {
  id: string;
  label: string;
  sku: string | null;
  images: string[];
  isSet: boolean;
}

export interface PickByProductResponse {
  product: PickByProductHeader;
  /** Shelf number (3C + 4A) as the system has it: a hint, the count on Finish fixes it. */
  shelf: { total: number; unit3C: number; unit4A: number } | null;
  deliveryWaiting: boolean;
  reservedForReplacement: number;
  finishNow: PickByProductOrder[];
  openInPicker: PickByProductOrder[];
  notReady: PickByProductOrder[];
  generatedAt: string;
}

export interface PickProductSearchResult {
  id: string;
  label: string;
  sku: string | null;
  images: string[];
}

export interface FinishNowProduct {
  productId: string;
  label: string;
  images: string[];
  finishNowCount: number;
}

export interface UnprintedFinishedOrder {
  orderId: string;
  orderNo: string;
  customerName: string;
  finishedAt: string;
  byName: string | null;
}

export interface PickByProductOverview {
  topProducts: FinishNowProduct[];
  unprinted: UnprintedFinishedOrder[];
  generatedAt: string;
}

export interface PickFinishRequest {
  orderId: string;
  productId: string;
  expected: PickFinishExpected;
  /** The picker just counted the shelf: if it's still short, say so instead of asking again. */
  afterCount?: boolean;
  /** An owner gave the reserved pieces to this order (logged by /api/picker/shelf). */
  reservedReleased?: boolean;
}

export interface ReservedOrderRef {
  orderId: string;
  shortId: string;
  customerName: string;
  note: string | null;
  byName: string | null;
  qty: number;
}

export type PickFinishResult =
  | { kind: 'done'; orderId: string; orderNo: string; needsPrint: boolean }
  | { kind: 'needs_count'; needed: number; unit2: number; deliveryWaiting: boolean }
  | { kind: 'short'; needed: number; counted: number }
  | { kind: 'reserved'; needed: number; free: number; orders: ReservedOrderRef[] }
  | { kind: 'changed'; message: string };

/** order_logs.snapshot_data.source for picks finished from a phone. */
export const PHONE_PICK_SOURCE = 'phone_by_product';
