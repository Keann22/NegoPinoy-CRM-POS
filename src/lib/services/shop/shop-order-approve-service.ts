import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderFormValues } from '@/lib/schemas/order';
import { buildPriceList, defaultPriceType, resolvePrice, selectWithPriceColumns } from '@/lib/pricing';
import { sendMessengerReply } from '@/lib/services/chatbot/messenger-send-service';
import { normalizePhMobile } from '@/lib/services/customers/ph-address-normalizer';
import { createOrder } from '@/lib/services/orders/order-creation';
import { recordAgreedOnOrder } from '@/lib/services/supplier-stock/supplier-flag-prompts';
import { listActiveFlags } from '@/lib/services/supplier-stock/supplier-flag-service';
import { shortOrderId } from '@/lib/shipping/ship-hold-rules';
import { formatFinalPosConfirmedMessage } from '@/lib/shop/shop-rules';
import { checkOrderAgainstFlags } from '@/lib/supplier-stock/order-flag-check';
import { SUPPLIER_FLAG_LABELS } from '@/lib/supplier-stock/supplier-flag-rules';
import { mapShopOrderRow, ShopOrderError } from './shop-order-service';

async function resolveOrCreateCustomerForShopOrder(
  supabase: SupabaseClient,
  order: ReturnType<typeof mapShopOrderRow>,
  caller: { id: string; name: string; isManagement?: boolean }
): Promise<string> {
  if (order.customerId) {
    if (order.psid) {
      await supabase
        .from('customers')
        .update({ psid: order.psid })
        .eq('id', order.customerId)
        .is('psid', null);
    }
    return order.customerId;
  }

  if (order.psid) {
    const { data: byPsid } = await supabase
      .from('customers')
      .select('id')
      .eq('psid', order.psid)
      .maybeSingle();
    if (byPsid?.id) return String(byPsid.id);
  }

  const normPhone = normalizePhMobile(order.receiverPhone);
  if (normPhone) {
    const tail = normPhone.slice(-10);
    const { data: byPhone } = await supabase
      .from('customers')
      .select('id, mobile_number')
      .ilike('mobile_number', `%${tail.slice(-7)}%`)
      .limit(10);
    const match = (byPhone ?? []).find(
      (c) => normalizePhMobile(String(c.mobile_number || '')) === normPhone
    );
    if (match?.id) {
      if (order.psid) {
        await supabase
          .from('customers')
          .update({ psid: order.psid })
          .eq('id', match.id)
          .is('psid', null);
      }
      return String(match.id);
    }
  }

  const localPhone = normPhone && normPhone.length === 10 ? `0${normPhone}` : normPhone || order.receiverPhone;
  const { data: created, error } = await supabase
    .from('customers')
    .insert({
      full_name: order.receiverName,
      mobile_number: localPhone,
      address_line: order.deliveryAddress,
      ...(order.psid ? { psid: order.psid } : {}),
      ...(!caller.isManagement
        ? {
            assigned_agent_id: caller.id,
            assigned_agent_name: caller.name,
            assigned_source: 'first_order',
            assigned_at: new Date().toISOString(),
            assigned_by_name: caller.name,
          }
        : {}),
    })
    .select('id')
    .single();
  if (error || !created?.id) {
    throw new ShopOrderError(error?.message || 'Failed to create customer record.', 500);
  }
  return String(created.id);
}

async function logStaffMessengerSend(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string;
    staffName: string;
    text: string;
    channel: 'pancake' | 'meta';
    fbMid: string | null;
    sendStartedMs: number;
    shopOrderId: string;
    orderCode: string;
  }
) {
  const metadata: Record<string, unknown> = {
    sent_by_staff: params.staffName,
    delivery: 'sent',
    delivery_channel: params.channel,
    messenger_shop_order_id: params.shopOrderId,
    order_code: params.orderCode,
    ...(params.fbMid ? { fb_mid: params.fbMid } : {}),
  };
  const recentCut = new Date(params.sendStartedMs - 10_000).toISOString();
  const { data: recentEchoes } = await supabase
    .from('conversation_logs')
    .select('id, metadata')
    .eq('customer_psid', params.psid)
    .eq('sender_type', 'agent')
    .eq('message_text', params.text)
    .gte('created_at', recentCut)
    .order('created_at', { ascending: false })
    .limit(5);

  const echoRow = (recentEchoes ?? []).find((row) => {
    const meta = (row.metadata as Record<string, unknown> | null) ?? null;
    return !meta?.sent_by_bot && !meta?.sent_by_staff && meta?.delivery !== 'failed';
  });
  if (echoRow) {
    await supabase
      .from('conversation_logs')
      .update({ metadata: { ...((echoRow.metadata as Record<string, unknown>) || {}), ...metadata } })
      .eq('id', echoRow.id);
    return;
  }

  const { error } = await supabase.from('conversation_logs').insert({
    customer_psid: params.psid,
    customer_name: params.customerName,
    message_text: params.text,
    sender_type: 'agent',
    chatbot_processed_at: new Date().toISOString(),
    metadata,
  });
  if (error?.code === '23505' && params.fbMid) {
    await supabase
      .from('conversation_logs')
      .update({ metadata })
      .eq('metadata->>fb_mid', params.fbMid);
  }
}

