# Copilot cards open the real forms: build plan (2026-12-09)

Owner decisions: `docs/BUSINESS_WORKFLOW.md` → Messenger AI Copilot → "Payment cards open the order's
Log Payment form, pre-filled" and "Hold, cancel, edit and new-order cards open the real forms too".
This file is the how. Phases 0–4 built & verified (2026-12-09); Phase 3 handover watch starts in 2-day dry-run mode.

Rule for every phase: a card never changes the CRM by itself. One click opens the **existing** form
already filled in; staff look, then Save. The save tells the card what happened, so the AI learns.

## Phase 0: shared plumbing (before payments)

1. **Cards for an order:** `GET /api/messenger-ai/for-order?orderId=` returns
   - `primary`: pending cards whose target order or one of whose payment shares is this order;
   - `hints`: pending payment cards of the same customer that point at another order
     ("AI saw a payment from this customer. Is it for this order?").
   Same visibility as AI Checks (`fetchVisibleOpenActions` in `messenger-copilot-queries.ts`: Show to Sales,
   assignee / Sales Team, Start fresh; owners see all), so it runs Card Guard and the sales grader first.
   Add an `orderId` filter there instead of a second query path.
2. **"Saved through the form":** extend `POST /api/messenger-ai/review` with `appliedVia: 'form'` and
   `result` (payment ids or order id). It never calls `executeCopilotAction`; it compares the saved values
   with the card (amount, order, shares, items) and records `correct` (unchanged) or `edited` (+ lesson via
   `recordReviewLearning`). Today `checkOnly` only exists for `correct` (`messenger-copilot-service.ts` ~L264).
3. **Resolve without saving:** Already logged / Not a payment / Not this order use the existing
   `closeCardAsHandled` (handledReason) and reject paths. Closing a form without saving does nothing.
4. **Lists refresh on focus:** AI Checks, Tasks' Messenger Checks and the Urgent Pop-up refetch on
   `visibilitychange`, so a card handled in the order tab disappears when staff come back. No cross-tab sync.
5. **Split the rollout switch:** `order_edit_items` covers both new orders and edits, so Show to Sales /
   Urgent Pop-up can't turn on new orders alone. Add a rule row `order_create` (cards with
   `createNewOrder` or no order) and use it in `fetchVisibleOpenActions` and `urgency.ts`. Migration needed.

## Phase 1: payments

Size warning: `log-payment-dialog.tsx` is at 398 code lines (limit 400). Split it first: move the
proof field and the split/store-credit sections into their own components.

1. **Pre-filled Log Payment:** `LogPaymentDialog` gets `copilotActionId?`. With it, the dialog loads the
   card and fills amount, method, reference (new optional field), date, notes and, for a split, ticks the
   orders with their shares (`useGcashTransfer`).
2. **The dialog finds the card itself:** opened from anywhere (order page, Orders list row, Customer
   Detail), it calls `for-order` and shows a strip "AI saw a ₱8,500 GCash from this customer. Use it?" One
   change covers all three entry points.
3. **Use this photo:** the screenshot is shown large next to the amount. Payment photos are already
   copied to storage at scan time (`persistMessengerProofImage`, `messenger-copilot-service.ts` ~L111);
   if a card still has a Messenger CDN link, persist it when the dialog opens. The schema accepts
   `existingProofUrl` instead of a file; `submitStandardPayment` / `submitTransferPayment` skip the upload.
4. **Check before saving:** new `POST /api/payments/precheck` (reference, amount, shares, customer). Move
   `assertNotDuplicatePayment` (`messenger-payment-executor.ts`) into a shared service and return one of:
   - `ok`;
   - `partly_logged` (same customer, shares < screenshot): "₱820 of this GCash isn't on any order yet" →
     **Add the rest to another order** (new `appendTransferShare` in `gcash-transfer-service.ts`);
   - `fully_logged` → **Close the card**;
   - `other_customer` → owners only, reason required, flagged;
   - `whole_amount_on_one_order` → **Split this payment** (new `convertPaymentToTransfer`; refuse on a
     Verified payment unless owner).
   Log Payment has no server-side duplicate check today (the reused-reference warning runs after the save,
   in `extract-ocr`), so this also protects ordinary payments that have a reference.
5. **Order page banner** (`src/components/dashboard/orders/copilot-order-banner.tsx`, new): under the
   order header in `orders/[id]/page.tsx`. Full banner on `primary` cards (age "9 days ago", **Log this
   payment**, Already logged, Not a payment, Not this order); a one-line hint for `hints`. Hidden for
   Inventory-only staff. `?copilotAction=<id>` opens the dialog right away.
6. **AI Checks / Urgent Pop-up:** a payment card's main button becomes **Open order ↗** (a real
   `<a target="_blank">` to `/dashboard/orders/<id>?copilotAction=<id>`, iPhone/Huawei safe). No order
   linked yet: the existing order search in the Edit dialog, with "View order ↗" per result.
