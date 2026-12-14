export type DemoRoleKey = 'owner' | 'sales' | 'inventory';

export interface DemoRoleOption {
  key: DemoRoleKey;
  label: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
}

export const DEMO_ROLES: DemoRoleOption[] = [
  {
    key: 'owner',
    label: 'Owner (Full Access)',
    shortLabel: 'Owner',
    description: 'Full access to KPIs, Procurement, Accounting, AI Copilot, and Staff Management.',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
  {
    key: 'sales',
    label: 'Sales Rep',
    shortLabel: 'Sales',
    description: 'Orders, Lay-aways, Messenger AI Checks, Customers, and Shipping queues (no supplier costs).',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  },
  {
    key: 'inventory',
    label: 'Warehouse / Inventory',
    shortLabel: 'Inventory',
    description: 'Picker App, Second Check, Packer App, Receiving, and Blind Shelf Counts (confidential costs hidden).',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
];

export function isDemoMode(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === 'true';
}

export function parseDemoRole(input: string | null | undefined): DemoRoleKey | null {
  if (!input) return null;
  const normalized = input.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true' || normalized === 'owner') return 'owner';
  if (normalized === 'sales') return 'sales';
  if (normalized === 'inventory' || normalized === 'warehouse') return 'inventory';
  return null;
}
