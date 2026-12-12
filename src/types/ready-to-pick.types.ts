export interface ReadyToPickItem {
  productId: string;
  name: string;
  neededQty: number;
  shelfStock: number;
  shelfLocation: string | null;
  images?: string[] | null;
}

export interface ReadyToPickOrder {
  id: string;
  orderNo: string;
  status: 'Picked (with issue)' | 'Processing';
  orderDate: string;
  customerName: string;
  paymentMethod: string;
  isPaid: boolean;
  paidPercent: number;
  salesPersonName: string | null;
  notes: string | null;
  noOpenIssue: boolean;
  isPrinted: boolean;
  sendToday: { date: string; note: string | null; byName: string | null; at: string } | null;
  sendTomorrow: { date: string; note: string | null; byName: string | null; at: string } | null;
  urgent: { note: string | null; byName: string | null; at: string } | null;
  reserved: { note: string | null; byName: string | null; at: string } | null;
  okToShip: { byName: string | null; at: string } | null;
  shipHold: { reason: string; bus: boolean; kindLabel: string | null; checkOn: string | null } | null;
  followUps: number;
  /** What to pick now (sets split into their parts). */
  items: ReadyToPickItem[];
  /** Picked (with issue), only part on the shelf: OS items still missing (not picked now). */
  stillMissing?: ReadyToPickMissing[];
  /** With stillMissing: how many OS items the order has (picked now + still missing). */
  osItemCount?: number;
}

/** An OS item the shelf can't cover yet (after paid and older orders). */
export interface ReadyToPickMissing {
  productId: string;
  name: string;
  qty: number;
  images?: string[] | null;
}

export interface ReadyToPickResponse {
  generatedAt: string;
  pickedWithIssue: ReadyToPickOrder[];
  /** Picked (with issue) orders where some OS items are on the shelf: pick those now. */
  pickedWithIssuePartial: ReadyToPickOrder[];
  processing: ReadyToPickOrder[];
  contendedCount: number;
  /** "Ship on a date" holds, too early to pick (picking starts 3 days before). */
  shipLater: ReadyToPickParked[];
  /** Skipped with "Don't pick yet": waiting for sales to set a date or say pick it. */
  askedSales: ReadyToPickParked[];
}

/** An order left off the list for now: ships later, or the warehouse asked sales. */
export interface ReadyToPickParked {
  id: string;
  orderNo: string;
  status: string;
  customerName: string;
  salesPersonName: string | null;
  /** Ships later: the ship date and the day picking starts (YYYY-MM-DD, PHT). */
  shipOn?: string;
  pickFrom?: string;
  /** Warehouse asked sales ("Don't pick yet"). */
  reasonLabel?: string;
  note: string | null;
  byName?: string | null;
  at?: string;
}
