import type { SupabaseClient } from '@supabase/supabase-js';
import type { AddOrNewOrderOption } from '@/lib/messenger-ai/new-order-rules';
import { OPEN_ORDER_STATUSES, phtToday } from '@/lib/shipping/ship-hold-rules';
import { maskAddress, maskPhPhone } from '@/lib/shop/shop-rules';
import {
  assertShopCustomerAccess,
  filterShopOrdersForAgent,
  isUuid,
  isValidPsid,
  sanitizePostgrestSearch,
  ShopOrderError,
} from './shop-order-access';
import { verifyShopOrderReceiptToken, verifyShopToken } from '@/lib/shop/shop-token';
import { buildMessengerPageUrl } from './shop-catalog-service';
import type {
  MessengerShopOrder,
  MessengerShopPaymentType,
  MessengerShopSourceChannel,
  ShopOrderItemSnapshot,
  ShopSessionContext,
  ShopVerificationChecks,
} from '@/types';

export function mapShopOrderRow(r: Record<string, unknown>): MessengerShopOrder {
  return {
    id: String(r.id),
    orderCode: String(r.order_code),
    idempotencyKey: r.idempotency_key ? String(r.idempotency_key) : null,
    psid: r.psid ? String(r.psid) : null,
    customerId: r.customer_id ? String(r.customer_id) : null,
    assignedAgentId: r.assigned_agent_id ? String(r.assigned_agent_id) : null,
    assignedAgentName: r.assigned_agent_name ? String(r.assigned_agent_name) : null,
    sourceChannel: (r.source_channel as MessengerShopSourceChannel) || 'messenger_link',
    linkSentById: r.link_sent_by_id ? String(r.link_sent_by_id) : null,
    linkSentByName: r.link_sent_by_name ? String(r.link_sent_by_name) : null,
    status: (r.status as MessengerShopOrder['status']) || 'pending_confirmation',
    items: Array.isArray(r.items_json) ? (r.items_json as ShopOrderItemSnapshot[]) : [],
    paymentType: (r.payment_type as MessengerShopPaymentType) || 'COD',
    includeInsurance: r.include_insurance !== false,
    subtotal: Number(r.subtotal || 0),
    insuranceFee: Number(r.insurance_fee || 0),
    estimatedTotal: Number(r.estimated_total || 0),
    receiverName: String(r.receiver_name || ''),
    receiverPhone: String(r.receiver_phone || ''),
    deliveryAddress: String(r.delivery_address || ''),
    customerNote: r.customer_note ? String(r.customer_note) : null,
    usedSavedDetails: Boolean(r.used_saved_details),
    verificationChecks: (r.verification_checks_json as ShopVerificationChecks) || {
      phoneValid: false,
      addressComplete: false,
      allVariantsValid: true,
      hasStopSelling: false,
      supplierFlagIds: [],
      hasOverdueInstallment: false,
      phoneMatchesLinkedCustomer: true,
      isReturningSuki: false,
      suggestedAddToOrderId: null,
      suggestedAddToShortId: null,
      needsAttentionReasons: [],
    },
    messengerConfirmStatus: (r.messenger_confirm_status as MessengerShopOrder['messengerConfirmStatus']) || 'pending',
    messengerConfirmSentAt: r.messenger_confirm_sent_at ? String(r.messenger_confirm_sent_at) : null,
    messengerConfirmMid: r.messenger_confirm_mid ? String(r.messenger_confirm_mid) : null,
    messengerConfirmError: r.messenger_confirm_error ? String(r.messenger_confirm_error) : null,
    customerConfirmedAt: r.customer_confirmed_at ? String(r.customer_confirmed_at) : null,
    customerConfirmedVia: (r.customer_confirmed_via as MessengerShopOrder['customerConfirmedVia']) || null,
    customerReplyExcerpt: r.customer_reply_excerpt ? String(r.customer_reply_excerpt) : null,
    convertedOrderId: r.converted_order_id ? String(r.converted_order_id) : null,
    conversionMode: (r.conversion_mode as MessengerShopOrder['conversionMode']) || null,
    reviewedById: r.reviewed_by_id ? String(r.reviewed_by_id) : null,
    reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    cancelReason: r.cancel_reason ? String(r.cancel_reason) : null,
    createdAt: String(r.created_at || new Date().toISOString()),
    updatedAt: String(r.updated_at || new Date().toISOString()),
  };
}

