/**
 * Deterministic rich showcase fixtures for Portfolio Demo Mode.
 * All names, phone numbers, PSIDs, and reference numbers are 100% synthetic.
 */
import type { StaffRole } from '../../src/lib/auth/staff-roles';
import type {
  CopilotOpenOrderOption,
  MessengerAiActionType,
  ProposedActionPayload,
} from '../../src/types/messenger-ai.types';

export interface DemoUserSeed {
  key: 'owner' | 'sales' | 'inventory';
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  fullName: string;
  roles: StaffRole[];
}

export function getDemoUsers(): DemoUserSeed[] {
  return [
    {
      key: 'owner',
      email: process.env.DEMO_OWNER_EMAIL || 'demo-owner@negopinoy.example.com',
      password: process.env.DEMO_OWNER_PASSWORD || 'DemoOwner!2026',
      firstName: 'Demo',
      lastName: 'Owner',
      fullName: 'Demo Owner',
      roles: ['Owner', 'Admin', 'Sales', 'Inventory'],
    },
    {
      key: 'sales',
      email: process.env.DEMO_SALES_EMAIL || 'demo-sales@negopinoy.example.com',
      password: process.env.DEMO_SALES_PASSWORD || 'DemoSales!2026',
      firstName: 'Mara',
      lastName: 'Santos',
      fullName: 'Mara Santos',
      roles: ['Sales', 'Cashier'],
    },
    {
      key: 'inventory',
      email: process.env.DEMO_INVENTORY_EMAIL || 'demo-inventory@negopinoy.example.com',
      password: process.env.DEMO_INVENTORY_PASSWORD || 'DemoInv!2026',
      firstName: 'Marco',
      lastName: 'Reyes',
      fullName: 'Marco Reyes',
      roles: ['Inventory'],
    },
  ];
}

export const DEMO_WAREHOUSES = [
  { code: 'UNIT1', name: '3C', is_fulfillment_hub: true, is_active: true },
  { code: 'UNIT2', name: '4A', is_fulfillment_hub: false, is_active: true },
];

export const DEMO_SUPPLIERS = [
  {
    id: '00000000-0000-4000-a100-000000000001',
    name: 'Metro Kitchen Wholesale (Sample)',
    contact_person: 'Ramon Lim',
    phone: '09170009001',
    phone_number: '09170009001',
    email: 'supplier1@negopinoy.example.com',
    replacement_days: 7,
  },
  {
    id: '00000000-0000-4000-a100-000000000002',
    name: 'Luzon Homeware Depot (Sample)',
    contact_person: 'Grace Tan',
    phone: '09170009002',
    phone_number: '09170009002',
    email: 'supplier2@negopinoy.example.com',
    replacement_days: 14,
  },
];

export const DEMO_CATEGORIES = [
  { name: 'Kitchen Appliances', slug: 'kitchen-appliances', description: 'Blenders, rice cookers, and countertop appliances.' },
  { name: 'Cookware & Pots', slug: 'cookware-pots', description: 'Stainless steel stockpots, woks, and induction sets.' },
  { name: 'Storage & Organizers', slug: 'storage-organizers', description: 'Rice barrels, dish racks, and pantry organizers.' },
  { name: 'Dining & Serving', slug: 'dining-serving', description: 'Chafing dishes, trays, and family serving sets.' },
];

export interface DemoProductFixture {
  id: string;
  name: string;
  sku: string;
  category: string;
  description: string;
  selling_price: number;
  installment_price: number;
  initial_unit_cost: number;
  stock_level: number;
  shelf_stock: number;
  shelf_location: string;
  is_on_sale: boolean;
  sale_price: number | null;
  is_featured: boolean;
  is_induction_ready: boolean;
}

