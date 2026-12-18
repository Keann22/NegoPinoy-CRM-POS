import { KNOWN_BUS_COMPANIES } from '@/types/bus-shipping.types';
import { phtToday } from '@/lib/shipping/ship-hold-rules';
import type {
  CopilotActionPayload,
  MessengerAiActionType,
} from '@/types';
import { CopilotError, type BurstContext } from './messenger-context-builder';
import { parseAnalyzedPayload } from './messenger-payload-parser';
import { callColabChatJson, isColabLlmEnabled } from '@/lib/ai/colab-llm';
import { isFuturePaymentPromiseText } from '@/lib/messenger-ai/card-guard-rules';

export interface AnalyzedBurstAction {
  actionType: MessengerAiActionType | 'none';
  confidence: number;
  ambiguousOrder: boolean;
  orderId: string | null;
  aiReasoning: string;
  summaryTaglish: string;
  draftReply: string | null;
  proposedPayload: CopilotActionPayload | null;
}

const RETRYABLE_HTTP = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchImageInline(url: string): Promise<{ mimeType: string; data: string } | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 3_500_000) return null;
    const mimeType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    const buf = Buffer.from(await res.arrayBuffer());
    return { mimeType, data: buf.toString('base64') };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export function buildAnalyzerPrompt(
  ctx: BurstContext,
  enabledTypes: MessengerAiActionType[],
  hasVisibleImage: boolean
): string {
  const formatOrders = (list: typeof ctx.openOrders, emptyMsg: string) =>
    list.length
      ? list
          .map(
            (o) =>
              `- id="${o.id}" (${o.shortId}) | ${o.orderDate} | ${o.paymentMethod} | ${o.status} | printed=${o.isPrinted} | total=₱${o.totalAmount} | bal=₱${o.balanceDue} | items: ${o.items
                .map((i) => `${i.quantity}x ${i.productName} [productId=${i.productId}, ₱${i.unitPrice}]`)
                .join('; ')}`
          )
          .join('\n')
      : emptyMsg;

  const ordersText = formatOrders(ctx.openOrders, 'None (customer has 0 open orders)');
  const closedOrdersText = formatOrders(ctx.recentClosedOrders, 'None');
  const promptsText = ctx.waitingPrompts.length
    ? ctx.waitingPrompts
        .map(
          (p) =>
            `- promptId="${p.promptId}" | type=${p.promptType} | orderId="${p.orderId}" (${p.shortOrderId}) | ${p.summary} | choices: ${p.allowedChoices.join(', ')}`
        )
        .join('\n')
    : 'None';

  const variantsText = ctx.candidateVariants.length
    ? ctx.candidateVariants
        .map((v) => {
          const tags = [
            v.visualSimilarity ? `VISUAL PHOTO MATCH ${Math.round(v.visualSimilarity * 100)}%` : null,
            v.fromChatbotDraft ? 'IN CHATBOT DRAFT' : null,
          ].filter(Boolean);
          return `- id="${v.id}" | ${v.name} | ₱${v.sellingPrice} | shelf=${v.shelfStock}${tags.length ? ` [${tags.join(', ')}]` : ''}`;
        })
        .join('\n')
    : 'None matched';
  const aliasText = ctx.matchedAliases.length
    ? ctx.matchedAliases.map((a) => `- "${a.phrase}" => ${a.productName} (id="${a.productId}")`).join('\n')
    : 'None';
  const lessonsText = ctx.lessons.length
    ? ctx.lessons.map((l) => `- [${l.actionType} / ${l.verdict}] ${l.lessonText}`).join('\n')
    : 'None yet';
  const threadText =
    ctx.formattedEarlierThread ||
    ctx.recentThread.map((m) => `[${m.senderType === 'customer' ? 'CUSTOMER' : 'SALES'}]: ${m.text}`).join('\n') ||
    '(no earlier messages)';

  const chatbotHintLines: string[] = [];
  if (ctx.chatbotHint) {
    const h = ctx.chatbotHint;
    if (h.handoff?.needed) {
      chatbotHintLines.push(
        `- SALES CHATBOT INSTRUCTION: intent=${h.handoff.intent}${h.handoff.orderId ? `, orderId=${h.handoff.orderId}` : ''} — "${h.handoff.instruction || 'Follow customer confirmation'}"`
      );
    }
    if (h.recentTopic) chatbotHintLines.push(`- Chatbot topic: ${h.recentTopic}${h.transferReason ? ` (transfer: ${h.transferReason})` : ''}`);
    if (h.orderDraft?.items?.length) {
      chatbotHintLines.push(
        `- Chatbot staged items: ${h.orderDraft.items.map((i) => `${i.quantity}x ${i.productName}${i.productId ? ` [${i.productId}]` : ''}`).join(', ')}`
      );
    }
    if (h.buyerNeeds && Object.values(h.buyerNeeds).some(Boolean)) {
      chatbotHintLines.push(`- Buyer needs: ${JSON.stringify(h.buyerNeeds)}`);
    }
  }
  const chatbotSection = chatbotHintLines.length
    ? `\nSALES CHATBOT CONTEXT (from active/recent session):\n${chatbotHintLines.join('\n')}\n`
    : '';

  return `You are the AI Sales Copilot for NegosyantengPinoy.Ph (Philippine cookware/appliances on Facebook Messenger: COD, Lay-away/Hulugan, Installment, GCash).
First analyze the FULL CONVERSATION (timestamps, who spoke: [META AI] vs [SALES] vs [CUSTOMER], what Sales just asked, and existing OPEN ORDERS), then decide if the LATEST CUSTOMER BURST requires a CRM action from: ${enabledTypes.join(', ')}, or "none".

TODAY (PHT): ${phtToday()}
CUSTOMER: ${ctx.customer.fullName || 'Unknown'} (id=${ctx.customer.id || 'unlinked'})${ctx.customerProfileHint ? ` | ${ctx.customerProfileHint}` : ''}
OPEN ORDERS:
${ordersText}

RECENT DELIVERED/SHIPPED/RETURNED ORDERS (last 30d, use for damage_or_complaint / RTS replies):
${closedOrdersText}

OPEN WAITING PROMPTS (RTS / Supplier Stock / Ship Hold):
${promptsText}

KNOWN BUS COMPANIES: ${KNOWN_BUS_COMPANIES.join(', ')}

LEARNED PRODUCT ALIASES:
${aliasText}

CANDIDATE PRODUCT VARIANTS (NEVER use a parent product; ONLY use ids from here or from open order items):
${variantsText}

RECENT MISTAKE LESSONS FROM STAFF CORRECTIONS (avoid repeating these!):
${lessonsText}
${chatbotSection}
EARLIER CONVERSATION (oldest -> newest):
${threadText}

LAST MESSAGE FROM SALES/PAGE BEFORE THIS BURST:
${ctx.lastStaffQuestion || 'None'}

LATEST CUSTOMER BURST TO ANALYZE:
${ctx.burst.chatExcerpt}
${
  hasVisibleImage
    ? ctx.visualMatchCount > 0
      ? '(Customer attached a photo — visual catalog search found matching product(s) marked [VISUAL PHOTO MATCH]. Inspect carefully: ONLY return payment_proof if the image is clearly a GCash/Bank/remittance receipt showing a paid peso amount and/or reference number. Product photos are NOT payment proofs!)'
      : '(Customer attached a photo — inspect carefully: ONLY return payment_proof if the image is clearly a GCash/Bank/remittance receipt showing a paid peso amount. Product photos, catalog screenshots, or selfies are NOT payment proofs!)'
    : ctx.burst.attachmentUrl
      ? '(Customer attached a photo, but the image could not be loaded — do NOT guess payment_proof unless the text explicitly gives a peso amount and/or reference number.)'
      : ''
}

CRITICAL RULES:
1. UNDERSTAND THE CONVERSATION STAGE FIRST:
   - Short confirmations ("Opo", "Yes po", "Ok po", "White na lang po") MUST be read as answers to LAST MESSAGE FROM SALES/PAGE BEFORE THIS BURST and EARLIER CONVERSATION.
   - If the customer is ONLY asking price/availability/sizes without confirming an order, change, cancel, hold, payment, complaint, or reply, return action_type="none".
   - If the customer is only confirming/checking items that are ALREADY encoded in OPEN ORDERS (already_encoded_in_crm=true) with no new add/remove/swap requested, return action_type="none".
   - Treat SALES CHATBOT INSTRUCTION above as a helpful hint: follow its intent unless contradicted by OPEN ORDERS, the attached image, or a more specific customer request (always prefer order_hold_or_reschedule for later day/date delivery requests, bus_shipping_request for bus shipping, damage_or_complaint for broken/missing parts, and payment_proof for receipts over delivery_or_order_note or order_edit_items).
1b. NEW ORDER (action_type="order_edit_items" with createNewOrder=true) only when the customer clearly says they are buying ("order ko po", "kukunin ko", "mine [item/price]", "pa-order", "tuloy po", "COD na lang po", "oo cash ko na", or sends their name + address + phone number — even if they also ask "magkano shipping?"). Naming a product, sending a product photo, asking "how to order?", "try lang po sana", "COD po ba?", or saying "pa-reserve" alone with NO open order, NO address, and NO phone is NOT an order: return action_type="none". When the customer confirms ("Opo tuloy po", "COD na lang", sends address/phone) after discussing products in EARLIER CONVERSATION, extract EVERY exact product & size they agreed to buy. Never return order_edit_items with an empty items array.
1c. INQUIRY & FUTURE RESERVATION GUARD: Asking which items are ready to ship, asking to combine without confirming, or asking for a future payday/next-month/January reservation ("sa Jan ko pay", "pag nag-pension", "reserve sa sahod") without an existing order/deposit is NOT an order edit or payment_promise — return action_type="none".
2. MULTI-ORDER & ADD-ON RULE:
   - For payment_proof when the customer has 2+ open orders without naming one: first check if totalAmount matches an open order's exact balanceDue or totalAmount (within ₱10) — if uniquely matched, pick that orderId (ambiguous_order=false); if chat says "layaway"/"hulog"/"hulugan", prefer their open Lay-away order over COD; otherwise pick the newest unpaid order with ambiguous_order=true.
   - For add-ons ("kuha", "dagdag", "isabay", "pahabol"): NEVER add new items onto an order whose status is Picked, Picked (with issue), Photo, Packed, For Shipping, For Pick-up, Shipped, or Delivered, or printed=true, or uses a different payment method — set createNewOrder=true and order_id=null. Otherwise if unsure which open order they mean, set ambiguous_order=true and pick your best guess in orderId.
2b. HOLD vs PAYMENT PROMISE: If the customer asks to delay payment or shipping on an UNSHIPPED open order ("next month na lang bayad lahat", "wag muna i-ship", "sa Monday na ibook", "walang tao sa bahay"), return order_hold_or_reschedule (holdKind="payment" or "date"), NOT payment_promise. Use payment_promise only when promising a payment date on an already-delivered Installment or ongoing Lay-away without requesting a shipping hold.
2c. BUS SHIPPING: When the customer asks to send ALL their open orders via bus ("lahat yan", "sabay-sabay sa Victory"), include ALL open order IDs in payload.orderIds.
3. For payment_proof: ONLY return payment_proof when the payment has ALREADY been sent — either (a) a REAL payment receipt screenshot is visible, OR (b) the customer explicitly states in past/completed tense that they already sent/paid ("nagsend na po", "nagbayad na po", "sent na po", "payment done", "napadala na", "na-transfer ko na") with a peso amount and/or reference number. NEVER return payment_proof when the customer only says they WILL pay in the future ("mag-send po ako ng 1k", "magbabayad ako bukas", "mamaya ko isend", "will send", "tom na lang", "sa sahod", "isabay sa [date]"), even if they state a peso amount (use payment_promise, order_hold_or_reschedule, or none instead). Never trigger payment_proof on product photos (especially when [VISUAL PHOTO MATCH] is present), chat screenshots, or unloaded images with no amount. Read totalAmount, 13-digit referenceNumber, ocrText snippet (incl. receiver phone), and split shares across open orders if mentioned. For paymentMethod, use the RECEIVING (TO) account, not the sender's bank: BDO/BPI InstaPay sent TO G-Xchange/GCash or 09171869554/09232902128 is "GCash"; transfers sent TO our BDO (012900000463) or BPI (3905842246) are "Bank Transfer".
4. For waiting_prompt_reply: ONLY match if OPEN WAITING PROMPTS has an active prompt for this customer/order; reuse its exact promptId and one of its allowedChoices.
5. For damage_or_complaint: match against delivered/shipped/open order items ("basag", "sira", "kulang", "maling item").
6. For delivery_or_order_note: capture delivery gate/landmark notes or alternate receiver name/phone (never change main customer profile).
7. Always write summary_taglish (clear 1-line headline) and draft_reply (warm 1-2 sentence Taglish reply for sales to copy & send).
8. draft_reply must NEVER claim something staff or owners have not done yet. For payment_proof say the screenshot was received and will be checked and posted to the order. Never write "na-receive/confirmed/verified na ang payment" or promise a ship date, refund, replacement, or that a cancel/change is already done. Never guess Ma'am or Sir from the name: use the first name with "po" or "Ma'am/Sir".
8b. For order_cancel, draft_reply is a warm, empathetic, no-pressure Taglish SAVE-THE-SALE reply tailored to the customer's reason: e.g. offer to hold shipping until payday (budget), Lay-away/Hulugan (pay little by little), or a variant/item swap (wrong color/size, changed mind). Acknowledge their reason first, offer ONE fitting option, and say it's okay if they still want to cancel. No urgency ("ubos na", "last na"), no discounts, and never say the order is already cancelled or refunded (Rule 8 still applies).

Return ONLY JSON:
{
  "conversation_analysis": {
    "conversation_stage": "inquiring|choosing_variant|confirming_new_order|editing_open_order|sending_payment|requesting_hold|requesting_cancel|requesting_bus|reporting_issue|already_handled|casual_chat",
    "what_sales_last_asked": "short summary or null",
    "products_being_discussed": ["product + size/color from full thread"],
    "already_encoded_in_crm": false,
    "why_action_or_none": "1-2 sentences tying the latest burst to the earlier conversation and open orders"
  },
  "action_type": "${enabledTypes.join('|')}|none",
  "confidence": 0.0 to 1.0,
  "ambiguous_order": true/false,
  "order_id": "uuid or null",
  "ai_reasoning": "short explanation of why",
  "summary_taglish": "1-line card headline",
  "draft_reply": "warm Taglish reply for sales to copy & send, or null if none",
  "payload": {
    "kind": "same as action_type",
    - order_edit_items: { "kind":"order_edit_items", "orderId":"uuid|null", "createNewOrder":bool, "newOrderPaymentType":"COD|Lay-away|Full Payment", "items":[{"op":"add|remove|set_qty|swap","productId":"uuid|null","productName":"string","replaceProductId":"uuid|null","replaceProductName":"string|null","quantity":1,"unitPrice":0,"phraseUsed":"customer words"}], "note":"string|null" }
    - order_hold_or_reschedule: { "kind":"order_hold_or_reschedule", "orderId":"uuid|null", "holdKind":"with_orders|payment|adding|date|other", "shipVia":"courier|bus", "checkOn":"YYYY-MM-DD", "withOrderIds":["uuid"], "note":"string" }
    - order_cancel: { "kind":"order_cancel", "orderId":"uuid|null", "reason":"string" }
    - payment_proof: { "kind":"payment_proof", "orderId":"uuid|null", "totalAmount":0, "paymentMethod":"GCash|Bank Transfer|Cash|Other", "referenceNumber":"string|null", "ocrText":"any phone/ref text seen on receipt", "shares":[{"orderId":"uuid","amount":0}], "note":"string|null" }
    - payment_promise: { "kind":"payment_promise", "orderId":"uuid|null", "promisedDate":"YYYY-MM-DD", "promisedAmount":0, "note":"string" }
    - bus_shipping_request: { "kind":"bus_shipping_request", "orderId":"uuid|null", "orderIds":["uuid"], "busCompany":"string", "destination":"bus station/city", "note":"string|null" }
    - damage_or_complaint: { "kind":"damage_or_complaint", "orderId":"uuid|null", "source":"damage_report|shipped_back", "reason":"Damaged in transit|Defective / not working|Wrong item|Missing item or part|Other", "items":[{"productName":"string","quantity":1}], "notes":"string", "attachPhoto":true }
    - waiting_prompt_reply: { "kind":"waiting_prompt_reply", "orderId":"uuid|null", "promptType":"rts|supplier_stock|ship_hold", "promptId":"string|null", "choice":"string", "checkOn":"YYYY-MM-DD|null", "shippingPayer":"us|customer|null", "note":"string|null" }
    - delivery_or_order_note: { "kind":"delivery_or_order_note", "orderId":"uuid|null", "deliveryNote":"string", "receiverName":"string|null", "receiverPhone":"string|null" }
  }
}`;
}

