import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  ArrowDownUp,
  ArrowRightLeft,
  AlertTriangle,
  Banknote,
  BookCopy,
  Bot,
  Building,
  Bus,
  CalendarCheck2,
  Camera,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  FileText,
  History,
  Home,
  LineChart,
  ListChecks,
  ListOrdered,
  Mail,
  MessageCircle,
  MessageSquareReply,
  Package,
  PackageCheck,
  PackageX,
  PhilippinePeso,
  Printer,
  Receipt,
  Repeat,
  Ruler,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Tag,
  Truck,
  Undo2,
  Users,
  Wallet,
} from 'lucide-react';

export interface DashboardNavSubItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export type DashboardNavItem =
  | {
      href: string;
      label: string;
      icon: LucideIcon;
      badge?: boolean | 'tasks' | 'ai_checks';
      tourId?: string;
      subItems?: never;
    }
  | {
      id: string;
      label: string;
      icon: LucideIcon;
      action: 'open_messenger_desk';
      badge?: 'ai_checks';
      tourId?: string;
      subItems?: never;
      href?: never;
    }
  | {
      id: string;
      label: string;
      icon: LucideIcon;
      isOpen: boolean;
      setIsOpen: (open: boolean) => void;
      subItems: DashboardNavSubItem[];
      href?: never;
    };

