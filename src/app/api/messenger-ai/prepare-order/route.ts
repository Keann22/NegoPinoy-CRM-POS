import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { buildPriceList, defaultPriceType, resolvePrice, selectWithPriceColumns } from '@/lib/pricing';
import { decideAddOrNew, extractChatShippingDetails } from '@/lib/messenger-ai/new-order-rules';
import { OPEN_ORDER_STATUSES } from '@/lib/shipping/ship-hold-rules';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import type { Customer } from '@/lib/schemas/order';
import type { CopilotOpenOrderOption, OrderEditItemsPayload } from '@/types';
import type { OrderDialogPrefill, OrderPrefillItem, UnmatchedPrefillItem } from '@/types/order-prefill.types';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function mapCustomerRow(c: Record<string, unknown>): Customer {
  const full = String(c.full_name || '').trim();
  const parts = full.split(/\s+/);
  return {
    id: String(c.id),
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' ') || '',
    mobile_number: c.mobile_number ? String(c.mobile_number) : undefined,
    address_line: c.address_line ? String(c.address_line) : undefined,
    city: c.city ? String(c.city) : undefined,
    province: c.province ? String(c.province) : undefined,
    store_credit: c.store_credit != null ? Number(c.store_credit) : 0,
    assigned_agent_id: c.assigned_agent_id ? String(c.assigned_agent_id) : null,
    assigned_agent_name: c.assigned_agent_name ? String(c.assigned_agent_name) : null,
  };
}