export async function analyzeMessengerBurst(
  ctx: BurstContext,
  enabledTypes: MessengerAiActionType[]
): Promise<AnalyzedBurstAction> {
  const useColab = isColabLlmEnabled();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!useColab && !apiKey) throw new CopilotError('GEMINI_API_KEY is not configured on the server.', 500);
  if (enabledTypes.length === 0) {
    return { actionType: 'none', confidence: 0, ambiguousOrder: false, orderId: null, aiReasoning: 'No enabled actions.', summaryTaglish: '', draftReply: null, proposedPayload: null };
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const inlineImg = ctx.burst.attachmentUrl ? await fetchImageInline(ctx.burst.attachmentUrl) : null;
  const promptText = buildAnalyzerPrompt(ctx, enabledTypes, Boolean(inlineImg));
  const parts: Array<Record<string, unknown>> = [{ text: promptText }];
  if (inlineImg) parts.push({ inline_data: { mime_type: inlineImg.mimeType, data: inlineImg.data } });

  const backoffs = [1500, 4000];
  let rawText: string | undefined;

  if (useColab) {
    rawText = await callColabChatJson({
      promptText,
      inlineImageBase64: inlineImg?.data,
      temperature: 0.15,
      maxTokens: 2048,
    });
  } else {
    for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 28_000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              temperature: 0.15,
              responseMimeType: 'application/json',
              maxOutputTokens: 2560,
              thinkingConfig: { thinkingBudget: Math.max(0, Number(process.env.COPILOT_THINKING_BUDGET ?? 512)) },
            },
          }),
        }
      );

      if (res.status === 402) {
        throw new CopilotError('Gemini AI Studio prepayment credits are depleted (HTTP 402). Top up credits to scan chats.', 402);
      }
      if (!res.ok) {
        if (RETRYABLE_HTTP.has(res.status) && attempt < 2) {
          await sleep(backoffs[attempt]);
          continue;
        }
        const errBody = await res.text().catch(() => '');
        throw new CopilotError(`Gemini request failed (${res.status}): ${errBody.slice(0, 180)}`, 502);
      }
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) break;
    } catch (err) {
      if (err instanceof CopilotError) throw err;
      if (attempt < 2) {
        await sleep(backoffs[attempt]);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
    }
  }

  return parseRawAnalyzerResponse({
    rawText,
    ctx,
    enabledTypes,
    hasInlineImage: Boolean(inlineImg),
  });
}