export function buildDashboardNavLinks(opts: {
  isManagement: boolean;
  isSales: boolean;
  isInventory: boolean;
  isCashier?: boolean;
  openInventory: boolean;
  setOpenInventory: (open: boolean) => void;
  openAccounting: boolean;
  setOpenAccounting: (open: boolean) => void;
}): DashboardNavItem[] {
  const {
    isManagement,
    isSales,
    isInventory,
    isCashier,
    openInventory,
    setOpenInventory,
    openAccounting,
    setOpenAccounting,
  } = opts;
  const links: DashboardNavItem[] = [];

  if (isManagement || isSales || isInventory) {
    links.push({ href: '/dashboard', label: 'Dashboard', icon: Home });
    links.push({ href: '/dashboard/priority', label: 'Priority List', icon: ListOrdered, tourId: 'nav-priority' });
    links.push({ href: '/dashboard/tasks', label: 'Tasks', icon: ClipboardCheck, badge: 'tasks' });
    if (isManagement) {
      links.push({ href: '/dashboard/approval-queue', label: 'AI Copilot & Queue', icon: Bot, badge: 'ai_checks', tourId: 'nav-ai' });
    } else if (isSales) {
      links.push({ id: 'sales-messenger-desk', label: 'Messenger Desk', icon: MessageSquareReply, action: 'open_messenger_desk', badge: 'ai_checks', tourId: 'nav-ai' });
    }
    links.push({ href: '/dashboard/inventory/supplier-stock', label: 'Out at Supplier', icon: PackageX });
  }

  if (isSales && !isManagement && !isInventory) {
    links.push({ href: '/dashboard/inventory/returns', label: 'Returns', icon: Undo2 });
  }

  links.push({ href: '/dashboard/orders', label: 'Orders', icon: ShoppingCart, tourId: 'nav-orders' });
  if (isManagement || isSales) {
    links.push({ href: '/dashboard/orders/web-orders', label: 'Messenger Orders', icon: ShoppingCart });
    links.push({ href: '/dashboard/layaways', label: 'Lay-away Review', icon: Clock });
  }
  links.push({ href: '/dashboard/messages', label: 'Messages', icon: MessageCircle });

  if (isManagement || isSales || isInventory) {
    links.push({ href: '/dashboard/packed-orders', label: 'Packed Orders', icon: PackageCheck });
    links.push({ href: '/dashboard/for-shipping', label: 'For Shipping', icon: Truck });
    links.push({ href: '/dashboard/for-pick-up', label: 'For Pick-up', icon: PackageCheck });
    links.push({ href: '/dashboard/bus-shipping', label: 'Bus & Cargo Shipping', icon: Bus });
    links.push({ href: '/dashboard/photo-review', label: 'Photo Orders Review', icon: ClipboardList });
  }

  links.push({ href: '/dashboard/products', label: 'Products', icon: Package });
  links.push({ href: '/dashboard/pick', label: 'Picker App', icon: ClipboardList, tourId: 'nav-pick' });
  links.push({ href: '/dashboard/verify', label: 'Second Check', icon: ShieldCheck });
  links.push({ href: '/dashboard/pack', label: 'Packer App', icon: Package });

  if (isManagement || isInventory) {
    links.push({ href: '/dashboard/products/specs', label: 'Product Specs', icon: Ruler });
    links.push({ href: '/dashboard/inventory/recount', label: 'Recount', icon: ListChecks });
    links.push({ href: '/dashboard/inventory/my-activity', label: 'My Activity', icon: History });
    links.push({ href: '/dashboard/categories', label: 'Categories', icon: ListChecks });

    const inventorySubItems: DashboardNavSubItem[] = [
      { href: '/dashboard/inventory/procurement-request', label: 'Procurement Request', icon: ListChecks },
      { href: '/dashboard/inventory/print-list', label: 'Inventory List', icon: Printer },
      { href: '/dashboard/inventory/audit', label: 'Out of Stock Audit', icon: ListChecks },
      { href: '/dashboard/inventory/transfers', label: '3C ⇄ 4A Transfers', icon: ArrowRightLeft },
      { href: '/dashboard/inventory/receive', label: 'Receiving', icon: Truck },
      { href: '/dashboard/inventory/pdd-unbox', label: 'Scan-to-Unbox (PDD/Shopee)', icon: Package },
      { href: '/dashboard/inventory/restock', label: 'Restock / Purchase', icon: ArrowDownUp },
      { href: '/dashboard/inventory/batches', label: 'Stock Batch List', icon: ListChecks },
      { href: '/dashboard/inventory/movements', label: 'Inventory History', icon: History },
      { href: '/dashboard/inventory/returns', label: 'Returns', icon: Undo2 },
      { href: '/dashboard/inventory/supplier-returns', label: 'Supplier Returns', icon: PackageX },
    ];

    if (isManagement) {
      inventorySubItems.unshift(
        { href: '/dashboard/reports/procurement', label: 'Procurement Sheet', icon: ListChecks },
        { href: '/dashboard/inventory/alert-review', label: 'Alerted Items Review', icon: ShieldAlert },
        { href: '/dashboard/inventory/snap-receipt', label: 'Snap Receipt', icon: Camera },
        { href: '/dashboard/inventory/purchases-receipts', label: 'Purchases & Receipts', icon: Receipt }
      );
      inventorySubItems.push(
        { href: '/dashboard/inventory/pdd-disputes', label: 'Refund Guard (PDD/Shopee)', icon: ShieldAlert },
        { href: '/dashboard/inventory/pdd-aging', label: 'Aging Radar (PDD/Shopee)', icon: Clock },
        { href: '/dashboard/inventory/pdd-prices', label: 'Prices & Match (PDD/Shopee)', icon: Tag },
        { href: '/dashboard/inventory/pending-costs', label: 'Encode Costs', icon: PhilippinePeso }
      );
    }

    links.push({
      id: 'inventory',
      label: 'Inventory Management',
      icon: Archive,
      isOpen: openInventory,
      setIsOpen: setOpenInventory,
      subItems: inventorySubItems,
    });
  }

  if (isManagement) {
    links.push({
      id: 'accounting',
      label: 'Accounting',
      icon: BookCopy,
      isOpen: openAccounting,
      setIsOpen: setOpenAccounting,
      subItems: [
        { href: '/dashboard/accounting/payments', label: 'Payments', icon: CreditCard },
        { href: '/dashboard/cash-box', label: 'Office Cash Box', icon: Banknote },
        { href: '/dashboard/accounting/unpaid-shipped', label: 'Payment & Remittance Audit', icon: AlertTriangle },
        { href: '/dashboard/accounting/remittances', label: 'SPX Remittances', icon: FileText },
        { href: '/dashboard/accounting/expenses', label: 'Expenses', icon: Wallet },
        { href: '/dashboard/accounting/recurring', label: 'Recurring', icon: Repeat },
      ],
    });
    links.push({ href: '/dashboard/customers', label: 'Customers', icon: Users });
    links.push({ href: '/dashboard/customers/email', label: 'CRM Email Sender', icon: Mail });
    links.push({ href: '/dashboard/suppliers', label: 'Suppliers', icon: Building });
    links.push({ href: '/dashboard/users', label: 'User Management', icon: Users });
    links.push({ href: '/dashboard/simulator', label: 'AI Chatbot', icon: Bot });
    links.push({ href: '/dashboard/chat', label: 'Live Chat', icon: MessageCircle });
  } else if (isSales) {
    links.push({ href: '/dashboard/customers', label: 'Customers', icon: Users });
    links.push({ href: '/dashboard/customers/email', label: 'CRM Email Sender', icon: Mail });
    links.push({ href: '/dashboard/chat', label: 'Live Chat', icon: MessageCircle });
  }

  if (isCashier && !isManagement) {
    links.push({ href: '/dashboard/cash-box', label: 'Office Cash Box', icon: Banknote });
  }

  links.push({ href: '/dashboard/reports', label: 'Reports', icon: LineChart });

  if (isManagement || isSales) {
    links.push({ href: '/dashboard/daily-log', label: 'Daily Task Log', icon: CalendarCheck2 });
    links.push({ href: '/dashboard/payment-discrepancies', label: 'Payment Fix', icon: Receipt });
  }

  return links;
}