export interface ResolvedCustomerInternal {
  id: string;
  fullName: string | null;
  mobileNumber: string | null;
  fullAddress: string | null;
  assignedAgentId: string | null;
  assignedAgentName: string | null;
  isReturningSuki: boolean;
  hasOverdueInstallment: boolean;
  hasPastInstallment: boolean;
  preferredPayment: MessengerShopPaymentType | null;
  personaType: string | null;
  openOrders: AddOrNewOrderOption[];
}

function normalizePreferredPayment(
  raw: unknown,
  hasOverdueInstallment: boolean
): MessengerShopPaymentType | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('lay') || s.includes('20%')) return 'Lay-away';
  if (s.includes('install') || s.includes('hulug')) {
    return hasOverdueInstallment ? 'COD' : 'Installment';
  }
  if (s.includes('full') || s.includes('gcash') || s.includes('bank')) return 'Full Payment';
  if (s.includes('cod') || s.includes('cash')) return 'COD';
  return null;
}

function personaGreetingTagline(personaType: string | null): string {
  switch (personaType) {
    case 'nanay_home':
      return 'Mga subok at matibay na gamit sa bahay at kusina';
    case 'small_negosyo':
      return 'Heavy-duty at pang-matagalang gamit para sa negosyo mo';
    case 'ofw_sender':
      return 'Maasahang padala para sa pamilya mo sa Pinas — COD o GCash';
    case 'reseller':
      return 'Fast-moving at ready-to-ship na stocks para sa’yo';
    case 'gift_buyer':
      return 'Magagandang pang-regalo — quality-checked bago i-pack';
    default:
      return 'COD Nationwide · 20% Lay-away · Subok na Quality';
  }
}

