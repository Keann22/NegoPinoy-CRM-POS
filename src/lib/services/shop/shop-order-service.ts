import type { SupabaseClient } from '@supabase/supabase-js';
import { decideAddOrNew } from '@/lib/messenger-ai/new-order-rules';
import { buildPriceList, defaultPriceType, resolvePrice, selectWithPriceColumns } from '@/lib/pricing';
import { saveBotSentLogRow } from '@/lib/services/chatbot/chatbot-auto-dispatch';
import { sendMessengerReply } from '@/lib/services/chatbot/messenger-send-service';
import { normalizePhMobile } from '@/lib/services/customers/ph-address-normalizer';
import { listActiveFlags } from '@/lib/services/supplier-stock/supplier-flag-service';
import {
  evaluateOrderVerificationChecks,
  formatMessengerOrderSummary,
  generateShopOrderCode,
} from '@/lib/shop/shop-rules';
import { verifyShopToken } from '@/lib/shop/shop-token';
import { checkOrderAgainstFlags } from '@/lib/supplier-stock/order-flag-check';
import type {
  MessengerShopOrder,
  MessengerShopPaymentType,
  MessengerShopSourceChannel,
  ShopOrderItemSnapshot,
} from '@/types';
import { buildMessengerPageUrl } from './shop-catalog-service';
import {
  getPublicShopOrderStatus,
  mapShopOrderRow,
  resolveInternalCustomer,
  resolveShopSession,
} from './shop-order-session';

export { getPublicShopOrderStatus, mapShopOrderRow, resolveShopSession };

export class ShopOrderError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface SubmitShopOrderInput {
  token?: string | null;
  idempotencyKey?: string | null;
  items: Array<{ productId: string; quantity: number }>;
  paymentType: MessengerShopPaymentType;
  includeInsurance?: boolean;
  useSavedDetails?: boolean;
  receiverName?: string;
  receiverPhone?: string;
  deliveryAddress?: string;
  customerNote?: string;
}

const VALID_PAYMENT_TYPES = new Set<MessengerShopPaymentType>([
  'COD',
  'Lay-away',
  'Installment',
  'Full Payment',
]);