export async function approveMessengerShopOrder(
  supabase: SupabaseClient,
  shopOrderId: string,
  caller: { id: string; name: string; isManagement?: boolean; isSales?: boolean },
  opts: { ackSupplierFlags?: boolean; sendMessengerConfirmation?: boolean } = {}
): Promise<{
  orderId: string;
  shortId: string;
  customerId: string;
  messengerSent: boolean;
  messengerError?: string;
}> {
  if (!caller.isManagement && !caller.isSales) {
    throw new ShopOrderError('Sales or owners only.', 403);
  }

  const { data: rawRow, error: fetchErr } = await supabase
    .from('messenger_shop_orders')
    .select('*')
    .eq('id', shopOrderId)
    .maybeSingle();
  if (fetchErr || !rawRow) {
    throw new ShopOrderError('Messenger web order not found.', 404);
  }

  const order = mapShopOrderRow(rawRow as Record<string, unknown>);
  if (order.status === 'converted' || order.convertedOrderId) {
    throw new ShopOrderError('This web order has already been converted into a POS order.', 409);
  }
  if (order.status === 'cancelled') {
    throw new ShopOrderError('Cancelled web orders cannot be approved.', 409);
  }
  if (order.items.length === 0) {
    throw new ShopOrderError('This web order has no items.', 400);
  }

  if (order.customerId) {
    const { data: custOwner } = await supabase
      .from('customers')
      .select('assigned_agent_id, assigned_agent_name')
      .eq('id', order.customerId)
      .maybeSingle();
    if (
      custOwner?.assigned_agent_id &&
      String(custOwner.assigned_agent_id) !== caller.id &&
      !caller.isManagement
    ) {
      throw new ShopOrderError(
        `Customer is assigned to ${custOwner.assigned_agent_name || 'another sales agent'}.`,
        403
      );
    }
  }

  const productIds = Array.from(new Set(order.items.map((i) => i.productId)));
  const { data: childCheck } = await supabase
    .from('products')
    .select('parent_id')
    .in('parent_id', productIds)
    .limit(1);
  if (childCheck && childCheck.length > 0) {
    throw new ShopOrderError('Orders must use specific variants, not a parent product.', 400);
  }

  const flags = Object.fromEntries(
    (await listActiveFlags(supabase, productIds)).map((f) => [f.productId, f])
  );
  const flagRes = checkOrderAgainstFlags(
    order.items.map((i) => ({
      productId: i.productId,
      productName: i.productName,
      quantity: i.quantity,
      supplierFlagAck: true,
    })),
    [],
    flags
  );
  if (flagRes.error) {
    throw new ShopOrderError(flagRes.error, 409);
  }
  if (!opts.ackSupplierFlags && flagRes.agreedProductIds.length > 0) {
    const labels = flagRes.agreedProductIds.map(
      (id) => `${flags[id].productName} (${SUPPLIER_FLAG_LABELS[flags[id].status]})`
    );
    throw new ShopOrderError(`NEEDS_FLAG_ACK: ${labels.join(', ')}`, 409);
  }

  // Atomic claim so double-taps cannot create two POS orders.
  const { data: claimed } = await supabase
    .from('messenger_shop_orders')
    .update({
      reviewed_by_id: caller.id,
      reviewed_by_name: caller.name,
      updated_at: new Date().toISOString(),
    })
    .eq('id', shopOrderId)
    .is('converted_order_id', null)
    .is('reviewed_by_id', null)
    .in('status', ['pending_confirmation', 'customer_confirmed', 'needs_attention'])
    .select('id');
  if (!claimed?.length) {
    throw new ShopOrderError('This web order is already being processed.', 409);
  }

  const releaseClaim = () =>
    supabase
      .from('messenger_shop_orders')
      .update({ reviewed_by_id: null, reviewed_by_name: null, updated_at: new Date().toISOString() })
      .eq('id', shopOrderId)
      .is('converted_order_id', null);

  try {
    const customerId = await resolveOrCreateCustomerForShopOrder(supabase, order, caller);

    let hasPastInstallment = false;
    if (order.paymentType === 'Installment') {
      const { data: instRows } = await supabase
        .from('orders')
        .select('id')
        .eq('customer_id', customerId)
        .eq('payment_method', 'Installment')
        .neq('status', 'Cancelled')
        .limit(1);
      hasPastInstallment = Boolean(instRows && instRows.length > 0);
    }

    // Authoritative server-side cost & price lookup (never expose cost to public/clients).
    const { data: prodRows, error: prodErr } = await selectWithPriceColumns((cols) =>
      supabase.from('products').select(`id, name, initial_unit_cost, ${cols}`).in('id', productIds)
    );
    if (prodErr) throw prodErr;

    const prodMap = new Map(
      ((prodRows ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
    );
    const isInstallmentFirstTimer = order.paymentType === 'Installment' && !hasPastInstallment;

    const orderItems = order.items.map((it) => {
      const raw = prodMap.get(it.productId);
      if (!raw) throw new ShopOrderError(`Product "${it.productName}" not found.`, 400);
      const list = buildPriceList({
        selling_price: Number(raw.selling_price) || 0,
        sale_price: raw.sale_price != null ? Number(raw.sale_price) : null,
        is_on_sale: Boolean(raw.is_on_sale),
        ads_price: raw.ads_price != null ? Number(raw.ads_price) : null,
        live_price: raw.live_price != null ? Number(raw.live_price) : null,
        installment_price: raw.installment_price != null ? Number(raw.installment_price) : null,
      });
      const pt = isInstallmentFirstTimer && list.installment != null ? 'installment' : defaultPriceType(list);
      return {
        productId: it.productId,
        productName: String(raw.name || it.productName),
        quantity: Math.max(1, it.quantity),
        costPriceAtSale: Number(raw.initial_unit_cost || 0),
        sellingPriceAtSale: resolvePrice(list, pt),
        discount: 0,
        priceType: pt,
      };
    });

    const shippingDetails = [
      `Receiver: ${order.receiverName}`,
      `Phone: ${order.receiverPhone}`,
      `Address: ${order.deliveryAddress}`,
      order.customerNote ? `Note: ${order.customerNote}` : null,
      `Web Order: ${order.orderCode}`,
    ]
      .filter(Boolean)
      .join(' • ');

    const values: OrderFormValues = {
      customerId,
      orderDate: new Date(),
      orderItems,
      paymentType: order.paymentType,
      orderStatus: 'Processing',
      shippingDetails,
      includeInsurance: order.includeInsurance,
      applyOverpayment: false,
      isDownpaymentCOD: false,
      isInstallmentFirstTimer,
      amountPaid: 0,
    };

    const posOrderId = await createOrder(supabase, values, {
      userId: caller.id,
      salesPersonId: caller.id,
      salesPersonName: caller.name,
      callerIsManagement: Boolean(caller.isManagement),
      callerIsSales: Boolean(caller.isSales || !caller.isManagement),
    });

    if (flagRes.agreedProductIds.length > 0) {
      await recordAgreedOnOrder(supabase, posOrderId, flagRes.agreedProductIds, caller.name);
    }

    const nowIso = new Date().toISOString();
    await supabase
      .from('messenger_shop_orders')
      .update({
        status: 'converted',
        converted_order_id: posOrderId,
        conversion_mode: 'new_order',
        customer_id: customerId,
        reviewed_by_id: caller.id,
        reviewed_by_name: caller.name,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', shopOrderId);

    const shortId = shortOrderId(posOrderId);
    let messengerSent = false;
    let messengerError: string | undefined;

    if (opts.sendMessengerConfirmation !== false && order.psid) {
      const confirmText = formatFinalPosConfirmedMessage(order, shortId);
      const sendStartedMs = Date.now();
      const sendRes = await sendMessengerReply(supabase, {
        psid: order.psid,
        text: confirmText,
        isAutomated: false,
      });
      messengerSent = sendRes.ok;
      messengerError = sendRes.error;
      if (sendRes.ok) {
        await logStaffMessengerSend(supabase, {
          psid: order.psid,
          customerName: order.receiverName,
          staffName: caller.name,
          text: confirmText,
          channel: sendRes.channel,
          fbMid: sendRes.messageId,
          sendStartedMs,
          shopOrderId: order.id,
          orderCode: order.orderCode,
        });
      }
    }

    return { orderId: posOrderId, shortId, customerId, messengerSent, messengerError };
  } catch (err) {
    await releaseClaim();
    throw err;
  }
}
