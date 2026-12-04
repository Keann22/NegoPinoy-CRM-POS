/** "Is this your customer?" on Messenger AI checks (owner, 2026-12-04). */

export interface ClaimCustomerOption {
  id: string;
  name: string;
  phone: string | null;
  city: string | null;
  orderCount: number;
  /** Sales agent who already owns this customer, if any. */
  ownerName: string | null;
  /** Already connected to a different Messenger chat (can't link until disconnected). */
  linkedToOtherChat: boolean;
  /** This is the chat's own customer record. */
  isThisChat: boolean;
  matchReason: string | null;
}

export interface ClaimOptions {
  chatName: string | null;
  chatRecord: ClaimCustomerOption | null;
  candidates: ClaimCustomerOption[];
}

export type ClaimResult =
  | { status: 'claimed' | 'already_yours' | 'owned_by_other'; ownerName: string; customerName: string | null }
  | { status: 'needs_merge'; mergeText: string };
