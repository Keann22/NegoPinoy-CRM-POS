export interface TourStep {
  id: string;
  targetSelector?: string;
  title: string;
  description: string;
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'center';
  ctaHref?: string;
  ctaLabel?: string;
}

export const OVERVIEW_TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to NegoPinoy CRM POS',
    description:
      'This is a production-grade retail & wholesale ERP built with Next.js 15, Supabase, and Gemini AI. It manages Messenger sales, lay-away (hulugan) tracking, blind warehouse counts, and courier fulfillment in one place.',
    placement: 'center',
  },
  {
    id: 'role-switcher',
    targetSelector: '[data-tour="demo-role-switcher"]',
    title: 'Switch Roles Anytime',
    description:
      'Test real role-based access control! Switch between Owner (full P&L & supplier costs), Sales (orders, lay-aways, AI checks), and Inventory (warehouse picking/packing with confidential costs hidden).',
    placement: 'bottom',
  },
  {
    id: 'dashboard-kpis',
    targetSelector: '[data-tour="dashboard-kpis"]',
    title: 'Live Business KPIs',
    description:
      'Filter revenue, net profit, sales count, and accounts receivable by date range or salesperson. Warehouse staff see their dedicated stock & receiving summary here instead.',
    placement: 'bottom',
  },
  {
    id: 'sidebar-nav',
    targetSelector: '[data-tour="sidebar-nav"]',
    title: 'End-to-End Operations Menu',
    description:
      'Every department works from the same live database — from customer chat and order encoding to warehouse picking, second-check verification, packing, and accounting.',
    placement: 'right',
  },
  {
    id: 'nav-priority',
    targetSelector: '[data-tour="nav-priority"]',
    title: 'Priority List & Procurement',
    description:
      'Automatically surfaces orders with out-of-stock items, supplier shortages, or urgent dispatch deadlines so buyers and sales stay aligned.',
    placement: 'right',
    ctaHref: '/dashboard/priority',
    ctaLabel: 'Open Priority List',
  },
  {
    id: 'nav-orders',
    targetSelector: '[data-tour="nav-orders"]',
    title: 'Orders, POS & Lay-aways',
    description:
      'Create COD or lay-away orders, log GCash/bank/cash payments with OCR verification, and track every item from shelf to courier.',
    placement: 'right',
    ctaHref: '/dashboard/orders',
    ctaLabel: 'Open Orders',
  },
  {
    id: 'nav-pick',
    targetSelector: '[data-tour="nav-pick"]',
    title: 'Warehouse: Pick → Verify → Pack',
    description:
      'Pickers pull items using blind shelf counts (preventing copy-paste counting errors), pass to Second Check verification, and hand off to the Packer App.',
    placement: 'right',
    ctaHref: '/dashboard/pick',
    ctaLabel: 'Open Picker App',
  },
  {
    id: 'nav-ai',
    targetSelector: '[data-tour="nav-ai"]',
    title: 'Messenger AI Sales Copilot',
    description:
      'Reads customer Messenger threads, detects confirmed orders, payment proofs, or cancellations, and stages 1-click approval cards for staff.',
    placement: 'right',
    ctaHref: '/dashboard/approval-queue',
    ctaLabel: 'Open AI Copilot',
  },
];

export const PAGE_MINI_TOURS: Record<string, TourStep[]> = {
  '/dashboard/orders': [
    {
      id: 'orders-overview',
      title: 'Orders & POS Workspace',
      description:
        'View all customer orders, filter by fulfillment status or payment terms (COD / Lay-away), and create new orders or log payments.',
      placement: 'center',
    },
    {
      id: 'orders-main',
      targetSelector: '[data-tour="page-main"]',
      title: 'Order Pipeline & Details',
      description:
        'Click any order row to inspect its item-by-item Priority status, live shelf stock, payment receipts, and courier tracking.',
      placement: 'top',
    },
  ],
  '/dashboard/priority': [
    {
      id: 'priority-overview',
      title: 'Priority List',
      description:
        'This queue tracks every paid or urgent order waiting on stock. Buyers see what to purchase; Sales sees when items arrive or need a customer decision.',
      placement: 'center',
    },
    {
      id: 'priority-main',
      targetSelector: '[data-tour="page-main"]',
      title: 'Actionable Shortage Queue',
      description:
        'Items are grouped by urgency and payment status so paid orders and "Send Today" commitments always get fulfilled first.',
      placement: 'top',
    },
  ],
  '/dashboard/pick': [
    {
      id: 'pick-overview',
      title: 'Warehouse Picker App',
      description:
        'Designed for warehouse staff on tablets or phones. Pickers tap "Found" or report "OS" (out of stock), triggering blind shelf counts without exposing system quantities.',
      placement: 'center',
    },
    {
      id: 'pick-main',
      targetSelector: '[data-tour="page-main"]',
      title: 'Picking Queue',
      description:
        'Once all items in an order are picked, it moves automatically to Second Check before packing and courier dispatch.',
      placement: 'top',
    },
  ],
  '/dashboard/approval-queue': [
    {
      id: 'ai-overview',
      title: 'Messenger AI Copilot & Queue',
      description:
        'Gemini AI analyzes incoming Facebook Messenger conversations, extracts order items and GCash/bank payment proofs, and queues them for human verification.',
      placement: 'center',
    },
    {
      id: 'ai-main',
      targetSelector: '[data-tour="page-main"]',
      title: 'Human-in-the-Loop Review',
      description:
        'Staff can approve with one click, edit extracted items, or mark an AI suggestion as wrong to improve future accuracy.',
      placement: 'top',
    },
  ],
};
