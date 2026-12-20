import type { SupabaseClient } from '@supabase/supabase-js';
import type { CustomerLifeClue } from '@/types';
import { phtToday } from '@/lib/shipping/ship-hold-rules';
import { filterActiveLifeClues, formatLifeClueForPrompt } from './chatbot-life-notes';

/** The linked customer's profile and open orders for the inquiry chatbot (split from chatbot-retrieval-service.ts). */
const SPX_DEFAULT_RIDER_RE = /kuya wag nyo po sabihin/i;

export interface CustomerOrderContextItem {
  id: string;
  shortId: string;
  orderDate: string;
  status: string;
  paymentMethod: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  nextDueDate: string | null;
  monthlyPayment: number | null;
  trackingNumber: string | null;
  shippedAt: string | null;
  itemsSummary: string;
}

export interface RetrievedCustomerProfile {
  id: string;
  fullName: string | null;
  sukiTier: string | null;
  stoveType: string | null;
  familySize: string | null;
  specialtyCuisine: string | null;
  preferredPayment: string | null;
  preferredHonorific: string | null;
  mobileNumber: string | null;
  deliveryAddress: string | null;
  storeCredit: number;
  personaType: string | null;
  personaLabel: string | null;
  personaSummary: string | null;
  interests: string[];
  priceTier: string | null;
  shippingPreference: string | null;
  paydayPattern: string | null;
  lifeClues: string[];
  objectionsAndPainPoints: string[];
  unboughtInquiries: string[];
  salesTips: string[];
  hasOverdueLayaway: boolean;
  hasCompletedInstallment: boolean;
  orders: CustomerOrderContextItem[];
}

