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
import { isMetaSystemOrNoise, type ThreadLogRow } from './meta-thread-state';

/** Web orders the customer can still confirm, change or cancel from Messenger. */
const OPEN_SHOP_STATUSES: MessengerShopOrder['status'][] = [
  'pending_confirmation',
  'customer_confirmed',
  'needs_attention',
];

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
      .in('status', OPEN_SHOP_STATUSES)
      .is('converted_order_id', null)
      .maybeSingle();
    if (byCode) {
      const row = byCode as Record<string, unknown>;
      if (row.psid && String(row.psid) === psid) {
        return mapShopOrderRow(row);
      }
      if (!row.psid && psid) {
        const { data: bound } = await supabase
          .from('messenger_shop_orders')
          .update({ psid, updated_at: new Date().toISOString() })
          .eq('id', row.id)
          .is('psid', null)
          .select('*')
          .maybeSingle();
        if (bound) return mapShopOrderRow(bound as Record<string, unknown>);
      }
    }
  }

  const cutoffIso = new Date(Date.now() - 72 * 3600_000).toISOString();
  const { data: byPsid } = await supabase
    .from('messenger_shop_orders')
    .select('*')
    .eq('psid', psid)
    .in('status', OPEN_SHOP_STATUSES)
    .is('converted_order_id', null)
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

/**
 * Changes the web order only while it is still open and not converted, so a reply the
 * bot is still working on (60-90 s burst wait) never undoes a sales approval.
 */
async function updateOpenShopOrder(
  supabase: SupabaseClient,
  orderId: string,
  patch: Record<string, unknown>
): Promise<boolean> {
  const { data, error } = await supabase
    .from('messenger_shop_orders')
    .update(patch)
    .eq('id', orderId)
    .in('status', OPEN_SHOP_STATUSES)
    .is('converted_order_id', null)
    .select('id');
  if (error) {
    console.error('[ShopVerifier] web order update failed:', error.message);
    return false;
  }
  return Boolean(data && data.length > 0);
}

