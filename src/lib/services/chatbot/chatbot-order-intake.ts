import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderFormValues } from '@/lib/schemas/order';
import { createOrder } from '@/lib/services/orders/order-creation';
import { shortOrderId } from '@/lib/shipping/ship-hold-rules';
import { recordAgreedOnOrder } from '@/lib/services/supplier-stock/supplier-flag-prompts';
import { listActiveFlags } from '@/lib/services/supplier-stock/supplier-flag-service';
import { checkOrderAgainstFlags } from '@/lib/supplier-stock/order-flag-check';
import { SUPPLIER_FLAG_LABELS } from '@/lib/supplier-stock/supplier-flag-rules';
import type { MatchedProductContext, OrderIntakeDraft, OrderIntakeItem } from '@/types';
import { ChatbotError } from './chatbot-knowledge-service';
import type { RetrievedCustomerProfile } from './chatbot-retrieval-service';

const VALID_PAY_METHODS = new Set(['COD', 'Lay-away', 'Full Payment', 'Installment']);

export function mergeOrderIntakeDraft(
  prev: OrderIntakeDraft | null,
  rawUpdate: Record<string, unknown> | null | undefined,
  matchedProducts: MatchedProductContext[],
  customer: RetrievedCustomerProfile | null
): OrderIntakeDraft | null {
  if (!rawUpdate || typeof rawUpdate !== 'object') return prev;

  const productMap = new Map(matchedProducts.map((p) => [p.productId, p]));
  const rawItems = Array.isArray(rawUpdate.items) ? rawUpdate.items : [];
  const parsedItems: OrderIntakeItem[] = rawItems
    .map((it): OrderIntakeItem | null => {
      if (!it || typeof it !== 'object') return null;
      const r = it as Record<string, unknown>;
      const pid = typeof r.productId === 'string' && productMap.has(r.productId) ? r.productId : null;
      const matched = pid ? productMap.get(pid) : undefined;
      const name = matched?.name || String(r.productName || '').trim();
      if (!name) return null;
      return {
        productId: pid,
        productName: name,
        quantity: Math.max(1, Math.round(Number(r.quantity || 1))),
        unitPrice: matched ? matched.effectivePrice : Math.max(0, Number(r.unitPrice || 0)),
      };
    })
    .filter((x): x is OrderIntakeItem => Boolean(x));

  const items = parsedItems.length > 0 ? parsedItems : prev?.items ?? [];
  const rawPay = typeof rawUpdate.paymentMethod === 'string' ? rawUpdate.paymentMethod : null;
  const paymentMethod =
    rawPay && VALID_PAY_METHODS.has(rawPay)
      ? (rawPay as OrderIntakeDraft['paymentMethod'])
      : prev?.paymentMethod ?? null;

  const strOr = (v: unknown, fallback: string | null) =>
    typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null' ? v.trim() : fallback;

  const receiverName = strOr(rawUpdate.receiverName, prev?.receiverName ?? customer?.fullName ?? null);
  const receiverPhone = strOr(rawUpdate.receiverPhone, prev?.receiverPhone ?? customer?.mobileNumber ?? null);
  const deliveryAddress = strOr(rawUpdate.deliveryAddress, prev?.deliveryAddress ?? customer?.deliveryAddress ?? null);
  const note = strOr(rawUpdate.note, prev?.note ?? null);

  if (items.length === 0 && !receiverName && !receiverPhone && !deliveryAddress && !paymentMethod) {
    return prev;
  }

  const missingFields: string[] = [];
  if (items.length === 0 || items.some((i) => !i.productId)) missingFields.push('exact_variant');
  if (!paymentMethod) missingFields.push('payment_method');
  if (!receiverName) missingFields.push('receiver_name');
  if (!receiverPhone) missingFields.push('receiver_phone');
  if (!deliveryAddress) missingFields.push('delivery_address');

  return {
    items,
    paymentMethod,
    receiverName,
    receiverPhone,
    deliveryAddress,
    missingFields,
    isComplete: missingFields.length === 0,
    note,
  };
}

/**
 * Converts a verified `OrderIntakeDraft` on a `chatbot_replies` row into a real POS order.
 * Reads `initial_unit_cost` strictly server-side for `createOrder` and never returns it to callers.
 */