export async function loadCustomerContext(
  supabase: SupabaseClient,
  psid: string,
  customerIdOverride?: string | null
): Promise<RetrievedCustomerProfile | null> {
  let custRow: Record<string, unknown> | null = null;
  if (customerIdOverride) {
    const { data } = await supabase
      .from('customers')
      .select('id, full_name, suki_tier, stove_type, family_size, specialty_cuisine, preferred_payment, preferred_honorific, mobile_number, address_line, city, province, store_credit')
      .eq('id', customerIdOverride)
      .maybeSingle();
    custRow = data as Record<string, unknown> | null;
  } else if (psid) {
    const { data } = await supabase
      .from('customers')
      .select('id, full_name, suki_tier, stove_type, family_size, specialty_cuisine, preferred_payment, preferred_honorific, mobile_number, address_line, city, province, store_credit')
      .eq('psid', psid)
      .maybeSingle();
    custRow = data as Record<string, unknown> | null;
  }

  if (!custRow?.id) return null;
  const customerId = String(custRow.id);

  const [profileRes, ordersRes, completedInstRes] = await Promise.all([
    supabase
      .from('customer_profiles')
      .select('persona_type, persona_label, summary, interests, buying_style, life_clues, objections_and_pain_points, unbought_inquiries, sales_tips, next_action_type')
      .eq('customer_id', customerId)
      .maybeSingle(),
    supabase
      .from('orders')
      .select('id, order_date, status, payment_method, total_amount, amount_paid, balance_due, next_due_date, monthly_payment, tracking_number, shipped_at, delivery_instructions, order_items(quantity, products(name))')
      .eq('customer_id', customerId)
      .neq('status', 'Cancelled')
      .order('order_date', { ascending: false })
      .limit(8),
    supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('customer_id', customerId)
      .eq('payment_method', 'Installment')
      .not('status', 'in', '("Cancelled","Returned")')
      .lte('balance_due', 0.01)
      .gt('amount_paid', 0),
  ]);

  const today = phtToday();
  const orders: CustomerOrderContextItem[] = ((ordersRes.data || []) as Array<Record<string, unknown>>).map((o) => {
    const rawItems = Array.isArray(o.order_items) ? (o.order_items as Array<Record<string, unknown>>) : [];
    const itemsSummary = rawItems
      .map((it) => {
        const prod = it.products as { name?: string } | null;
        return `${Number(it.quantity || 1)}x ${prod?.name || 'Item'}`;
      })
      .join(', ');
    return {
      id: String(o.id),
      shortId: `#${String(o.id).slice(0, 7).toUpperCase()}`,
      orderDate: String(o.order_date || '').slice(0, 10),
      status: String(o.status || ''),
      paymentMethod: String(o.payment_method || ''),
      totalAmount: Number(o.total_amount || 0),
      amountPaid: Number(o.amount_paid || 0),
      balanceDue: Number(o.balance_due || 0),
      nextDueDate: o.next_due_date ? String(o.next_due_date).slice(0, 10) : null,
      monthlyPayment: o.monthly_payment != null ? Number(o.monthly_payment) : null,
      trackingNumber: o.tracking_number ? String(o.tracking_number) : null,
      shippedAt: o.shipped_at ? String(o.shipped_at).slice(0, 10) : null,
      itemsSummary,
    };
  });

  // Owner 2026-12-01: Lay-away is flexible and okay to pitch; only overdue Installments block pitching.
  const hasOverdueLayaway = orders.some(
    (o) =>
      o.paymentMethod === 'Installment' &&
      o.balanceDue > 0 &&
      o.nextDueDate !== null &&
      o.nextDueDate < today &&
      !['Shipped', 'Completed', 'Delivered', 'Returned'].includes(o.status)
  );
  // Owner 2026-12-19: Only customers who have gotten & fully paid a 1st Installment unlock cash-price (0% interest) on their next installment.
  const hasCompletedInstallment =
    Number(completedInstRes.count || 0) > 0 ||
    orders.some(
      (o) =>
        o.paymentMethod === 'Installment' &&
        o.status !== 'Cancelled' &&
        o.status !== 'Returned' &&
        o.balanceDue <= 0.01 &&
        o.amountPaid > 0
    );

  // Strip internal SPX rider reminder if address/note ever references it.
  const addressParts = [custRow.address_line, custRow.city, custRow.province]
    .filter((v) => v && !SPX_DEFAULT_RIDER_RE.test(String(v)))
    .map(String);

  const buyingStyle = (profileRes.data?.buying_style && typeof profileRes.data.buying_style === 'object'
    ? profileRes.data.buying_style
    : {}) as Record<string, unknown>;
  const rawClues = Array.isArray(profileRes.data?.life_clues) ? profileRes.data.life_clues : [];
  const normalizedClues: CustomerLifeClue[] = rawClues
    .map((c): CustomerLifeClue | null => {
      if (c && typeof c === 'object') {
        const obj = c as CustomerLifeClue;
        return obj.clue && String(obj.clue).trim() ? obj : null;
      }
      const text = String(c || '').trim();
      return text ? { clue: text, evidence: '' } : null;
    })
    .filter((c): c is CustomerLifeClue => Boolean(c));
  const lifeClues = filterActiveLifeClues(normalizedClues, today)
    .map(formatLifeClueForPrompt)
    .slice(0, 6);
  const rawUnbought = Array.isArray(profileRes.data?.unbought_inquiries) ? profileRes.data.unbought_inquiries : [];
  const unboughtInquiries = rawUnbought
    .map((u) => (u && typeof u === 'object' ? String((u as Record<string, unknown>).item || '').trim() : String(u || '').trim()))
    .filter(Boolean)
    .slice(0, 4);
  // buying_style is saved camelCase (customer-profile-service writes CustomerBuyingStyle);
  // snake_case is only the AI's raw JSON shape, kept as a fallback.
  const styleStr = (camel: string, snake: string): string | null => {
    const v = buyingStyle[camel] ?? buyingStyle[snake];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  const toList = (v: unknown, max: number) =>
    Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean).slice(0, max) : [];

  return {
    id: customerId,
    fullName: custRow.full_name ? String(custRow.full_name) : null,
    sukiTier: custRow.suki_tier ? String(custRow.suki_tier) : null,
    stoveType: custRow.stove_type ? String(custRow.stove_type) : null,
    familySize: custRow.family_size ? String(custRow.family_size) : null,
    specialtyCuisine: custRow.specialty_cuisine ? String(custRow.specialty_cuisine) : null,
    preferredPayment: custRow.preferred_payment ? String(custRow.preferred_payment) : null,
    preferredHonorific: custRow.preferred_honorific ? String(custRow.preferred_honorific) : null,
    mobileNumber: custRow.mobile_number ? String(custRow.mobile_number) : null,
    deliveryAddress: addressParts.length ? addressParts.join(', ') : null,
    storeCredit: Number(custRow.store_credit || 0),
    personaType: profileRes.data?.persona_type ? String(profileRes.data.persona_type) : null,
    personaLabel: profileRes.data?.persona_label ? String(profileRes.data.persona_label) : null,
    personaSummary: profileRes.data?.summary ? String(profileRes.data.summary) : null,
    interests: toList(profileRes.data?.interests, 5),
    priceTier: styleStr('priceTier', 'price_tier'),
    shippingPreference: styleStr('shippingPreference', 'shipping_preference'),
    paydayPattern: styleStr('paydayPattern', 'payday_pattern'),
    lifeClues,
    objectionsAndPainPoints: toList(profileRes.data?.objections_and_pain_points, 4),
    unboughtInquiries,
    salesTips: toList(profileRes.data?.sales_tips, 3),
    hasOverdueLayaway,
    hasCompletedInstallment,
    orders,
  };
}