async function notifyShopOrderAgent(
  supabase: SupabaseClient,
  order: MessengerShopOrder,
  title: string,
  message: string
): Promise<void> {
  if (!order.assignedAgentName) return;
  const { error } = await supabase.from('notifications').insert({
    sales_person_name: order.assignedAgentName,
    title,
    message: message.slice(0, 240),
    link: order.customerId ? `/dashboard/customers/${order.customerId}` : '/dashboard/orders/web-orders',
    is_read: false,
  });
  if (error) console.error('[ShopVerifier] notification insert failed:', error.message);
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
    /** True when sales (or Meta AI) own the chat: the bot never replies there. */
    suppressAutoSend?: boolean;
  }
): Promise<{ handled: boolean; promptContext?: string }> {
  const kind = classifyCustomerOrderReply(params.latestCustomerText);
  const { openOrder } = params;
  const nowIso = new Date().toISOString();
  const excerpt = params.latestCustomerText.trim().slice(0, 300);
  const promptContext = formatPendingShopOrderContext(openOrder);

  if (kind === 'edit_or_question' || kind === 'unknown') {
    if (kind === 'edit_or_question' && openOrder.status !== 'needs_attention') {
      await updateOpenShopOrder(supabase, openOrder.id, {
        status: 'needs_attention',
        customer_reply_excerpt: excerpt,
        updated_at: nowIso,
      });
    }
    return { handled: false, promptContext };
  }

  // Already confirmed: a later "ok po" / "salamat" is ordinary chat, not a second confirmation.
  if (kind === 'confirm' && (openOrder.status === 'customer_confirmed' || openOrder.customerConfirmedAt)) {
    return { handled: false, promptContext };
  }

  let replyText = '';
  let nextStatus: MessengerShopOrder['status'] = openOrder.status;

  if (kind === 'cancel' && params.suppressAutoSend) {
    // Sales are in this chat: a "no" may answer something else they asked. Flag it, never cancel.
    const applied = await updateOpenShopOrder(supabase, openOrder.id, {
      status: 'needs_attention',
      customer_reply_excerpt: excerpt,
      updated_at: nowIso,
    });
    if (!applied) return { handled: false };
    await notifyShopOrderAgent(
      supabase,
      openOrder,
      `${openOrder.orderCode}: customer may want to cancel`,
      `${openOrder.receiverName} wrote "${excerpt.slice(0, 120)}". Check the chat, then cancel or approve the web order.`
    );
    return { handled: true };
  }

  if (kind === 'cancel') {
    nextStatus = 'cancelled';
    const applied = await updateOpenShopOrder(supabase, openOrder.id, {
      status: 'cancelled',
      cancel_reason: 'Customer cancelled via Messenger',
      customer_reply_excerpt: excerpt,
      updated_at: nowIso,
    });
    if (!applied) return { handled: false };
    await notifyShopOrderAgent(
      supabase,
      openOrder,
      `${openOrder.orderCode} cancelled by customer`,
      `${openOrder.receiverName} cancelled the web order in Messenger: "${excerpt.slice(0, 120)}".`
    );
    replyText = `Sige po, na-cancel na po namin ang order ${openOrder.orderCode}. Sabihan nyo lang po kami anytime kung may iba kayong hanap!`;
  } else {
    const needsAttention =
      openOrder.status === 'needs_attention' || openOrder.verificationChecks.needsAttentionReasons.length > 0;
    nextStatus = needsAttention ? 'needs_attention' : 'customer_confirmed';
    const applied = await updateOpenShopOrder(supabase, openOrder.id, {
      status: nextStatus,
      customer_confirmed_at: nowIso,
      customer_confirmed_via: 'chatbot',
      customer_reply_excerpt: excerpt,
      updated_at: nowIso,
    });
    if (!applied) return { handled: false };

    await notifyShopOrderAgent(
      supabase,
      openOrder,
      `${openOrder.orderCode} confirmed by customer`,
      `${openOrder.receiverName} replied CONFIRM in Messenger (${openOrder.paymentType}, ₱${Math.round(openOrder.estimatedTotal).toLocaleString()}). ${needsAttention ? 'Needs a check before approving.' : 'Ready to approve.'}`
    );
    replyText = formatChatbotOrderVerifiedReply(openOrder, needsAttention);
  }

  let autoSent = false;
  let fbMid: string | null = null;
  let deliveryError: string | null = null;

  if (params.settings.autoSendEnabled && !params.suppressAutoSend) {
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
        ? openOrder.verificationChecks.needsAttentionReasons.join('; ') || 'Customer asked for a change'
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
    suppressAutoSend?: boolean;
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

export async function tryVerifyShopOrderOnBypassedThread(
  supabase: SupabaseClient,
  params: {
    psid: string;
    logsChron: Array<ThreadLogRow & { customer_name?: string | null }>;
    unprocLogs: ThreadLogRow[];
    unprocIds: string[];
    lastCustomerMsgAt: string | null;
    settings: ChatbotSettings;
    suppressAutoSend: boolean;
  }
): Promise<boolean> {
  const custTexts = params.unprocLogs
    .filter((l) => l.sender_type === 'customer' && !isMetaSystemOrNoise(l.message_text))
    .map((l) => (l.message_text || '').trim())
    .filter(Boolean);
  if (custTexts.length === 0) return false;

  const latestCustomerText = custTexts.join('\n');
  const openOrder = await findOpenShopOrderForThread(supabase, params.psid, latestCustomerText);
  if (!openOrder) return false;

  const customerName =
    params.logsChron.find((l) => l.customer_name && !l.customer_name.startsWith('Customer-'))?.customer_name || null;
  const res = await handlePendingShopOrderVerification(supabase, {
    psid: params.psid,
    customerName,
    latestCustomerText,
    openOrder,
    settings: params.settings,
    lastCustomerMsgAt: params.lastCustomerMsgAt,
    sourceLogIds: params.unprocIds,
    checkHumanSinceAt: params.logsChron[params.logsChron.length - 1]?.created_at ?? params.lastCustomerMsgAt,
    classifiedLogIds: params.logsChron.map((l) => l.id),
    suppressAutoSend: params.suppressAutoSend,
  });
  return res.handled;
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