/** Read-only prefill builder for New Order / Edit Order (Sales or Owners only). */
export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || (!caller.isManagement && !caller.isSales)) {
      return NextResponse.json({ error: 'Sales or owners only' }, { status: 403 });
    }

    const body = (await req.json()) as { actionId?: string };
    if (!body.actionId) return NextResponse.json({ error: 'actionId is required' }, { status: 400 });

    const { data: card, error: cardErr } = await supabase
      .from('messenger_ai_actions')
      .select('*')
      .eq('id', body.actionId)
      .maybeSingle();
    if (cardErr) throw cardErr;
    if (!card) return NextResponse.json({ error: 'Card not found' }, { status: 404 });

    const payload = card.proposed_payload as OrderEditItemsPayload;
    if (payload?.kind !== 'order_edit_items') {
      return NextResponse.json({ error: 'Not an order card' }, { status: 400 });
    }

    const { data: logs } = await supabase
      .from('conversation_logs')
      .select('message_text')
      .eq('customer_psid', String(card.psid))
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(20);
    const recentText = [
      String(card.chat_excerpt || ''),
      ...(logs ?? []).map((l) => String(l.message_text || '')),
    ].join('\n');

    const extracted = extractChatShippingDetails(recentText, card.customer_name ? String(card.customer_name) : null);

    // 1. Read-only phone lookup first (never mutates customer records or links chats here).
    let customerRow: Record<string, unknown> | null = null;
    let phoneMatchedDifferentCustomer = false;
    let phoneMatchedCustomerName: string | null = null;

    const phone10 = extracted.phone ? extracted.phone.replace(/\D/g, '').slice(-10) : '';
    const phoneDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10);
    if (phone10.length === 10) {
      const phonePattern = `%${phone10.slice(0, 3)}%${phone10.slice(3, 5)}%${phone10.slice(5, 6)}%${phone10.slice(6, 7)}%${phone10.slice(7)}%`;
      const { data: byMobile } = await supabase
        .from('customers')
        .select('*')
        .ilike('mobile_number', phonePattern)
        .limit(10);
      const exactMobile = (byMobile ?? []).find((c) => phoneDigits(c.mobile_number) === phone10);
      if (exactMobile) customerRow = exactMobile as Record<string, unknown>;

      if (!customerRow) {
        const { data: byOrderPhone } = await supabase
          .from('orders')
          .select('customer_id, shipping_phone, customers(*)')
          .ilike('shipping_phone', phonePattern)
          .not('customer_id', 'is', null)
          .order('created_at', { ascending: false })
          .limit(10);
        const exactOrderHit = (byOrderPhone ?? []).find((o) => phoneDigits(o.shipping_phone) === phone10);
        const ordCust = exactOrderHit?.customers as Record<string, unknown> | Record<string, unknown>[] | undefined;
        const resolved = Array.isArray(ordCust) ? ordCust[0] : ordCust;
        if (resolved?.id) customerRow = resolved;
      }
    }

    if (customerRow && card.customer_id && String(customerRow.id) !== String(card.customer_id)) {
      phoneMatchedDifferentCustomer = true;
      phoneMatchedCustomerName = customerRow.full_name ? String(customerRow.full_name) : null;
    }

    if (!customerRow && card.customer_id) {
      const { data: byId } = await supabase
        .from('customers')
        .select('*')
        .eq('id', String(card.customer_id))
        .maybeSingle();
      if (byId) customerRow = byId as Record<string, unknown>;
    }

    const customer = customerRow ? mapCustomerRow(customerRow) : null;

    // 2. Past installment check + Add-or-New decision (run before pricing so first-timer installment prices apply)
    let hasPastInstallment = false;
    let openOrders: CopilotOpenOrderOption[] = Array.isArray(card.open_orders_snapshot)
      ? (card.open_orders_snapshot as CopilotOpenOrderOption[])
      : [];
    if (customer?.id) {
      const [{ data: instRows }, { data: ordRows }] = await Promise.all([
        supabase
          .from('orders')
          .select('id')
          .eq('customer_id', customer.id)
          .eq('payment_method', 'Installment')
          .neq('status', 'Cancelled')
          .limit(1),
        supabase
          .from('orders')
          .select('id, status, payment_method, is_printed, order_date, total_amount, balance_due')
          .eq('customer_id', customer.id)
          .in('status', OPEN_ORDER_STATUSES)
          .order('created_at', { ascending: false })
          .limit(10),
      ]);
      hasPastInstallment = Boolean(instRows && instRows.length > 0);
      openOrders = (ordRows ?? []).map((o) => ({
        id: String(o.id),
        shortId: `#${String(o.id).slice(0, 7).toUpperCase()}`,
        status: String(o.status),
        orderDate: String(o.order_date || '').slice(0, 10),
        paymentMethod: String(o.payment_method || 'COD'),
        totalAmount: Number(o.total_amount || 0),
        balanceDue: Number(o.balance_due || 0),
        isPrinted: Boolean(o.is_printed),
        itemsSummary: '',
        items: [],
      }));
    }

    const isInstallmentFirstTimer = payload.newOrderPaymentType === 'Installment' && !hasPastInstallment;

    // 3. Live CRM prices & costs for matched items; collect unmatched items separately.
    const productIds = Array.from(
      new Set(
        (payload.items || [])
          .flatMap((i) => [i.productId, i.replaceProductId])
          .filter((x): x is string => Boolean(x))
      )
    );
    const priceMap = new Map<string, { name: string; cost: number; sellingPrice: number; priceType: ReturnType<typeof defaultPriceType> }>();
    if (productIds.length > 0) {
      const { data: prodRows } = await selectWithPriceColumns((cols) =>
        supabase.from('products').select(`id, name, initial_unit_cost, ${cols}`).in('id', productIds)
      );
      for (const raw of (prodRows ?? []) as unknown as Array<Parameters<typeof buildPriceList>[0] & { id: string; name: string; initial_unit_cost?: number | null }>) {
        const list = buildPriceList(raw);
        const pt = isInstallmentFirstTimer && list.installment != null ? 'installment' : defaultPriceType(list);
        priceMap.set(String(raw.id), {
          name: String(raw.name),
          cost: Number(raw.initial_unit_cost || 0),
          sellingPrice: resolvePrice(list, pt),
          priceType: pt,
        });
      }
    }

    const chatPrices: Record<string, number> = {};
    const aiLineHighlights: Record<string, string> = {};
    const unmatchedItems: UnmatchedPrefillItem[] = [];
    const items: OrderPrefillItem[] = [];

    for (const i of payload.items || []) {
      if (!i.productId) {
        unmatchedItems.push({
          op: i.op,
          productName: i.productName,
          quantity: Math.max(1, Number(i.quantity || 1)),
          phraseUsed: i.phraseUsed ?? null,
        });
        continue;
      }
      if (i.op === 'swap' && !i.replaceProductId) {
        unmatchedItems.push({
          op: 'remove',
          productName: i.replaceProductName || i.productName,
          quantity: Math.max(1, Number(i.quantity || 1)),
          phraseUsed: i.phraseUsed ?? null,
        });
      }
      const pid = String(i.productId || '');
      const info = pid ? priceMap.get(pid) : undefined;
      const crmPrice = info?.sellingPrice ?? Number(i.unitPrice || 0);
      if (pid && i.unitPrice && i.unitPrice > 0 && Math.abs(i.unitPrice - crmPrice) > 1) {
        chatPrices[pid] = i.unitPrice;
      }
      if (pid && i.phraseUsed) aiLineHighlights[pid] = i.phraseUsed;
      items.push({
        op: i.op,
        productId: pid,
        productName: info?.name || i.productName,
        replaceProductId: i.replaceProductId ?? null,
        replaceProductName: i.replaceProductId ? (priceMap.get(i.replaceProductId)?.name || i.replaceProductName || null) : (i.replaceProductName ?? null),
        quantity: Math.max(1, Number(i.quantity || 1)),
        costPriceAtSale: info?.cost ?? 0,
        sellingPriceAtSale: crmPrice,
        priceType: info?.priceType ?? 'regular',
        chatQuotedPrice: pid && chatPrices[pid] ? chatPrices[pid] : null,
        phraseUsed: i.phraseUsed ?? null,
      });
    }

    const addOrNew = decideAddOrNew(openOrders);
    const shippingParts = [
      extracted.name ? `Receiver: ${extracted.name}` : null,
      extracted.phone ? `Phone: ${extracted.phone}` : null,
      extracted.address ? `Address: ${extracted.address}` : null,
      payload.note ? payload.note : null,
    ].filter(Boolean);

    const prefill: OrderDialogPrefill = {
      copilotActionId: String(card.id),
      psid: String(card.psid),
      customer,
      shippingDetails: shippingParts.join('\n'),
      paymentType: payload.newOrderPaymentType || 'COD',
      items,
      unmatchedItems,
      proposedItems: payload.items || [],
      sourceWasNewOrder: Boolean(payload.createNewOrder) || !payload.orderId,
      isInstallmentFirstTimer,
      extractedCustomer: extracted,
      phoneMatchedDifferentCustomer,
      phoneMatchedCustomerName,
      chatPrices,
      aiLineHighlights,
    };

    return NextResponse.json({
      prefill,
      addOrNew,
      hasPastInstallment,
      needsCustomerCreation: !customer,
      extractedCustomer: extracted,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to prepare order' },
      { status: 500 }
    );
  }
}