export async function submitMessengerShopOrder(
  supabase: SupabaseClient,
  input: SubmitShopOrderInput
): Promise<{ order: MessengerShopOrder; messengerFallbackUrl: string }> {
  const idemp = input.idempotencyKey?.trim() || null;
  if (idemp) {
    const { data: existing } = await supabase
      .from('messenger_shop_orders')
      .select('*')
      .eq('idempotency_key', idemp)
      .maybeSingle();
    if (existing) {
      const mapped = mapShopOrderRow(existing as Record<string, unknown>);
      return {
        order: mapped,
        messengerFallbackUrl: buildMessengerPageUrl(`CONFIRM ${mapped.orderCode}`),
      };
    }
  }

  if (!VALID_PAYMENT_TYPES.has(input.paymentType)) {
    throw new ShopOrderError('Invalid payment method.', 400);
  }
  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 30) {
    throw new ShopOrderError('Please add between 1 and 30 items to your cart.', 400);
  }

  const verified = verifyShopToken(input.token);
  const psid = verified?.p ?? null;
  const cust = verified ? await resolveInternalCustomer(supabase, psid, verified.c) : null;

  const receiverName = input.useSavedDetails && cust?.fullName
    ? cust.fullName
    : String(input.receiverName || '').trim();
  const rawPhone = input.useSavedDetails && cust?.mobileNumber
    ? cust.mobileNumber
    : String(input.receiverPhone || '').trim();
  const deliveryAddress = input.useSavedDetails && cust?.fullAddress
    ? cust.fullAddress
    : String(input.deliveryAddress || '').trim();

  if (!receiverName || receiverName.length < 2) {
    throw new ShopOrderError('Please enter your full name.', 400);
  }
  const normPhone = normalizePhMobile(rawPhone);
  if (!normPhone) {
    throw new ShopOrderError('Please enter a valid 11-digit PH mobile number (e.g. 09171234567).', 400);
  }
  if (!deliveryAddress || deliveryAddress.length < 10) {
    throw new ShopOrderError('Please enter your complete delivery address (barangay, city, province).', 400);
  }
  const localPhone = normPhone.length === 10 ? `0${normPhone}` : normPhone;

  // Rate limit: max 5 submissions in 10 minutes per PSID or phone.
  const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
  const rateQuery = psid
    ? supabase.from('messenger_shop_orders').select('id', { count: 'exact', head: true }).eq('psid', psid).gte('created_at', tenMinAgo)
    : supabase.from('messenger_shop_orders').select('id', { count: 'exact', head: true }).eq('receiver_phone', localPhone).gte('created_at', tenMinAgo);
  const { count: recentCount } = await rateQuery;
  if (Number(recentCount || 0) >= 5) {
    throw new ShopOrderError('Too many order attempts. Please wait a few minutes or message us in Messenger.', 429);
  }

  // Aggregate duplicate lines and verify exact variants server-side.
  const qtyByProduct = new Map<string, number>();
  for (const line of input.items) {
    const pid = String(line.productId || '').trim();
    const qty = Math.round(Number(line.quantity || 0));
    if (!pid || !Number.isFinite(qty) || qty < 1 || qty > 99) {
      throw new ShopOrderError('Each item must have a valid quantity (1-99).', 400);
    }
    qtyByProduct.set(pid, Math.min(99, (qtyByProduct.get(pid) ?? 0) + qty));
  }
  const productIds = Array.from(qtyByProduct.keys());

  const [{ data: childRows }, { data: prodRows }, activeFlags] = await Promise.all([
    supabase.from('products').select('parent_id').in('parent_id', productIds).limit(1),
    selectWithPriceColumns((cols) =>
      supabase.from('products').select(`id, name, variant_name, images, ${cols}`).in('id', productIds)
    ),
    listActiveFlags(supabase, productIds),
  ]);

  if (childRows && childRows.length > 0) {
    throw new ShopOrderError('Please select a specific size/color variant before placing your order.', 400);
  }

  const flagsByProduct = Object.fromEntries(activeFlags.map((f) => [f.productId, f]));
  const flagCheck = checkOrderAgainstFlags(
    productIds.map((pid) => ({
      productId: pid,
      productName: flagsByProduct[pid]?.productName || pid,
      quantity: qtyByProduct.get(pid) ?? 1,
      supplierFlagAck: true,
    })),
    [],
    flagsByProduct
  );
  if (flagCheck.error) {
    throw new ShopOrderError(flagCheck.error, 409);
  }

  const prodMap = new Map(
    ((prodRows ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
  );
  const isInstallmentFirstTimer = input.paymentType === 'Installment' && !(cust?.hasPastInstallment ?? false);

  const itemsSnapshot: ShopOrderItemSnapshot[] = [];
  for (const [pid, qty] of qtyByProduct.entries()) {
    const raw = prodMap.get(pid);
    if (!raw) throw new ShopOrderError('One of the selected items is no longer available.', 400);
    const list = buildPriceList({
      selling_price: Number(raw.selling_price) || 0,
      sale_price: raw.sale_price != null ? Number(raw.sale_price) : null,
      is_on_sale: Boolean(raw.is_on_sale),
      ads_price: raw.ads_price != null ? Number(raw.ads_price) : null,
      live_price: raw.live_price != null ? Number(raw.live_price) : null,
      installment_price: raw.installment_price != null ? Number(raw.installment_price) : null,
    });
    if (list.regular <= 0) throw new ShopOrderError('Selected item has no active price.', 400);
    const pt = isInstallmentFirstTimer && list.installment != null ? 'installment' : defaultPriceType(list);
    const unitPrice = resolvePrice(list, pt);
    const images = Array.isArray(raw.images) ? (raw.images as string[]) : [];
    itemsSnapshot.push({
      productId: pid,
      productName: String(raw.name || ''),
      variantLabel: raw.variant_name ? String(raw.variant_name) : null,
      quantity: qty,
      unitPrice,
      installmentUnitPrice: list.installment,
      priceType: pt,
      lineTotal: Math.round(unitPrice * qty * 100) / 100,
      imageUrl: images[0] || null,
    });
  }

  const includeInsurance = input.includeInsurance !== false;
  const subtotal = Math.round(itemsSnapshot.reduce((s, i) => s + i.lineTotal, 0) * 100) / 100;
  const insuranceFee = includeInsurance ? Math.round(subtotal * 0.01 * 100) / 100 : 0;
  const estimatedTotal = Math.round((subtotal + insuranceFee) * 100) / 100;

  let phoneMatchesLinkedCustomer = true;
  if (cust?.id && !input.useSavedDetails) {
    const tail10 = normPhone.slice(-10);
    const { data: otherCust } = await supabase
      .from('customers')
      .select('id, mobile_number')
      .neq('id', cust.id)
      .ilike('mobile_number', `%${tail10.slice(-7)}%`)
      .limit(5);
    if ((otherCust ?? []).some((c) => normalizePhMobile(String(c.mobile_number || '')) === normPhone)) {
      phoneMatchesLinkedCustomer = false;
    }
  }

  const addOrNew = cust ? decideAddOrNew(cust.openOrders) : null;
  const checks = evaluateOrderVerificationChecks({
    phone: normPhone,
    address: deliveryAddress,
    allVariantsValid: true,
    hasStopSelling: false,
    supplierFlagIds: flagCheck.agreedProductIds,
    hasOverdueInstallment: cust?.hasOverdueInstallment ?? false,
    phoneMatchesLinkedCustomer,
    isReturningSuki: cust?.isReturningSuki ?? false,
    paymentType: input.paymentType,
    suggestedAddToOrderId: addOrNew?.canAddToOrderId ?? null,
    suggestedAddToShortId: addOrNew?.canAddShortId ?? null,
  });

  const sourceChannel: MessengerShopSourceChannel =
    verified?.s === 'bot' ? 'chatbot_link' : verified?.s === 'sales' ? 'sales_link' : 'direct_shop';

  let inserted: Record<string, unknown> | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const orderCode = generateShopOrderCode();
    const { data, error } = await supabase
      .from('messenger_shop_orders')
      .insert({
        order_code: orderCode,
        idempotency_key: idemp,
        psid,
        customer_id: cust?.id ?? null,
        assigned_agent_id: cust?.assignedAgentId ?? verified?.a ?? null,
        assigned_agent_name: cust?.assignedAgentName ?? verified?.n ?? null,
        source_channel: sourceChannel,
        link_sent_by_id: verified?.a ?? null,
        link_sent_by_name: verified?.n ?? null,
        status: checks.needsAttentionReasons.length > 0 ? 'needs_attention' : 'pending_confirmation',
        items_json: itemsSnapshot,
        payment_type: input.paymentType,
        include_insurance: includeInsurance,
        subtotal,
        insurance_fee: insuranceFee,
        estimated_total: estimatedTotal,
        receiver_name: receiverName,
        receiver_phone: localPhone,
        delivery_address: deliveryAddress,
        customer_note: input.customerNote?.trim() ? input.customerNote.trim().slice(0, 400) : null,
        used_saved_details: Boolean(input.useSavedDetails && cust?.fullAddress),
        verification_checks_json: checks,
        messenger_confirm_status: psid ? 'pending' : 'no_psid',
      })
      .select('*')
      .single();

    if (!error && data) {
      inserted = data as Record<string, unknown>;
      break;
    }
    if (error?.code !== '23505') throw error;
  }
  if (!inserted) {
    throw new ShopOrderError('Could not generate a unique order code. Please try again.', 500);
  }

  let order = mapShopOrderRow(inserted);

  // Immediately send Messenger Order Summary via Pancake if linked PSID is inside 24h window.
  if (psid) {
    const { data: lastMsg } = await supabase
      .from('conversation_logs')
      .select('created_at')
      .eq('customer_psid', psid)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const summaryText = formatMessengerOrderSummary(order);
    const sendStartedMs = Date.now();
    const sendRes = await sendMessengerReply(supabase, {
      psid,
      text: summaryText,
      isAutomated: true,
      lastCustomerMsgAt: lastMsg?.created_at ? String(lastMsg.created_at) : null,
    });

    const nextStatus: MessengerShopOrder['messengerConfirmStatus'] = sendRes.ok
      ? 'sent'
      : sendRes.error?.includes('24-hour')
        ? 'blocked_24h'
        : 'failed';

    const { data: updated } = await supabase
      .from('messenger_shop_orders')
      .update({
        messenger_confirm_status: nextStatus,
        messenger_confirm_sent_at: sendRes.ok ? new Date().toISOString() : null,
        messenger_confirm_mid: sendRes.messageId,
        messenger_confirm_error: sendRes.ok ? null : (sendRes.error || 'Delivery failed'),
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .select('*')
      .single();
    if (updated) order = mapShopOrderRow(updated as Record<string, unknown>);

    if (sendRes.ok) {
      await saveBotSentLogRow(supabase, {
        psid,
        customerName: order.receiverName,
        text: summaryText,
        channel: sendRes.channel,
        fbMid: sendRes.messageId,
        sendStartedMs,
        extraMeta: { messenger_shop_order_id: order.id, order_code: order.orderCode },
      });
    }
  }

  // Notify assigned sales agent (or general Sales alert) in CRM.
  if (order.assignedAgentName) {
    await supabase.from('notifications').insert({
      sales_person_name: order.assignedAgentName,
      title: `New Messenger Cart Order ${order.orderCode}`,
      message: `${order.receiverName} ordered ${order.items.length} item(s) (${order.paymentType}, ₱${Math.round(order.estimatedTotal).toLocaleString()}).`.slice(0, 240),
      link: order.customerId ? `/dashboard/customers/${order.customerId}` : '/dashboard/orders/web-orders',
      is_read: false,
    }).then(({ error }) => {
      if (error) console.error('[ShopOrder] notification insert failed:', error.message);
    });
  }

  return {
    order,
    messengerFallbackUrl: buildMessengerPageUrl(`CONFIRM ${order.orderCode}`),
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
  if (filter.customerId && filter.psid) {
    query = query.or(`customer_id.eq.${filter.customerId},psid.eq.${filter.psid}`);
  } else if (filter.customerId) {
    query = query.eq('customer_id', filter.customerId);
  } else if (filter.psid) {
    query = query.eq('psid', filter.psid);
  }
  if (filter.search?.trim()) {
    const q = filter.search.trim();
    query = query.or(`order_code.ilike.%${q}%,receiver_name.ilike.%${q}%,receiver_phone.ilike.%${q}%`);
  }

  const { data, error } = await query;
  if (error) throw error;
  return ((data ?? []) as Array<Record<string, unknown>>).map(mapShopOrderRow);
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
  if (row.assignedAgentId && row.assignedAgentId !== caller.id && !caller.isManagement) {
    throw new ShopOrderError('Only the assigned sales agent or an Admin/Owner can cancel this order.', 403);
  }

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