export const DEMO_PRODUCTS: DemoProductFixture[] = [
  {
    id: '00000000-0000-4000-a200-000000000001',
    name: 'Demo Stainless Rice Barrel 25kg',
    sku: 'DEMO-RB-25',
    category: 'Storage & Organizers',
    description: 'Food-grade 304 stainless steel airtight rice dispenser (25kg capacity).',
    selling_price: 1640,
    installment_price: 1850,
    initial_unit_cost: 1050,
    stock_level: 14,
    shelf_stock: 14,
    shelf_location: '3C-A1',
    is_on_sale: true,
    sale_price: 1590,
    is_featured: true,
    is_induction_ready: false,
  },
  {
    id: '00000000-0000-4000-a200-000000000002',
    name: 'Demo Heavy-Duty Blender 2L',
    sku: 'DEMO-BL-2L',
    category: 'Kitchen Appliances',
    description: 'Commercial-grade 1500W ice-crushing blender with 2L BPA-free jar.',
    selling_price: 1450,
    installment_price: 1650,
    initial_unit_cost: 920,
    stock_level: 9,
    shelf_stock: 9,
    shelf_location: '3C-B2',
    is_on_sale: false,
    sale_price: null,
    is_featured: true,
    is_induction_ready: false,
  },
  {
    id: '00000000-0000-4000-a200-000000000003',
    name: 'Demo 6-Layer Dish Rack 120cm',
    sku: 'DEMO-DR-120',
    category: 'Storage & Organizers',
    description: 'Over-the-sink carbon steel 6-layer dish & utensil organizer.',
    selling_price: 2150,
    installment_price: 2400,
    initial_unit_cost: 1380,
    stock_level: 0,
    shelf_stock: 0,
    shelf_location: '3C-C4',
    is_on_sale: false,
    sale_price: null,
    is_featured: true,
    is_induction_ready: false,
  },
  {
    id: '00000000-0000-4000-a200-000000000004',
    name: 'Demo Induction Stockpot Set 5pcs',
    sku: 'DEMO-SP-05',
    category: 'Cookware & Pots',
    description: 'Thick-bottom stainless stockpot set (18cm-26cm) with glass lids.',
    selling_price: 1890,
    installment_price: 2100,
    initial_unit_cost: 1180,
    stock_level: 20,
    shelf_stock: 20,
    shelf_location: '3C-D1',
    is_on_sale: true,
    sale_price: 1750,
    is_featured: true,
    is_induction_ready: true,
  },
  {
    id: '00000000-0000-4000-a200-000000000005',
    name: 'Demo Honeycomb Stainless Wok 34cm',
    sku: 'DEMO-WK-34',
    category: 'Cookware & Pots',
    description: 'Scratch-resistant honeycomb non-stick wokpan with tempered glass lid.',
    selling_price: 980,
    installment_price: 1120,
    initial_unit_cost: 590,
    stock_level: 16,
    shelf_stock: 16,
    shelf_location: '3C-D3',
    is_on_sale: true,
    sale_price: 890,
    is_featured: true,
    is_induction_ready: true,
  },
  {
    id: '00000000-0000-4000-a200-000000000006',
    name: 'Demo Commercial Rice Cooker 10L',
    sku: 'DEMO-RC-10',
    category: 'Kitchen Appliances',
    description: 'Heavy-duty 10-liter catering & carinderya rice cooker with keep-warm.',
    selling_price: 3250,
    installment_price: 3600,
    initial_unit_cost: 2150,
    stock_level: 2,
    shelf_stock: 2,
    shelf_location: '3C-B5',
    is_on_sale: false,
    sale_price: null,
    is_featured: false,
    is_induction_ready: false,
  },
  {
    id: '00000000-0000-4000-a200-000000000007',
    name: 'Demo Roll-Top Chafing Dish 9L',
    sku: 'DEMO-CD-09',
    category: 'Dining & Serving',
    description: 'Mirror-finish stainless buffet food warmer with dual fuel holders.',
    selling_price: 2450,
    installment_price: 2750,
    initial_unit_cost: 1580,
    stock_level: 7,
    shelf_stock: 7,
    shelf_location: '4A-E1',
    is_on_sale: false,
    sale_price: null,
    is_featured: false,
    is_induction_ready: false,
  },
  {
    id: '00000000-0000-4000-a200-000000000008',
    name: 'Demo Digital Air Fryer 6.5L',
    sku: 'DEMO-AF-65',
    category: 'Kitchen Appliances',
    description: 'Touchscreen oil-free air fryer with viewing window and non-stick basket.',
    selling_price: 2690,
    installment_price: 2990,
    initial_unit_cost: 1720,
    stock_level: 11,
    shelf_stock: 11,
    shelf_location: '3C-B1',
    is_on_sale: true,
    sale_price: 2490,
    is_featured: true,
    is_induction_ready: false,
  },
  {
    id: '00000000-0000-4000-a200-000000000009',
    name: 'Demo Slim Spice & Bottle Rack 4-Tier',
    sku: 'DEMO-SR-04',
    category: 'Storage & Organizers',
    description: 'Rolling narrow gap kitchen trolley for condiments and cooking oils.',
    selling_price: 680,
    installment_price: 780,
    initial_unit_cost: 390,
    stock_level: 25,
    shelf_stock: 25,
    shelf_location: '3C-A4',
    is_on_sale: false,
    sale_price: null,
    is_featured: false,
    is_induction_ready: false,
  },
  {
    id: '00000000-0000-4000-a200-000000000010',
    name: 'Demo Steamer & Casserole Trio 30cm',
    sku: 'DEMO-ST-30',
    category: 'Cookware & Pots',
    description: '3-layer stainless steel steamer and soup pot combo.',
    selling_price: 1390,
    installment_price: 1550,
    initial_unit_cost: 840,
    stock_level: 12,
    shelf_stock: 12,
    shelf_location: '3C-D4',
    is_on_sale: false,
    sale_price: null,
    is_featured: false,
    is_induction_ready: true,
  },
];