7. **Card Guard fix** (`copilot-card-guard.ts` `payment_proof` case ~L315): a matching reference alone
   closes the card; payments of one `transfer_id` are summed against the card total.
8. **Learning:** after the save, call review with `appliedVia: 'form'` and the payment ids.

Done when: a payment card can only be applied through the form; a reused reference can't be saved twice
without an owner; Card Guard closes a card that sales split by hand.

## Phase 2: new orders

1. **One card per chat:** when a scan stages a new-order card and the chat already has a pending one,
   update that card's items instead of inserting (`messenger-copilot-service.ts` staging). Card Guard's
   duplicate rule stays as the backstop.
2. **Pre-filled New Order:** `OrderDialog` create mode (`order-dialog.tsx`, `useOrderDialog.ts`) gets a
   controlled `open` plus `prefill` (customer, shipping name/phone/address, items + price type, payment
   method, `chatPrices`). Each line shows the CRM price; when the chat said another price: "Customer was
   told ₱195 in chat". Out-at-supplier "customer knows and agrees" stays as is.
3. **Customer:** look up by phone first (`customers.mobile_number`, `orders.shipping_phone`, digits only,
   last 10); use the match. No match: create the customer and link the chat (`linkChatToCustomer`,
   `chat-link-service.ts`).
4. **Add or new** (default; the agent can switch). Pure function + unit test:
   open lay-away / installment → new; COD not picked → add (opens Edit Order pre-filled); picked → new,
   with "Add to #…" (reprint alert follows); packed or later → new only.
5. **Installment:** customer with a past Installment order → New Order. First-timer: "First installment?
   Check Jessa's sheet", New Order only after ticking "Approved in Jessa's sheet".
6. **Urgent when it's a real order:** `urgency.ts` makes a new-order card urgent when the chat has name,
   phone and address and the customer confirmed (today: confidence 80%+ with items).
7. **Learning:** the saved order is reported with `appliedVia: 'form'`; Card Guard's `findNewOrder` stays
   as the backstop. Move `findNewOrder` into a shared module (Phase 3 uses it).

Done when: a confirmed chat with details pops up for its agent, Create order opens New Order filled in,
and saving closes the card.

## Phase 3: unanswered handover watch

1. **Table** `chat_handover_watch`: psid, customer_id, transfer_at, transfer_reason, assigned agent,
   first_human_reply_at, order_id, owner_alerted_at, agent_alerted_at, status.
2. **Scan** piggybacks on `/api/chatbot/auto-scan` with the same 5-minute throttle as
   `runThrottledFollowupScan`. `classifyMetaThread` (`meta-thread-state.ts`) already separates Meta AI,
   automated greetings, our bot and people (`latestHumanReplyAt`).
3. **Clock:** shift hours only (8 AM - 9 PM PHT). No reply from a person within 2 hours → owner pop-up.
   A reply but no order → agent pop-up at 6 PM (reply after 4 PM: noon next day) → owner the next morning.
   Order found with the shared `findNewOrder` (phone, customer record, order # in chat, name).
4. **Dry run first:** 2 days of saving rows without pop-ups, then compare with the chats by hand.

## Phase 4: hold, cancel, edit (after phases 1-3 are used)

- Hold: banner opens `ship-hold-dialog.tsx` with the card's reason, ship via, ask date, ship-with orders.
- Cancel: save-the-sale reply first (new Sales Chatbot job using the full persona from
  `chatbot-customer-context.ts`), then Waiting → Still wants to cancel (opens `cancel-order-dialog.tsx`
  with the reason) / Customer stays.
- Edit: Edit Order pre-filled, each AI line highlighted with the chat line it came from.

## Checks for every phase

- `npm run typecheck`, `npm run check:lines`, `npm run build`. `messenger-sales-grader.ts` is at 391 lines.
- Unit tests without the DB: precheck outcomes, add-or-new rule, handover clock (shift hours, 4 PM rule).
- Browser test only on the fake order #68BF109 (owner ↔ Keneth Sales); no test payments on real orders.
- Baseline before release (script, results stay local): payment cards closed by a person vs Card Guard vs
  nobody; handovers with no reply in 2 hours; confirmed chats with no order in 24 hours (2026-12-09
  check: 21 customers in 5 days).

## Owner decisions (2026-12-09)

1. **Owners' AI Copilot page:** Form for everyone (including owners). No one-tap Apply on payment cards anywhere; all payment cards open the real Log Payment form.
2. **Split this payment (`convertPaymentToTransfer`):** Sales can split a **Pending** payment; **Verified** payments are **owners-only**.
3. **Handover watch schedule (Phase 3):** Dashboard-driven via `/api/chatbot/auto-scan` is enough for now (plus a 2-line hook in `/api/cron/chatbot-scan` when Phase 3 is built).
