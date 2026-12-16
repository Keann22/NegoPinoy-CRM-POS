import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatbotSettings, MatchedProductContext, MessengerShopOrder } from '@/types';
import {
  classifyCustomerOrderReply,
  extractWebOrderCode,
  formatChatbotOrderVerifiedReply,
} from '@/lib/shop/shop-rules';
import { buildSignedShopUrl } from '@/lib/shop/shop-token';
import { mapShopOrderRow } from '@/lib/services/shop/shop-order-service';
import { hasHumanInterventionDuringGeneration, saveBotSentLogRow } from './chatbot-auto-dispatch';
import { sendMessengerReply } from './messenger-send-service';

export async function findOpenShopOrderForThread(
  supabase: SupabaseClient,
  psid: string,
  latestCustomerText: string
): Promise<MessengerShopOrder | null> {
  const code = extractWebOrderCode(latestCustomerText);
  if (code) {
    const { data: byCode } = await supabase
      .from('messenger_shop_orders')
      .select('*')
      .eq('order_code', code)
      .in('status', ['pending_confirmation', 'needs_attention'])
      .maybeSingle();
    if (byCode) {
      let row = byCode as Record<string, unknown>;
      if (!row.psid && psid) {
        const { data: bound } = await supabase
          .from('messenger_shop_orders')
          .update({ psid, updated_at: new Date().toISOString() })
          .eq('id', row.id)
          .is('psid', null)
          .select('*')
          .maybeSingle();
        if (bound) row = bound as Record<string, unknown>;
      }
      return mapShopOrderRow(row);
    }
  }

  const cutoffIso = new Date(Date.now() - 72 * 3600_000).toISOString();
  const { data: byPsid } = await supabase
    .from('messenger_shop_orders')
    .select('*')
    .eq('psid', psid)
    .in('status', ['pending_confirmation', 'needs_attention'])
    .gte('created_at', cutoffIso)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return byPsid ? mapShopOrderRow(byPsid as Record<string, unknown>) : null;
}

export function formatPendingShopOrderContext(order: MessengerShopOrder): string {
  const itemsText = order.items
    .map((i) => `${i.quantity}x ${i.productName} (₱${Math.round(i.lineTotal)})`)
    .join(', ');
  return `${order.orderCode} [${order.status}] | ${order.paymentType} | Total ₱${Math.round(order.estimatedTotal)} | Items: ${itemsText} | Receiver: ${order.receiverName}`;
}