export const DEMO_CUSTOMERS = [
  {
    id: '00000000-0000-4000-b000-000000000001',
    psid: 'demo_psid_1001',
    full_name: 'Elena Reyes (Sample)',
    mobile_number: '09170001101',
    email: 'elena.sample@negopinoy.example.com',
    address_line: '123 Mabini St, Brgy. Mariana, Quezon City',
    street_address: '123 Mabini St',
    barangay: 'Mariana',
    city: 'Quezon City',
    location_city: 'Quezon City',
    province: 'Metro Manila',
    region: 'NCR',
    postal_code: '1112',
    suki_tier: 'Newbie',
    preferred_payment: 'GCash',
    total_lifetime_spend: 5970,
    ai_summary_notes: 'Repeat kitchenware buyer; prefers GCash payment and fast Metro Manila delivery.',
  },
  {
    id: '00000000-0000-4000-b000-000000000002',
    psid: 'demo_psid_1002',
    full_name: 'Lorna Bautista (Sample)',
    mobile_number: '09170001102',
    email: 'lorna.sample@negopinoy.example.com',
    address_line: '45 Osmena Blvd, Brgy. Capitol Site, Cebu City',
    street_address: '45 Osmena Blvd',
    barangay: 'Capitol Site',
    city: 'Cebu City',
    location_city: 'Cebu City',
    province: 'Cebu',
    region: 'Region VII',
    postal_code: '6000',
    suki_tier: 'Newbie',
    preferred_payment: 'Lay-away',
    total_lifetime_spend: 2400,
    ai_summary_notes: 'Prefers Lay-away (hulugan) for larger home organizers.',
  },
  {
    id: '00000000-0000-4000-b000-000000000003',
    psid: 'demo_psid_1003',
    full_name: 'Teresita Cruz (Sample)',
    mobile_number: '09170001103',
    email: 'teresita.sample@negopinoy.example.com',
    address_line: '88 Bonifacio St, Brgy. Poblacion, Davao City',
    street_address: '88 Bonifacio St',
    barangay: 'Poblacion',
    city: 'Davao City',
    location_city: 'Davao City',
    province: 'Davao del Sur',
    region: 'Region XI',
    postal_code: '8000',
    suki_tier: 'Newbie',
    preferred_payment: 'COD',
    total_lifetime_spend: 3140,
    ai_summary_notes: 'Carinderya owner; buys induction cookware and commercial rice cookers via COD.',
  },
  {
    id: '00000000-0000-4000-b000-000000000004',
    psid: 'demo_psid_1004',
    full_name: 'Marisol Villanueva (Sample)',
    mobile_number: '09170001104',
    email: 'marisol.sample@negopinoy.example.com',
    address_line: '19 Rizal Ave, Brgy. San Roque, Marikina City',
    street_address: '19 Rizal Ave',
    barangay: 'San Roque',
    city: 'Marikina City',
    location_city: 'Marikina City',
    province: 'Metro Manila',
    region: 'NCR',
    postal_code: '1801',
    suki_tier: 'Newbie',
    preferred_payment: 'Bank Transfer',
    total_lifetime_spend: 4240,
    ai_summary_notes: 'Always asks for induction-ready pots and bundles.',
  },
  {
    id: '00000000-0000-4000-b000-000000000005',
    psid: 'demo_psid_1005',
    full_name: 'Rosario Mendoza (Sample)',
    mobile_number: '09170001105',
    email: null,
    address_line: '72 Luna St, Brgy. Sto. Rosario, Angeles City',
    street_address: '72 Luna St',
    barangay: 'Sto. Rosario',
    city: 'Angeles City',
    location_city: 'Angeles City',
    province: 'Pampanga',
    region: 'Region III',
    postal_code: '2009',
    suki_tier: 'Newbie',
    preferred_payment: 'COD',
    total_lifetime_spend: 2490,
    ai_summary_notes: 'Prefers SPX Express COD; afternoon delivery.',
  },
  {
    id: '00000000-0000-4000-b000-000000000006',
    psid: 'demo_psid_1006',
    full_name: 'Nora Dela Rosa (Sample)',
    mobile_number: '09170001106',
    email: null,
    address_line: '304 Aguirre Ave, BF Homes, Paranaque City',
    street_address: '304 Aguirre Ave',
    barangay: 'BF Homes',
    city: 'Paranaque City',
    location_city: 'Paranaque City',
    province: 'Metro Manila',
    region: 'NCR',
    postal_code: '1720',
    suki_tier: 'Newbie',
    preferred_payment: 'GCash',
    total_lifetime_spend: 3250,
    ai_summary_notes: 'Catering client; orders chafing dishes and large rice cookers.',
  },
  {
    id: '00000000-0000-4000-b000-000000000007',
    psid: 'demo_psid_1007',
    full_name: 'Gloria Navarro (Sample)',
    mobile_number: '09170001107',
    email: null,
    address_line: '14 Session Rd, Baguio City',
    street_address: '14 Session Rd',
    barangay: 'Session Road',
    city: 'Baguio City',
    location_city: 'Baguio City',
    province: 'Benguet',
    region: 'CAR',
    postal_code: '2600',
    suki_tier: 'Newbie',
    preferred_payment: 'Bank Transfer',
    total_lifetime_spend: 1890,
    ai_summary_notes: 'Provincial buyer; uses Victory Liner bus shipping for bulky items.',
  },
  {
    id: '00000000-0000-4000-b000-000000000008',
    psid: 'demo_psid_1008',
    full_name: 'Cynthia Pascual (Sample)',
    mobile_number: '09170001108',
    email: null,
    address_line: '56 Burgos St, Iloilo City',
    street_address: '56 Burgos St',
    barangay: 'Burgos',
    city: 'Iloilo City',
    location_city: 'Iloilo City',
    province: 'Iloilo',
    region: 'Region VI',
    postal_code: '5000',
    suki_tier: 'Newbie',
    preferred_payment: 'COD',
    total_lifetime_spend: 1450,
    ai_summary_notes: 'First-time appliance buyer.',
  },
];

