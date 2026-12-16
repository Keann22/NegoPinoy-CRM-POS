import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderFormValues } from '@/lib/schemas/order';
import { buildPriceList, defaultPriceType, resolvePrice, selectWithPriceColumns } from '@/lib/pricing';
import { sendMessengerReply } from '@/lib/services/chatbot/messenger-send-service';
import { normalizePhMobile } from '@/lib/services/customers/ph-address-normalizer';
import { createOrder } from '@/lib/services/orders/order-creation';
import { computeOrderTotals } from '@/lib/services/orders/order-utils';
import { recordAgreedOnOrder } from '@/lib/services/supplier-stock/supplier-flag-prompts';
import { shortOrderId } from '@/lib/shipping/ship-hold-rules';
import {
  computePaymentPlanBreakdown,
  describeShopPriceChanges,
  formatFinalPosConfirmedMessage,
  shopNamesLikelySamePerson,
} from '@/lib/shop/shop-rules';
import { checkOrderAgainstFlags } from '@/lib/supplier-stock/order-flag-check';
import { SUPPLIER_FLAG_LABELS } from '@/lib/supplier-stock/supplier-flag-rules';
import {
  assertShopCustomerAccess,
  isHiddenOrInvalidShopProduct,
  isUuid,
  loadEffectiveFlagsForProducts,
  logStaffShopMessengerSend,
  resolveCallerAgentIds,
  ShopOrderError,
} from './shop-order-access';
import { mapShopOrderRow } from './shop-order-service';