export async function resolveInternalCustomer(
  supabase: SupabaseClient,
  psid: string | null,
  customerIdHint?: string | null
): Promise<ResolvedCustomerInternal | null> {
  let custRow: Record<string, unknown> | null = null;
  const custCols =
    'id, full_name, mobile_number, address_line, street_address, barangay, city, province, assigned_agent_id, assigned_agent_name, preferred_payment';
  if (customerIdHint) {
    const { data } = await supabase
      .from('customers')
      .select(custCols)
      .eq('id', customerIdHint)
      .maybeSingle();
    custRow = data as Record<string, unknown> | null;
  }
  if (!custRow && psid) {
    const { data } = await supabase
      .from('customers')
      .select(custCols)
      .eq('psid', psid)
      .maybeSingle();
    custRow = data as Record<string, unknown> | null;
  }
  if (!custRow?.id) return null;

  const customerId = String(custRow.id);
  const [ordRes, profRes] = await Promise.all([
    supabase
      .from('orders')
      .select('id, status, payment_method, is_printed, balance_due, next_due_date')
      .eq('customer_id', customerId)
      .neq('status', 'Cancelled')
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('customer_profiles')
      .select('persona_type, buying_style')
      .eq('customer_id', customerId)
      .maybeSingle(),
  ]);
  const ordRows = ordRes.data;

  const today = phtToday();
  const orders = (ordRows ?? []) as Array<Record<string, unknown>>;
  const isReturningSuki = orders.some((o) =>
    ['Shipped', 'Completed', 'Payment Received (COD)', 'Delivered'].includes(String(o.status || ''))
  );
  const hasPastInstallment = orders.some((o) => o.payment_method === 'Installment');
  const hasOverdueInstallment = orders.some(
    (o) =>
      o.payment_method === 'Installment' &&
      Number(o.balance_due || 0) > 0 &&
      o.next_due_date != null &&
      String(o.next_due_date).slice(0, 10) < today &&
      !['Shipped', 'Completed', 'Delivered', 'Returned'].includes(String(o.status || ''))
  );
  const openOrders: AddOrNewOrderOption[] = orders
    .filter((o) => OPEN_ORDER_STATUSES.includes(String(o.status || '')))
    .map((o) => ({
      id: String(o.id),
      shortId: `#${String(o.id).slice(0, 7).toUpperCase()}`,
      status: String(o.status || ''),
      paymentMethod: String(o.payment_method || 'COD'),
      isPrinted: Boolean(o.is_printed),
    }));

  const structuredAddr = [custRow.street_address, custRow.barangay, custRow.city, custRow.province]
    .filter(Boolean)
    .map(String)
    .join(', ');
  const fullAddress = structuredAddr || (custRow.address_line ? String(custRow.address_line).trim() : null);

  const profileRow = profRes.data as {
    persona_type?: string | null;
    buying_style?: { paymentPreference?: string | null; payment_preference?: string | null } | null;
  } | null;
  const personaType = profileRow?.persona_type ? String(profileRow.persona_type) : null;
  const stylePref =
    profileRow?.buying_style?.paymentPreference ??
    profileRow?.buying_style?.payment_preference ??
    null;
  const preferredPayment = normalizePreferredPayment(
    custRow.preferred_payment ?? stylePref,
    hasOverdueInstallment
  );

  return {
    id: customerId,
    fullName: custRow.full_name ? String(custRow.full_name).trim() : null,
    mobileNumber: custRow.mobile_number ? String(custRow.mobile_number).trim() : null,
    fullAddress: fullAddress || null,
    assignedAgentId: custRow.assigned_agent_id ? String(custRow.assigned_agent_id) : null,
    assignedAgentName: custRow.assigned_agent_name ? String(custRow.assigned_agent_name) : null,
    isReturningSuki,
    hasOverdueInstallment,
    hasPastInstallment,
    preferredPayment,
    personaType,
    openOrders,
  };
}

export async function resolveShopSession(
  supabase: SupabaseClient,
  token: string | null | undefined
): Promise<ShopSessionContext> {
  const verified = verifyShopToken(token);
  if (!verified) {
    return {
      valid: false,
      hasPsid: false,
      firstName: null,
      hasSavedDetails: false,
      maskedPhone: null,
      maskedAddress: null,
      isReturningSuki: false,
      hasOverdueInstallment: false,
      preferredPayment: null,
      greetingTagline: personaGreetingTagline(null),
    };
  }
  const cust = await resolveInternalCustomer(supabase, verified.p, verified.c);
  const firstName = cust?.fullName ? cust.fullName.split(/\s+/)[0] || null : null;
  const hasSavedDetails = Boolean(cust?.fullName && cust?.mobileNumber && cust?.fullAddress);
  return {
    valid: true,
    hasPsid: true,
    firstName,
    hasSavedDetails,
    maskedPhone: hasSavedDetails ? maskPhPhone(cust?.mobileNumber) : null,
    maskedAddress: hasSavedDetails ? maskAddress(cust?.fullAddress) : null,
    isReturningSuki: cust?.isReturningSuki ?? false,
    hasOverdueInstallment: cust?.hasOverdueInstallment ?? false,
    hasPastInstallment: cust?.hasPastInstallment ?? false,
    preferredPayment: cust?.preferredPayment ?? null,
    greetingTagline: personaGreetingTagline(cust?.personaType ?? null),
  };
}