export function daysAgoIso(days: number, hourUtc = 6): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}

export function daysFromNowIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(4, 0, 0, 0);
  return d.toISOString();
}

export interface DemoOrderFixture {
  id: string;
  customerIndex: number;
  status: string;
  payment_method: 'COD' | 'Full Payment' | 'Lay-away' | 'Installment';
  daysAgo: number;
  amount_paid: number;
  is_printed: boolean;
  tracking_number?: string;
  notes?: string;
  installment_months?: number;
  next_due_date_days?: number;
  items: Array<{ productIndex: number; quantity: number; unitPrice: number; isPacked: boolean }>;
  payment?: {
    id: string;
    method: string;
    amount: number;
    status: 'Verified' | 'Pending';
    reference: string;
  };
}

export const DEMO_ORDERS: DemoOrderFixture[] = [
  {
    id: '00000000-0000-4000-c000-000000000101',
    customerIndex: 0,
    status: 'Processing',
    payment_method: 'COD',
    daysAgo: 0,
    amount_paid: 0,
    is_printed: true,
    notes: '[DEMO-1001] Send today if ready.',
    items: [{ productIndex: 0, quantity: 1, unitPrice: 1590, isPacked: false }],
  },
  {
    id: '00000000-0000-4000-c000-000000000102',
    customerIndex: 2,
    status: 'Processing',
    payment_method: 'COD',
    daysAgo: 1,
    amount_paid: 0,
    is_printed: true,
    notes: '[DEMO-1002] COD via SPX Express.',
    items: [
      { productIndex: 4, quantity: 1, unitPrice: 890, isPacked: false },
      { productIndex: 8, quantity: 1, unitPrice: 680, isPacked: false },
    ],
  },
  {
    id: '00000000-0000-4000-c000-000000000103',
    customerIndex: 3,
    status: 'Processing',
    payment_method: 'Full Payment',
    daysAgo: 1,
    amount_paid: 2490,
    is_printed: false,
    notes: '[DEMO-1003] Paid via BDO transfer.',
    items: [{ productIndex: 7, quantity: 1, unitPrice: 2490, isPacked: false }],
    payment: {
      id: '00000000-0000-4000-d000-000000000201',
      method: 'Bank Transfer',
      amount: 2490,
      status: 'Verified',
      reference: 'DEMO-BDO-441201',
    },
  },
  {
    id: '00000000-0000-4000-c000-000000000104',
    customerIndex: 1,
    status: 'Picked (with issue)',
    payment_method: 'Lay-away',
    daysAgo: 2,
    amount_paid: 2400,
    is_printed: true,
    notes: '[DEMO-1004] Waiting for 6-Layer Dish Rack restock.',
    items: [{ productIndex: 2, quantity: 1, unitPrice: 2400, isPacked: false }],
    payment: {
      id: '00000000-0000-4000-d000-000000000202',
      method: 'GCash',
      amount: 2400,
      status: 'Verified',
      reference: 'DEMO-GC-901234',
    },
  },
  {
    id: '00000000-0000-4000-c000-000000000105',
    customerIndex: 5,
    status: 'Picked (with issue)',
    payment_method: 'Full Payment',
    daysAgo: 3,
    amount_paid: 3040,
    is_printed: true,
    notes: '[DEMO-1005] Dish rack short on shelf; partial items picked.',
    items: [
      { productIndex: 2, quantity: 1, unitPrice: 2150, isPacked: false },
      { productIndex: 4, quantity: 1, unitPrice: 890, isPacked: false },
    ],
    payment: {
      id: '00000000-0000-4000-d000-000000000203',
      method: 'GCash',
      amount: 3040,
      status: 'Verified',
      reference: 'DEMO-GC-901255',
    },
  },
  {
    id: '00000000-0000-4000-c000-000000000106',
    customerIndex: 4,
    status: 'Picked',
    payment_method: 'COD',
    daysAgo: 2,
    amount_paid: 0,
    is_printed: true,
    notes: '[DEMO-1006] Ready for Second Check.',
    items: [{ productIndex: 9, quantity: 1, unitPrice: 1390, isPacked: false }],
  },
  {
    id: '00000000-0000-4000-c000-000000000107',
    customerIndex: 6,
    status: 'Packed',
    payment_method: 'Full Payment',
    daysAgo: 3,
    amount_paid: 2450,
    is_printed: true,
    notes: '[DEMO-1007] Packed in double corrugated box.',
    items: [{ productIndex: 6, quantity: 1, unitPrice: 2450, isPacked: true }],
    payment: {
      id: '00000000-0000-4000-d000-000000000204',
      method: 'Bank Transfer',
      amount: 2450,
      status: 'Pending',
      reference: 'DEMO-BPI-772310',
    },
  },
  {
    id: '00000000-0000-4000-c000-000000000108',
    customerIndex: 7,
    status: 'For Shipping',
    payment_method: 'COD',
    daysAgo: 4,
    amount_paid: 0,
    is_printed: true,
    tracking_number: 'SPXPH000DEMO108',
    notes: '[DEMO-1008] Awaiting SPX rider pickup.',
    items: [{ productIndex: 1, quantity: 1, unitPrice: 1450, isPacked: true }],
  },
  {
    id: '00000000-0000-4000-c000-000000000109',
    customerIndex: 0,
    status: 'Shipped',
    payment_method: 'Full Payment',
    daysAgo: 5,
    amount_paid: 1750,
    is_printed: true,
    tracking_number: 'SPXPH000DEMO109',
    notes: '[DEMO-1009] In transit to Quezon City.',
    items: [{ productIndex: 3, quantity: 1, unitPrice: 1750, isPacked: true }],
    payment: {
      id: '00000000-0000-4000-d000-000000000205',
      method: 'GCash',
      amount: 1750,
      status: 'Verified',
      reference: 'DEMO-GC-901188',
    },
  },
  {
    id: '00000000-0000-4000-c000-000000000110',
    customerIndex: 2,
    status: 'Shipped',
    payment_method: 'COD',
    daysAgo: 6,
    amount_paid: 0,
    is_printed: true,
    tracking_number: 'SPXPH000DEMO110',
    notes: '[DEMO-1010] Out for delivery in Davao.',
    items: [{ productIndex: 0, quantity: 1, unitPrice: 1590, isPacked: true }],
  },
  {
    id: '00000000-0000-4000-c000-000000000111',
    customerIndex: 3,
    status: 'Completed',
    payment_method: 'Full Payment',
    daysAgo: 10,
    amount_paid: 1750,
    is_printed: true,
    tracking_number: 'SPXPH000DEMO111',
    notes: '[DEMO-1011] Delivered & confirmed.',
    items: [{ productIndex: 3, quantity: 1, unitPrice: 1750, isPacked: true }],
    payment: {
      id: '00000000-0000-4000-d000-000000000206',
      method: 'GCash',
      amount: 1750,
      status: 'Verified',
      reference: 'DEMO-GC-901102',
    },
  },
  {
    id: '00000000-0000-4000-c000-000000000112',
    customerIndex: 0,
    status: 'Completed',
    payment_method: 'Full Payment',
    daysAgo: 14,
    amount_paid: 2630,
    is_printed: true,
    tracking_number: 'SPXPH000DEMO112',
    notes: '[DEMO-1012] Repeat bundle order.',
    items: [
      { productIndex: 1, quantity: 1, unitPrice: 1450, isPacked: true },
      { productIndex: 4, quantity: 1, unitPrice: 890, isPacked: true },
      { productIndex: 8, quantity: 1, unitPrice: 290, isPacked: true },
    ],
    payment: {
      id: '00000000-0000-4000-d000-000000000207',
      method: 'Cash',
      amount: 2630,
      status: 'Verified',
      reference: 'DEMO-CASH-112',
    },
  },
  {
    id: '00000000-0000-4000-c000-000000000113',
    customerIndex: 4,
    status: 'Payment Received (COD)',
    payment_method: 'COD',
    daysAgo: 18,
    amount_paid: 2490,
    is_printed: true,
    tracking_number: 'SPXPH000DEMO113',
    notes: '[DEMO-1013] COD remittance settled.',
    items: [{ productIndex: 7, quantity: 1, unitPrice: 2490, isPacked: true }],
    payment: {
      id: '00000000-0000-4000-d000-000000000208',
      method: 'COD Payed',
      amount: 2490,
      status: 'Verified',
      reference: 'DEMO-COD-113',
    },
  },
  {
    id: '00000000-0000-4000-c000-000000000114',
    customerIndex: 5,
    status: 'Processing',
    payment_method: 'Lay-away',
    daysAgo: 7,
    amount_paid: 1000,
    is_printed: false,
    installment_months: 2,
    next_due_date_days: 7,
    notes: '[DEMO-1014] Hulugan 20%+ downpayment received; ships when fully paid.',
    items: [{ productIndex: 5, quantity: 1, unitPrice: 3600, isPacked: false }],
    payment: {
      id: '00000000-0000-4000-d000-000000000209',
      method: 'GCash',
      amount: 1000,
      status: 'Verified',
      reference: 'DEMO-GC-901299',
    },
  },
];