export function parseRawAnalyzerResponse(params: {
  rawText: string | undefined;
  ctx: BurstContext;
  enabledTypes: MessengerAiActionType[];
  hasInlineImage: boolean;
}): AnalyzedBurstAction {
  const { rawText, ctx, enabledTypes, hasInlineImage } = params;
  if (!rawText) {
    return { actionType: 'none', confidence: 0, ambiguousOrder: false, orderId: null, aiReasoning: 'Empty AI response.', summaryTaglish: '', draftReply: null, proposedPayload: null };
  }

  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const convAnalysis =
    parsed.conversation_analysis && typeof parsed.conversation_analysis === 'object'
      ? (parsed.conversation_analysis as Record<string, unknown>)
      : null;
  const reasonedExplanation =
    (typeof convAnalysis?.why_action_or_none === 'string' && convAnalysis.why_action_or_none.trim()) ||
    (typeof parsed.ai_reasoning === 'string' && parsed.ai_reasoning.trim()) ||
    '';

  let rawType = String(parsed.action_type || 'none').trim().toLowerCase();
  if ((rawType === 'new_order' || rawType === 'create_order') && enabledTypes.includes('order_edit_items')) {
    rawType = 'order_edit_items';
    if (!parsed.payload || typeof parsed.payload !== 'object') parsed.payload = {};
    (parsed.payload as Record<string, unknown>).createNewOrder = true;
  }
  if (rawType === 'none' || !enabledTypes.includes(rawType as MessengerAiActionType)) {
    return {
      actionType: 'none',
      confidence: Number(parsed.confidence || 0),
      ambiguousOrder: false,
      orderId: null,
      aiReasoning: reasonedExplanation || 'No CRM action needed.',
      summaryTaglish: '',
      draftReply: null,
      proposedPayload: null,
    };
  }

  const actionType = rawType as MessengerAiActionType;
  const openOrderIds = new Set(ctx.openOrders.map((o) => o.id));
  const allOrders = [...ctx.openOrders, ...ctx.recentClosedOrders];
  const allOrderIds = new Set(allOrders.map((o) => o.id));
  const variantMap = new Map(ctx.candidateVariants.map((v) => [v.id, v]));
  allOrders.forEach((o) =>
    o.items.forEach((it) => {
      if (!variantMap.has(it.productId)) {
        variantMap.set(it.productId, { id: it.productId, name: it.productName, sellingPrice: it.unitPrice, shelfStock: 0 });
      }
    })
  );

  const { orderId, ambiguousOrder, proposedPayload } = parseAnalyzedPayload({
    actionType,
    parsed,
    ctx,
    hasInlineImage,
    variantMap,
    openOrderIds,
    allOrderIds,
  });

  // Post-parse safety nets against common false positives.
  const emptyPay =
    actionType === 'payment_proof' &&
    proposedPayload?.kind === 'payment_proof' &&
    proposedPayload.totalAmount <= 0 &&
    !proposedPayload.referenceNumber;
  const emptyEdit =
    actionType === 'order_edit_items' &&
    proposedPayload?.kind === 'order_edit_items' &&
    proposedPayload.items.length === 0;
  const promiseWithoutOrder = actionType === 'payment_promise' && ctx.openOrders.length === 0;
  const futurePromiseAsProof =
    actionType === 'payment_proof' &&
    proposedPayload?.kind === 'payment_proof' &&
    // Any photo in the burst (even one that failed to load) may be the receipt: never drop it here.
    !ctx.burst.attachmentUrl &&
    !proposedPayload.referenceNumber &&
    isFuturePaymentPromiseText(ctx.burst.chatExcerpt);
  if (emptyPay || emptyEdit || promiseWithoutOrder || futurePromiseAsProof) {
    return {
      actionType: 'none',
      confidence: 0,
      ambiguousOrder: false,
      orderId: null,
      aiReasoning: futurePromiseAsProof
        ? 'Filtered by safety guard: customer only mentioned a future payment with no receipt photo or reference number.'
        : 'Filtered by safety guard (empty payment/items or promise without open order).',
      summaryTaglish: '',
      draftReply: null,
      proposedPayload: null,
    };
  }

  const conf = Number(parsed.confidence);
  return {
    actionType,
    confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0.1, conf)) : 0.6,
    ambiguousOrder,
    orderId,
    aiReasoning: reasonedExplanation || 'Detected from Messenger chat.',
    summaryTaglish: String(parsed.summary_taglish || `Action: ${actionType}`).slice(0, 160),
    draftReply: typeof parsed.draft_reply === 'string' && parsed.draft_reply.trim() ? parsed.draft_reply.trim() : null,
    proposedPayload,
  };
}
