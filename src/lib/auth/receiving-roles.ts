import { staffRolesOf } from '@/lib/auth/staff-roles';

/**
 * Who may change stock from Receiving (receive purchases, close short).
 * The Receiving page is only in the menu for owners, admins and inventory;
 * sales and cashier accounts must not move stock through its API either.
 */
export function canReceiveStock(user: unknown): boolean {
  const roles = staffRolesOf(user);
  return roles.includes('owner') || roles.includes('admin') || roles.includes('inventory');
}

/** Deleting a recorded purchase line (supplier + cost) is owners/admins only. */
export function canDeletePendingPurchase(user: unknown): boolean {
  const roles = staffRolesOf(user);
  return roles.includes('owner') || roles.includes('admin');
}