export const DEMO_EXPENSES = [
  { id: '00000000-0000-4000-e000-000000000001', daysAgo: 2, amount: 850, category: 'Packaging', description: 'Bubble wrap rolls and fragile tape (Sample)' },
  { id: '00000000-0000-4000-e000-000000000002', daysAgo: 6, amount: 1200, category: 'Shipping & Delivery', description: 'Local Lalamove terminal drop-off (Sample)' },
  { id: '00000000-0000-4000-e000-000000000003', daysAgo: 11, amount: 2400, category: 'Utilities', description: 'Warehouse electricity & internet (Sample)' },
  { id: '00000000-0000-4000-e000-000000000004', daysAgo: 15, amount: 650, category: 'Supplies', description: 'Thermal waybill stickers (Sample)' },
];

export const DEMO_AI_RULES = [
  { action_type: 'order_create', label: 'New Order (Create Order)', phase: 1, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.8, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'order_edit_items', label: 'Order Edit / Add-on', phase: 1, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.75, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'order_hold_or_reschedule', label: 'Hold / Reschedule / Combine Shipping', phase: 1, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.72, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'order_cancel', label: 'Order Cancellation', phase: 1, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.8, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'payment_proof', label: 'GCash / Bank Payment Proof', phase: 1, mode: 'stage_confirm', enabled: true, show_sales_popup: true, min_confidence: 0.72, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'payment_promise', label: 'Payment Promise / Follow-up Date', phase: 1, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.7, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'bus_shipping_request', label: 'Bus Shipping Request', phase: 2, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.75, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'chatbot_escalation', label: 'Needs Sales Reply (Chatbot Handoff)', phase: 2, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.5, auto_scan_enabled: false, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'damage_or_complaint', label: 'Damage / Return Case', phase: 2, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.75, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'delivery_or_order_note', label: 'Delivery / Receiver Note', phase: 2, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.72, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
  { action_type: 'waiting_prompt_reply', label: 'Reply to Waiting Prompt (RTS / Supplier / Hold)', phase: 2, mode: 'stage_confirm', enabled: true, show_sales_popup: false, min_confidence: 0.75, auto_scan_enabled: true, show_in_sales_tasks: true, guard_auto_close: false },
];

export const DEMO_CONVERSATION_LOGS = [
  { id: '00000000-0000-4000-f000-000000000001', customer_psid: 'demo_psid_1001', customer_name: 'Elena Reyes (Sample)', sender_type: 'customer', hoursAgo: 4, message_text: 'Hi po! Nag-send na ako ng ₱1,590 via GCash para sa Rice Barrel 25kg. Ref: DEMO-GC-902001.' },
  { id: '00000000-0000-4000-f000-000000000002', customer_psid: 'demo_psid_1001', customer_name: 'Elena Reyes (Sample)', sender_type: 'bot', hoursAgo: 3, message_text: 'Salamat po Ma\'am Elena! Na-forward ko na po sa aming team para ma-verify ang inyong GCash payment.' },
  { id: '00000000-0000-4000-f000-000000000003', customer_psid: 'demo_psid_1003', customer_name: 'Teresita Cruz (Sample)', sender_type: 'customer', hoursAgo: 5, message_text: 'Pa-order po ng 1pc Induction Stockpot Set 5pcs at 1pc Honeycomb Wok 34cm. COD po sa Davao address ko.' },
  { id: '00000000-0000-4000-f000-000000000004', customer_psid: 'demo_psid_1004', customer_name: 'Marisol Villanueva (Sample)', sender_type: 'customer', hoursAgo: 6, message_text: 'Pwede po ba magpa-add ng 1pc Slim Spice Rack 4-Tier sa open order ko?' },
  { id: '00000000-0000-4000-f000-000000000005', customer_psid: 'demo_psid_1002', customer_name: 'Lorna Bautista (Sample)', sender_type: 'customer', hoursAgo: 8, message_text: 'Ma\'am, pwede po bang i-hold muna ng 3 days yung shipping para sabay na sa next order ko?' },
  { id: '00000000-0000-4000-f000-000000000006', customer_psid: 'demo_psid_1002', customer_name: 'Lorna Bautista (Sample)', sender_type: 'agent', hoursAgo: 7, message_text: 'Noted po Ma\'am Lorna! I-check po namin agad sa system.' },
];

export interface DemoCopilotActionFixture {
  id: string;
  psid: string;
  customerIndex: number;
  orderId: string | null;
  sourceLogIds: string[];
  chatExcerpt: string;
  actionType: MessengerAiActionType;
  confidence: number;
  aiReasoning: string;
  summaryTaglish: string;
  draftReply: string;
  proposedPayload: ProposedActionPayload;
  openOrdersSnapshot: CopilotOpenOrderOption[];
}

export const DEMO_COPILOT_ACTIONS: DemoCopilotActionFixture[] = [
  {
    id: '00000000-0000-4000-f100-000000000001',
    psid: 'demo_psid_1001',
    customerIndex: 0,
    orderId: '00000000-0000-4000-c000-000000000101',
    sourceLogIds: ['00000000-0000-4000-f000-000000000001'],
    chatExcerpt: 'Elena Reyes: Hi po! Nag-send na ako ng ₱1,590 via GCash para sa Rice Barrel 25kg. Ref: DEMO-GC-902001.',
    actionType: 'payment_proof',
    confidence: 0.96,
    aiReasoning: 'Customer sent GCash payment confirmation matching open order total ₱1,590 with reference DEMO-GC-902001.',
    summaryTaglish: 'Nagpadala si Ma\'am Elena ng ₱1,590 GCash payment para sa Rice Barrel 25kg (Ref: DEMO-GC-902001).',
    draftReply: 'Thank you po Ma\'am Elena! Received and verified na po ang ₱1,590 GCash payment ninyo.',
    proposedPayload: {
      kind: 'payment_proof',
      orderId: '00000000-0000-4000-c000-000000000101',
      totalAmount: 1590,
      paymentMethod: 'GCash',
      referenceNumber: 'DEMO-GC-902001',
      receiverVerified: true,
      shares: [{ orderId: '00000000-0000-4000-c000-000000000101', amount: 1590 }],
      note: 'Demo sample GCash proof',
    },
    openOrdersSnapshot: [
      {
        id: '00000000-0000-4000-c000-000000000101',
        shortId: '00000101',
        status: 'Processing',
        orderDate: daysAgoIso(0),
        paymentMethod: 'COD',
        totalAmount: 1590,
        balanceDue: 1590,
        isPrinted: true,
        itemsSummary: '1x Demo Stainless Rice Barrel 25kg',
        items: [
          {
            productId: '00000000-0000-4000-a200-000000000001',
            productName: 'Demo Stainless Rice Barrel 25kg',
            quantity: 1,
            unitPrice: 1590,
          },
        ],
      },
    ],
  },
  {
    id: '00000000-0000-4000-f100-000000000002',
    psid: 'demo_psid_1003',
    customerIndex: 2,
    orderId: null,
    sourceLogIds: ['00000000-0000-4000-f000-000000000003'],
    chatExcerpt: 'Teresita Cruz: Pa-order po ng 1pc Induction Stockpot Set 5pcs at 1pc Honeycomb Wok 34cm. COD po sa Davao address ko.',
    actionType: 'order_create',
    confidence: 0.93,
    aiReasoning: 'Explicit order confirmation with quantities, product names, and COD payment method.',
    summaryTaglish: 'Bagong COD order mula kay Ma\'am Teresita: 1x Induction Stockpot Set 5pcs + 1x Honeycomb Wok 34cm.',
    draftReply: 'Sige po Ma\'am Teresita! Naka-encode na po ang COD order ninyo (₱2,640 total).',
    proposedPayload: {
      kind: 'order_create',
      paymentMethod: 'COD',
      items: [
        {
          productId: '00000000-0000-4000-a200-000000000004',
          productName: 'Demo Induction Stockpot Set 5pcs',
          quantity: 1,
          unitPrice: 1750,
          phraseUsed: '1pc Induction Stockpot Set 5pcs',
        },
        {
          productId: '00000000-0000-4000-a200-000000000005',
          productName: 'Demo Honeycomb Stainless Wok 34cm',
          quantity: 1,
          unitPrice: 890,
          phraseUsed: '1pc Honeycomb Wok 34cm',
        },
      ],
      note: 'COD to Davao address on file',
    },
    openOrdersSnapshot: [],
  },
  {
    id: '00000000-0000-4000-f100-000000000003',
    psid: 'demo_psid_1004',
    customerIndex: 3,
    orderId: '00000000-0000-4000-c000-000000000103',
    sourceLogIds: ['00000000-0000-4000-f000-000000000004'],
    chatExcerpt: 'Marisol Villanueva: Pwede po ba magpa-add ng 1pc Slim Spice Rack 4-Tier sa open order ko?',
    actionType: 'order_edit_items',
    confidence: 0.91,
    aiReasoning: 'Customer asked to add 1x Slim Spice Rack 4-Tier to her open Processing order.',
    summaryTaglish: 'Magpapa-dagdag si Ma\'am Marisol ng 1x Slim Spice & Bottle Rack 4-Tier sa kanyang open order.',
    draftReply: 'Yes po Ma\'am Marisol! Naidagdag na po namin ang Slim Spice Rack (₱680) sa order ninyo.',
    proposedPayload: {
      kind: 'order_edit_items',
      orderId: '00000000-0000-4000-c000-000000000103',
      createNewOrder: false,
      items: [
        {
          op: 'add',
          productId: '00000000-0000-4000-a200-000000000009',
          productName: 'Demo Slim Spice & Bottle Rack 4-Tier',
          quantity: 1,
          unitPrice: 680,
          phraseUsed: '1pc Slim Spice Rack 4-Tier',
        },
      ],
      note: 'Customer add-on request',
    },
    openOrdersSnapshot: [
      {
        id: '00000000-0000-4000-c000-000000000103',
        shortId: '00000103',
        status: 'Processing',
        orderDate: daysAgoIso(1),
        paymentMethod: 'Full Payment',
        totalAmount: 2490,
        balanceDue: 0,
        isPrinted: false,
        itemsSummary: '1x Demo Digital Air Fryer 6.5L',
        items: [
          {
            productId: '00000000-0000-4000-a200-000000000008',
            productName: 'Demo Digital Air Fryer 6.5L',
            quantity: 1,
            unitPrice: 2490,
          },
        ],
      },
    ],
  },
  {
    id: '00000000-0000-4000-f100-000000000004',
    psid: 'demo_psid_1002',
    customerIndex: 1,
    orderId: '00000000-0000-4000-c000-000000000104',
    sourceLogIds: ['00000000-0000-4000-f000-000000000005'],
    chatExcerpt: 'Lorna Bautista: Ma\'am, pwede po bang i-hold muna ng 3 days yung shipping para sabay na sa next order ko?',
    actionType: 'order_hold_or_reschedule',
    confidence: 0.89,
    aiReasoning: 'Customer requested holding shipment for 3 days to combine with her next order.',
    summaryTaglish: 'Pinapa-hold muna ni Ma\'am Lorna ng 3 days ang shipping para isabay sa next order niya.',
    draftReply: 'Noted po Ma\'am Lorna! Naka-hold na po ang order ninyo ng 3 days para maisabay.',
    proposedPayload: {
      kind: 'order_hold_or_reschedule',
      orderId: '00000000-0000-4000-c000-000000000104',
      holdKind: 'with_orders',
      shipVia: 'courier',
      checkOn: daysFromNowIso(3).slice(0, 10),
      withOrderIds: [],
      note: 'Hold 3 days to combine with next order',
    },
    openOrdersSnapshot: [],
  },
];