export async function handlePendingShopOrderVerification(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string | null;
    latestCustomerText: string;
    openOrder: MessengerShopOrder;
    settings: ChatbotSettings;
    lastCustomerMsgAt: string | null;
    sourceLogIds: string[];
    checkHumanSinceAt: string | null;
    classifiedLogIds: string[];
  }
): Promise<{ handled: boolean; promptContext?: string }> {
  const kind = classifyCustomerOrderReply(params.latestCustomerText);
  const { openOrder } = params;
  const nowIso = new Date().toISOString();
  const excerpt = params.latestCustomerText.trim().slice(0, 300);

  if (kind === 'edit_or_question' || kind === 'unknown') {
    if (kind === 'edit_or_question' && openOrder.status === 'pending_confirmation') {
      await supabase
        .from('messenger_shop_orders')
        .update({
          status: 'needs_attention',
          customer_reply_excerpt: excerpt,
          updated_at: nowIso,
        })
        .eq('id', openOrder.id);
    }
    return {
      handled: false,
      promptContext: formatPendingShopOrderContext(openOrder),
    };
  }

  let replyText = '';
  let nextStatus: MessengerShopOrder['status'] = openOrder.status;

  if (kind === 'cancel') {
    nextStatus = 'cancelled';
    await supabase
      .from('messenger_shop_orders')
      .update({
        status: 'cancelled',
        cancel_reason: 'Customer cancelled via Messenger',
        customer_reply_excerpt: excerpt,
        updated_at: nowIso,
      })
      .eq('id', openOrder.id);
    replyText = `Sige po, na-cancel na po namin ang order ${openOrder.orderCode}. Sabihan nyo lang po kami anytime kung may iba kayong hanap!`;
  } else {
    const needsAttention = openOrder.verificationChecks.needsAttentionReasons.length > 0;
    nextStatus = needsAttention ? 'needs_attention' : 'customer_confirmed';
    await supabase
      .from('messenger_shop_orders')
      .update({
        status: nextStatus,
        customer_confirmed_at: nowIso,
        customer_confirmed_via: 'chatbot',
        customer_reply_excerpt: excerpt,
        updated_at: nowIso,
      })
      .eq('id', openOrder.id);

    if (openOrder.assignedAgentName) {
      await supabase.from('notifications').insert({
        sales_person_name: openOrder.assignedAgentName,
        title: `${openOrder.orderCode} confirmed by customer`,
        message: `${openOrder.receiverName} replied CONFIRM in Messenger (${openOrder.paymentType}, ₱${Math.round(openOrder.estimatedTotal).toLocaleString()}). Ready to approve.`,
        link: openOrder.customerId
          ? `/dashboard/customers/${openOrder.customerId}`
          : '/dashboard/orders/web-orders',
        is_read: false,
      });
    }
    replyText = formatChatbotOrderVerifiedReply(openOrder, needsAttention);
  }

  let autoSent = false;
  let fbMid: string | null = null;
  let deliveryError: string | null = null;

  if (params.settings.autoSendEnabled) {
    const humanTookOver = params.checkHumanSinceAt
      ? await hasHumanInterventionDuringGeneration(
          supabase,
          params.psid,
          params.checkHumanSinceAt,
          params.classifiedLogIds
        )
      : false;
    if (!humanTookOver) {
      const sendStartedMs = Date.now();
      const sendRes = await sendMessengerReply(supabase, {
        psid: params.psid,
        text: replyText,
        isAutomated: true,
        lastCustomerMsgAt: params.lastCustomerMsgAt,
      });
      autoSent = sendRes.ok;
      fbMid = sendRes.messageId;
      deliveryError = sendRes.error || null;
      if (sendRes.ok) {
        await saveBotSentLogRow(supabase, {
          psid: params.psid,
          customerName: params.customerName,
          text: replyText,
          channel: sendRes.channel,
          fbMid,
          sendStartedMs,
          extraMeta: { messenger_shop_order_id: openOrder.id, order_code: openOrder.orderCode },
        });
      }
    }
  }

  await supabase.from('chatbot_replies').insert({
    psid: params.psid,
    customer_id: openOrder.customerId,
    customer_name: params.customerName || openOrder.receiverName,
    source_log_ids: params.sourceLogIds,
    customer_message_excerpt: excerpt,
    topic: 'order_intake',
    confidence: 0.96,
    should_escalate: nextStatus === 'needs_attention',
    escalation_reason:
      nextStatus === 'needs_attention'
        ? openOrder.verificationChecks.needsAttentionReasons.join('; ')
        : null,
    ai_reasoning: `Messenger Cart ${openOrder.orderCode} reply classified as ${kind} -> ${nextStatus}.`,
    draft_reply: replyText,
    status: autoSent ? 'auto_sent' : 'draft',
    fb_mid: fbMid,
    delivery_error: deliveryError,
  });

  return { handled: true };
}

export async function tryHandleOpenShopOrderReply(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerName: string | null;
    latestCustomerText: string;
    settings: ChatbotSettings;
    lastCustomerMsgAt: string | null;
    sourceLogIds: string[];
    checkHumanSinceAt: string | null;
    classifiedLogIds: string[];
  }
): Promise<{ handled: boolean; promptContext?: string }> {
  const openOrder = await findOpenShopOrderForThread(
    supabase,
    params.psid,
    params.latestCustomerText
  );
  if (!openOrder) return { handled: false };
  return handlePendingShopOrderVerification(supabase, { ...params, openOrder });
}

export function maybeAppendSignedShopLink(
  draftReply: string,
  opts: {
    settings: Pick<ChatbotSettings, 'shopLinksEnabled' | 'shopBaseUrl'>;
    attachShopProductId?: string | null;
    matchedProducts: MatchedProductContext[];
    psid: string;
    customerId?: string | null;
    hasOverdueInstallment?: boolean;
    shouldEscalate?: boolean;
  }
): string {
  if (!opts.settings.shopLinksEnabled || !opts.attachShopProductId) return draftReply;
  if (opts.hasOverdueInstallment || opts.shouldEscalate) return draftReply;
  if (/\/shop\b/i.test(draftReply)) return draftReply;

  const matched = opts.matchedProducts.find((p) => p.productId === opts.attachShopProductId);
  if (!matched) return draftReply;

  const url = buildSignedShopUrl({
    productId: matched.productId,
    psid: opts.psid,
    customerId: opts.customerId || null,
    source: 'bot',
    baseUrl: opts.settings.shopBaseUrl,
  });
  return `${draftReply.trim()}\n\nPwede nyo rin pong makita ang options at mag-order direkta dito:\n${url}`;
}