export async function createPosOrderFromChatbotReply(
  supabase: SupabaseClient,
  replyId: string,
  caller: { id: string; name: string; isManagement?: boolean },
  opts: { ackSupplierFlags?: boolean } = {}
): Promise<{ orderId: string; shortId: string }> {
  const { data: reply, error } = await supabase
    .from('chatbot_replies')
    .select('id, psid, customer_id, order_draft_json, created_order_id, status')
    .eq('id', replyId)
    .single();
  if (error || !reply) throw new ChatbotError('Chatbot draft not found.', 404);
  if (reply.created_order_id) {
    throw new ChatbotError(`Order ${shortOrderId(String(reply.created_order_id))} was already created from this draft.`);
  }

  const draft = reply.order_draft_json as OrderIntakeDraft | null;
  if (!draft || !draft.items?.length) throw new ChatbotError('No order items found in this draft.');
  if (draft.items.some((i) => !i.productId)) {
    throw new ChatbotError('One or more items still need an exact product variant before creating an order.');
  }
  if (!reply.customer_id) {
    throw new ChatbotError('Link this Messenger chat to a CRM customer account in Live Chat before creating the order.');
  }

  const productIds = Array.from(new Set(draft.items.map((i) => i.productId!)));
  const { data: children } = await supabase.from('products').select('parent_id').in('parent_id', productIds).limit(1);
  if (children && children.length > 0) {
    throw new ChatbotError('Orders must use specific variants, not a parent product.');
  }

  // Out at the supplier: same rule as New Order. Stop selling is blocked above what's
  // left; other flags need "customer knows and agrees" (asked in the banner).
  const flags = Object.fromEntries((await listActiveFlags(supabase, productIds)).map((f) => [f.productId, f]));
  const flagLines = (ack: boolean) =>
    draft.items.map((i) => ({ productId: i.productId!, productName: i.productName, quantity: i.quantity, supplierFlagAck: ack }));
  const withAck = checkOrderAgainstFlags(flagLines(true), [], flags);
  if (withAck.error) throw new ChatbotError(withAck.error);
  if (!opts.ackSupplierFlags && withAck.agreedProductIds.length > 0) {
    const names = withAck.agreedProductIds.map(
      (id) => `${flags[id].productName} (${SUPPLIER_FLAG_LABELS[flags[id].status]})`
    );
    throw new ChatbotError(`NEEDS_FLAG_ACK: ${names.join(', ')}`, 409);
  }

  // One order per draft, even if Create Order is tapped twice or by two people.
  const { data: claimed } = await supabase
    .from('chatbot_replies')
    .update({ status: 'sent_manual' })
    .eq('id', replyId)
    .is('created_order_id', null)
    .in('status', ['draft', 'escalated', 'copied'])
    .select('id');
  if (!claimed?.length) throw new ChatbotError('An order is already being created from this draft.', 409);
  const releaseClaim = () =>
    supabase.from('chatbot_replies').update({ status: reply.status }).eq('id', replyId).is('created_order_id', null);

  // Server-side authoritative prices + cost price for order creation only.
  try {
  const { data: prodRows, error: prodErr } = await supabase
    .from('products')
    .select('id, name, selling_price, sale_price, is_on_sale, initial_unit_cost')
    .in('id', productIds);
  if (prodErr) throw prodErr;

  const prodMap = new Map((prodRows || []).map((p) => [String(p.id), p]));
  const orderItems = draft.items.map((it) => {
    const p = prodMap.get(it.productId!);
    if (!p) throw new ChatbotError(`Product "${it.productName}" not found.`);
    const sell = Number(p.is_on_sale && p.sale_price ? p.sale_price : p.selling_price || it.unitPrice || 0);
    return {
      productId: it.productId!,
      productName: String(p.name),
      quantity: Math.max(1, it.quantity),
      costPriceAtSale: Number(p.initial_unit_cost || 0),
      sellingPriceAtSale: sell,
      discount: 0,
      priceType: 'regular' as const,
    };
  });

  const shippingDetails = [draft.receiverName, draft.receiverPhone, draft.deliveryAddress, draft.note]
    .filter(Boolean)
    .join(' • ');

  const values: OrderFormValues = {
    customerId: String(reply.customer_id),
    orderDate: new Date(),
    orderItems,
    paymentType: draft.paymentMethod || 'COD',
    orderStatus: 'Processing',
    shippingDetails: shippingDetails || undefined,
    includeInsurance: true,
    applyOverpayment: false,
    isDownpaymentCOD: false,
    isInstallmentFirstTimer: false,
    amountPaid: 0,
  };

  const orderId = await createOrder(supabase, values, {
    userId: caller.id,
    salesPersonId: caller.id,
    salesPersonName: caller.name,
    callerIsManagement: Boolean(caller.isManagement),
    callerIsSales: !caller.isManagement,
  });
  if (withAck.agreedProductIds.length > 0) {
    await recordAgreedOnOrder(supabase, orderId, withAck.agreedProductIds, caller.name);
  }

  await supabase
    .from('chatbot_replies')
    .update({
      created_order_id: orderId,
      status: 'sent_manual',
      verdict: 'good',
      reviewed_by_name: caller.name,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', replyId);

  return { orderId, shortId: shortOrderId(orderId) };
  } catch (err) {
    await releaseClaim();
    throw err;
  }
}