async function resolveOrCreateCustomerForShopOrder(
  supabase: SupabaseClient,
  order: ReturnType<typeof mapShopOrderRow>,
  caller: { id: string; name: string; isManagement?: boolean },
  callerAgentIds?: Set<string>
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
      .select('id, assigned_agent_id, assigned_agent_name')
      .eq('psid', order.psid)
      .maybeSingle();
    if (byPsid?.id) {
      if (
        !caller.isManagement &&
        byPsid.assigned_agent_id &&
        !(callerAgentIds ?? new Set([caller.id])).has(String(byPsid.assigned_agent_id))
      ) {
        throw new ShopOrderError(
          `Customer is assigned to ${byPsid.assigned_agent_name || 'another sales agent'}.`,
          403
        );
      }
      return String(byPsid.id);
    }
  }

  const normPhone = normalizePhMobile(order.receiverPhone);
  if (normPhone) {
    const tail = normPhone.slice(-10);
    const { data: byPhone } = await supabase
      .from('customers')
      .select('id, full_name, mobile_number, assigned_agent_id, assigned_agent_name')
      .ilike('mobile_number', `%${tail.slice(-7)}%`)
      .limit(10);
    const match = (byPhone ?? []).find(
      (c) => normalizePhMobile(String(c.mobile_number || '')) === normPhone
    );
    if (match?.id) {
      if (
        !caller.isManagement &&
        match.assigned_agent_id &&
        !(callerAgentIds ?? new Set([caller.id])).has(String(match.assigned_agent_id))
      ) {
        throw new ShopOrderError(
          `Customer is assigned to ${match.assigned_agent_name || 'another sales agent'}.`,
          403
        );
      }
      // Link this Messenger chat to the customer only when the name matches too (owner rule:
      // auto-link needs phone + name). An OFW ordering for family types the receiver's phone;
      // the order still goes to the receiver's record, but the buyer's chat isn't linked to it.
      if (order.psid && shopNamesLikelySamePerson(order.receiverName, match.full_name)) {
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


export async function approveMessengerShopOrder(
  supabase: SupabaseClient,
  shopOrderId: string,
  caller: { id: string; name: string; isManagement?: boolean; isSales?: boolean },
  opts: { ackSupplierFlags?: boolean; ackPriceChange?: boolean; sendMessengerConfirmation?: boolean } = {}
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

  const callerAgentIds = caller.isManagement ? undefined : await resolveCallerAgentIds(supabase, caller);
  await assertShopCustomerAccess(supabase, caller, {
    customerId: order.customerId,
    psid: order.psid,
    assignedAgentId: order.assignedAgentId,
    callerAgentIds,
  });

  const productIds = Array.from(new Set(order.items.map((i) => i.productId)));
  if (productIds.some((id) => !isUuid(id))) {
    throw new ShopOrderError('Order contains an invalid product reference.', 400);
  }

  const [{ data: childCheck }, { data: prodRows, error: prodErr }] = await Promise.all([
    supabase.from('products').select('parent_id').in('parent_id', productIds).limit(1),
    selectWithPriceColumns((cols) =>
      supabase
        .from('products')
        .select(`id, name, category, variant_name, parent_id, initial_unit_cost, ${cols}`)
        .in('id', productIds)
    ),
  ]);
  if (prodErr) throw prodErr;
  if (childCheck && childCheck.length > 0) {
    throw new ShopOrderError('Orders must use specific variants, not a parent product.', 400);
  }

  const rawProdList = (prodRows ?? []) as unknown as Array<
    Record<string, unknown> & {
      id: string;
      parent_id?: string | null;
      name?: unknown;
      category?: unknown;
      variant_name?: unknown;
    }
  >;
  if (rawProdList.some((p) => isHiddenOrInvalidShopProduct(p))) {
    throw new ShopOrderError('One of the ordered products is no longer available.', 400);
  }

  const flags = await loadEffectiveFlagsForProducts(supabase, rawProdList);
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

  let posOrderId: string | null = null;
  try {
    const customerId = await resolveOrCreateCustomerForShopOrder(supabase, order, caller, callerAgentIds);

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

    const prodMap = new Map(rawProdList.map((p) => [String(p.id), p]));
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

    // The customer confirmed the snapshot prices. If a price changed since (a sale ended,
    // a price update), sales must agree and tell the customer before the order is made.
    const priceChanges = describeShopPriceChanges(
      order.items.map((it) => ({ productName: it.productName, quantity: it.quantity, unitPrice: it.unitPrice })),
      orderItems.map((it) => ({ productName: it.productName, quantity: it.quantity, unitPrice: it.sellingPriceAtSale }))
    );
    const { subtotal: posSubtotal, totalDiscount: posDiscount, insuranceFee: posInsurance } = computeOrderTotals(
      orderItems,
      order.includeInsurance
    );
    const posTotal = Math.round((posSubtotal - posDiscount + posInsurance) * 100) / 100;
    if (priceChanges.length > 0 && !opts.ackPriceChange) {
      throw new ShopOrderError(
        `PRICE_CHANGED: Total ₱${Math.round(order.estimatedTotal).toLocaleString('en-PH')} → ₱${Math.round(posTotal).toLocaleString('en-PH')} (${priceChanges.join('; ')})`,
        409
      );
    }

    // Installment: half down (COD), the rest over 3 months (owner-approved terms, 2026-11-30).
    const installmentMonthly =
      order.paymentType === 'Installment'
        ? computePaymentPlanBreakdown(posTotal, posTotal).installmentMonthly
        : null;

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
      ...(order.paymentType === 'Installment' && installmentMonthly
        ? { installmentMonths: 3, monthlyPayment: installmentMonthly }
        : {}),
    };

    posOrderId = await createOrder(supabase, values, {
      userId: caller.id,
      salesPersonId: caller.id,
      salesPersonName: caller.name,
      callerIsManagement: Boolean(caller.isManagement),
      callerIsSales: Boolean(caller.isSales || !caller.isManagement),
    });

    const nowIso = new Date().toISOString();
    const { error: convErr } = await supabase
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
    if (convErr) {
      console.error(`[ShopApprove] ${order.orderCode} -> POS ${posOrderId} created, but marking converted failed:`, convErr.message);
    }

    if (flagRes.agreedProductIds.length > 0) {
      await recordAgreedOnOrder(supabase, posOrderId, flagRes.agreedProductIds, caller.name).catch((e) =>
        console.error('[ShopApprove] recordAgreedOnOrder failed:', e)
      );
    }

    const shortId = shortOrderId(posOrderId);
    let messengerSent = false;
    let messengerError: string | undefined;

    if (opts.sendMessengerConfirmation !== false && order.psid) {
      try {
        const confirmText = formatFinalPosConfirmedMessage({ ...order, estimatedTotal: posTotal }, shortId);
        const sendStartedMs = Date.now();
        const sendRes = await sendMessengerReply(supabase, {
          psid: order.psid,
          text: confirmText,
          isAutomated: false,
        });
        messengerSent = sendRes.ok;
        messengerError = sendRes.error;
        if (sendRes.ok) {
          await logStaffShopMessengerSend(supabase, {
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
      } catch (msgErr) {
        messengerSent = false;
        messengerError = msgErr instanceof Error ? msgErr.message : String(msgErr);
      }
    }

    return { orderId: posOrderId, shortId, customerId, messengerSent, messengerError };
  } catch (err) {
    if (!posOrderId) {
      await releaseClaim();
    }
    throw err;
  }
}