export async function getPublicShopOrderStatus(
  supabase: SupabaseClient,
  orderCode: string,
  token?: string | null,
  receiptToken?: string | null
) {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  if (!cleanCode) return null;
  const { data } = await supabase
    .from('messenger_shop_orders')
    .select('*')
    .eq('order_code', cleanCode)
    .maybeSingle();
  if (!data) return null;
  const order = mapShopOrderRow(data as Record<string, unknown>);
  const verified = verifyShopToken(token);
  const ownsToken = Boolean(verified && order.psid && verified.p === order.psid);
  const hasReceipt = verifyShopOrderReceiptToken(receiptToken, order.orderCode);
  if (!ownsToken && !hasReceipt) {
    return null;
  }
  return {
    orderCode: order.orderCode,
    status: order.status,
    paymentType: order.paymentType,
    includeInsurance: order.includeInsurance,
    subtotal: order.subtotal,
    insuranceFee: order.insuranceFee,
    estimatedTotal: order.estimatedTotal,
    items: order.items,
    receiverFirstName: order.receiverName.split(/\s+/)[0] || order.receiverName,
    maskedPhone: maskPhPhone(order.receiverPhone),
    maskedAddress: maskAddress(order.deliveryAddress),
    messengerConfirmStatus: order.messengerConfirmStatus,
    ownsToken,
    messengerFallbackUrl: buildMessengerPageUrl(`CONFIRM ${order.orderCode}`),
    createdAt: order.createdAt,
  };
}

export async function listMessengerShopOrders(
  supabase: SupabaseClient,
  filter: {
    status?: string;
    customerId?: string;
    psid?: string;
    search?: string;
    limit?: number;
    allowedAgentIds?: Set<string>;
  } = {}
): Promise<MessengerShopOrder[]> {
  let query = supabase
    .from('messenger_shop_orders')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(Math.min(100, Math.max(1, Number(filter.limit || 50))));

  if (filter.status && filter.status !== 'all') {
    if (filter.status === 'open') {
      query = query.in('status', ['pending_confirmation', 'customer_confirmed', 'needs_attention']);
    } else {
      query = query.eq('status', filter.status);
    }
  }
  const cleanCustId = isUuid(filter.customerId) ? filter.customerId!.trim() : null;
  const cleanPsid = isValidPsid(filter.psid) ? filter.psid!.trim() : null;
  if ((filter.customerId || filter.psid) && !cleanCustId && !cleanPsid) {
    return [];
  }
  if (cleanCustId && cleanPsid) {
    query = query.or(`customer_id.eq.${cleanCustId},psid.eq.${cleanPsid}`);
  } else if (cleanCustId) {
    query = query.eq('customer_id', cleanCustId);
  } else if (cleanPsid) {
    query = query.eq('psid', cleanPsid);
  }
  if (filter.search?.trim()) {
    const q = sanitizePostgrestSearch(filter.search);
    if (q) {
      query = query.or(`order_code.ilike.%${q}%,receiver_name.ilike.%${q}%,receiver_phone.ilike.%${q}%`);
    }
  }

  const { data, error } = await query;
  if (error) throw error;
  const mapped = ((data ?? []) as Array<Record<string, unknown>>).map(mapShopOrderRow);
  return filterShopOrdersForAgent(supabase, mapped, filter.allowedAgentIds);
}

export async function cancelMessengerShopOrder(
  supabase: SupabaseClient,
  shopOrderId: string,
  caller: { id: string; name: string; isManagement?: boolean },
  reason?: string
): Promise<MessengerShopOrder> {
  const { data: existing, error } = await supabase
    .from('messenger_shop_orders')
    .select('*')
    .eq('id', shopOrderId)
    .maybeSingle();
  if (error || !existing) throw new ShopOrderError('Web order not found.', 404);

  const row = mapShopOrderRow(existing as Record<string, unknown>);
  if (row.status === 'converted') {
    throw new ShopOrderError('This web order was already converted into a POS order.', 409);
  }
  await assertShopCustomerAccess(supabase, caller, {
    customerId: row.customerId,
    psid: row.psid,
    assignedAgentId: row.assignedAgentId,
  });

  const { data: updated, error: updErr } = await supabase
    .from('messenger_shop_orders')
    .update({
      status: 'cancelled',
      cancel_reason: reason?.trim() || `Cancelled by ${caller.name}`,
      reviewed_by_id: caller.id,
      reviewed_by_name: caller.name,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', shopOrderId)
    .select('*')
    .single();
  if (updErr) throw updErr;
  return mapShopOrderRow(updated as Record<string, unknown>);
}
