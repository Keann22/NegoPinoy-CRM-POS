/**
 * customer.types.ts
 * Centralized customer-related type definitions.
 * All components and hooks must import customer types from here.
 */

export type CustomerStatus = 'Active' | 'Inactive' | 'Blacklisted';

export type CustomerAssignmentSource =
  | 'meta_auto'
  | 'meta_manual'
  | 'order_history'
  | 'manual_admin'
  | 'first_order';

export interface AssignableSalesAgent {
  id: string;
  ids: string[];
  name: string;
  roles: string[];
  customerCount?: number;
}

export interface CustomerAssignmentLog {
  id: string;
  customerId: string;
  fromAgentId: string | null;
  fromAgentName: string | null;
  toAgentId: string | null;
  toAgentName: string | null;
  source: string;
  reason: string | null;
  changedById: string | null;
  changedByName: string | null;
  transferredOpenOrders: number;
  createdAt: string;
}

export type Customer = {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  address?: string;
  barangay?: string;
  city?: string;
  province?: string;
  region?: string;
  zipCode?: string;
  notes?: string;
  status?: CustomerStatus;
  overpaymentBalance?: number;
  assignedAgentId?: string | null;
  assignedAgentName?: string | null;
  assignedSource?: CustomerAssignmentSource | null;
  assignedAt?: string | null;
  assignedByName?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type CustomerWithStats = Customer & {
  totalOrders: number;
  totalSpent: number;
  totalBalance: number;
  lastOrderDate?: string;
};
