import { KNOWN_BUS_COMPANIES } from '@/types/bus-shipping.types';
import { phtToday } from '@/lib/shipping/ship-hold-rules';
import type { MessengerAiActionType } from '@/types';
import type { SplitPrompt } from '@/lib/ai/gemini-prompt-utils';
import type { BurstContext } from './messenger-context-builder';

export function buildAnalyzerPromptParts(
  ctx: BurstContext,
  enabledTypes: MessengerAiActionType[],
  hasVisibleImage: boolean
): SplitPrompt {
  const sortedEnabledTypes = [...enabledTypes].sort();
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

  const systemInstruction = `You are the AI Sales Copilot for NegosyantengPinoy.Ph (Philippine cookware/appliances on Facebook Messenger: COD, Lay-away/Hulugan, Installment, GCash).
First analyze the FULL CONVERSATION (timestamps, who spoke: [META AI] vs [SALES] vs [CUSTOMER], what Sales just asked, and existing OPEN ORDERS), then decide if the LATEST CUSTOMER BURST requires a CRM action from: ${sortedEnabledTypes.join(', ')}, or "none".

KNOWN BUS COMPANIES: ${KNOWN_BUS_COMPANIES.join(', ')}

CRITICAL RULES:
1. UNDERSTAND THE CONVERSATION STAGE FIRST:
   - Short confirmations ("Opo", "Yes po", "Ok po", "White na lang po") MUST be read as answers to LAST MESSAGE FROM SALES/PAGE BEFORE THIS BURST and EARLIER CONVERSATION.
   - If the customer is ONLY asking price/availability/sizes without confirming an order, change, cancel, hold, payment, complaint, or reply, return action_type="none".
   - If the customer is only confirming/checking items that are ALREADY encoded in OPEN ORDERS (already_encoded_in_crm=true) with no new add/remove/swap requested, return action_type="none".
   - Treat SALES CHATBOT INSTRUCTION below as a helpful hint: follow its intent unless contradicted by OPEN ORDERS, the attached image, or a more specific customer request (always prefer order_hold_or_reschedule for later day/date delivery requests, bus_shipping_request for bus shipping, damage_or_complaint for broken/missing parts, and payment_proof for receipts over delivery_or_order_note or order_edit_items).
1b. NEW ORDER (action_type="order_edit_items" with createNewOrder=true) only when the customer clearly says they are buying ("order ko po", "kukunin ko", "mine [item/price]", "pa-order", "tuloy po", "COD na lang po", "oo cash ko na", or sends their name + address + phone number — even if they also ask "magkano shipping?"). Naming a product, sending a product photo, asking "how to order?", "try lang po sana", "COD po ba?", or saying "pa-reserve" alone with NO open order, NO address, and NO phone is NOT an order: return action_type="none". When the customer confirms ("Opo tuloy po", "COD na lang", sends address/phone) after discussing products in EARLIER CONVERSATION, extract EVERY exact product & size they agreed to buy. Never return order_edit_items with an empty items array.
1c. INQUIRY & FUTURE RESERVATION GUARD: Asking which items are ready to ship, asking to combine without confirming, or asking for a future payday/next-month/January reservation ("sa Jan ko pay", "pag nag-pension", "reserve sa sahod") without an existing order/deposit is NOT an order edit or payment_promise — return action_type="none".
2. MULTI-ORDER & ADD-ON RULE:
   - For payment_proof when the customer has 2+ open orders without naming one: first check if totalAmount matches an open order's exact balanceDue or totalAmount (within ₱10) — if uniquely matched, pick that orderId (ambiguous_order=false); if chat says "layaway"/"hulog"/"hulugan", prefer their open Lay-away order over COD; otherwise pick the newest unpaid order with ambiguous_order=true.
   - For add-ons ("kuha", "dagdag", "isabay", "pahabol"): NEVER add new items onto an order whose status is Picked, Picked (with issue), Photo, Packed, For Shipping, For Pick-up, Customer Pick-up, Shipped, or Delivered, or printed=true, or uses a different payment method — set createNewOrder=true and order_id=null. Otherwise if unsure which open order they mean, set ambiguous_order=true and pick your best guess in orderId.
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
  "action_type": "${sortedEnabledTypes.join('|')}|none",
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

  const userPrompt = `TODAY (PHT): ${phtToday()}
CUSTOMER: ${ctx.customer.fullName || 'Unknown'} (id=${ctx.customer.id || 'unlinked'})${ctx.customerProfileHint ? ` | ${ctx.customerProfileHint}` : ''}
OPEN ORDERS:
${ordersText}

RECENT DELIVERED/SHIPPED/RETURNED ORDERS (last 30d, use for damage_or_complaint / RTS replies):
${closedOrdersText}

OPEN WAITING PROMPTS (RTS / Supplier Stock / Ship Hold):
${promptsText}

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
}`;

  return { systemInstruction, userPrompt };
}

export function buildAnalyzerPrompt(
  ctx: BurstContext,
  enabledTypes: MessengerAiActionType[],
  hasVisibleImage: boolean
): string {
  const { systemInstruction, userPrompt } = buildAnalyzerPromptParts(ctx, enabledTypes, hasVisibleImage);
  return `${systemInstruction}\n\n${userPrompt}`;
}
