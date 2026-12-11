# NegoPinoy CRM POS: Progress Board

The one place to see what is being worked on, what is next, and what is done.
**Two AI coders work on this project: Claude (Claude Code) and Antigravity.**
Both must keep this file current. Dates and times are Philippine time (UTC+8).

## Rules for every agent (Claude and Antigravity)

1. **Before you start:** read this file. If the files you need are listed under
   "In progress" by the other agent, stop and ask the owner first.
2. **When you start a task:** add it under "In progress" with your name
   (Claude / Antigravity), the date, the files or area, and one line on the goal.
3. **When you stop without finishing:** update its status line ("half done:
   UI built, API not yet", "waiting on owner: ...") so the other agent can pick
   it up or leave it alone.
4. **When you finish:** move it to the top of "Done recently" with the date and
   commit hash. Put new business rules in `docs/BUSINESS_WORKFLOW.md`, not here.
5. **Commit only your own files** (`git diff --cached --stat` before committing).
   The other agent may have uncommitted work in the same checkout.
6. Keep entries short (1-3 lines). Details go in the commit, BUSINESS_WORKFLOW.md,
   architecture.md or a plan in `docs/handover/`.
7. Trim "Done recently" to about the last 30 days; older history is in `git log`.

---

## In progress

Format: `- **Task** (Agent, started YYYY-MM-DD). Files/area. Status.`

- **In-app CRM Help Assistant button** (Antigravity, started 2026-12-10). `src/types/help.types.ts`, `src/lib/help/`, `src/app/api/help/ask/route.ts`, `src/components/dashboard/help/`, `src/app/dashboard/layout.tsx`. Header `? Help` button opening a context- & role-aware Q&A drawer so staff/owners can ask what to do on any page.

- **PDD Sync v2 review fixes** (Claude, started 2026-12-05). `src/lib/pdd-status-mapper.ts`, `src/lib/services/pdd/pdd-*`, `extensions/pdd-sync/`, PDD Prices card. Fixing stage jumps, FX overwrite, reopened reviews.

Other uncommitted files seen 2026-11-25: `.claude/launch.json`,
`docs/staff-guides/connect-messenger-chat.html`, `scripts/reports/1-week-buy-list.html`,
and new BUSINESS_WORKFLOW.md sections (Copilot, task actions).

## Next up

1. **Messenger AI Sales Copilot — Owner Dry-Run & Meta Send API**: dry-run on
   `/dashboard/approval-queue`, enable `show_sales_popup` when ready, tune
   `auto_apply` at ≥ 95% accuracy, and wire Meta Send API once Meta approves
   permissions (`docs/handover/2026-11-24_messenger_ai_sales_copilot_plan.md`).
   Auto-scan only started working 2026-11-30 (had never run); there were 0 reviewed cards then.
   Chatbot: rerun `scripts/chatbot-backtest.ts` after persona/FAQ changes (reports stay local: real customer data).
   Chatbot next: watch the first follow-up pop-ups (5 created 2026-12-01 11:07 AM); link chats to orders (to measure closing); shorter drafts; rerun `scripts/chatbot-replay-test.ts` after each (now 54% good, 13% hand-offs, 83% OK to send). New chats join the library daily (cron).
2. **Physical stock breakdown** (On the shelf → Picked → Packed → Total). See
   BUSINESS_WORKFLOW.md "Unallocated stock is kept and counted".
3. **Customer profile and recommendations, follow-up** (phase 2 released 2e3e586; fallback retry & trigger/cron tuning done 2026-12-01):
   all 352 `heuristic-fallback` profiles upgraded to `gemini-2.5-flash` and backlog cleared; monitor what sales use (`Tama` / `Correct`).
   BUSINESS_WORKFLOW.md.

## Waiting on the owners

- **Wrong GCash statement verifications from the Dec 4 uploads** (found 2026-12-07): uploaded before the
  one-line-one-payment fix (ba2708f, Dec 5), so 4 statement lines (Dec 2-3) each verified 2-3 different
  customers' payments (11 payments, at most 4 right), e.g. #8264894 + #F4634A7 on one ₱500 line. Also 3 older
  lines (Oct 9, Oct 10, Nov 5). Owner to decide: set them back to Pending to re-match on the next upload.
- **Meta's own chatbot quotes old prices** (found 2026-11-30): rice barrels went up ~Nov 16
  in the CRM (25kg ₱1,590 → ₱1,640, 5kg ₱650 → ₱750, 55kg ₱2,410 → ₱2,460) and orders charge
  the new price, but Meta's AI agent still quotes the old ones. Update its product info in
  Business Suite (only owners can).
- **Product named "create a description for this product…"** (+ 2 variants, Body only /
  Body+Cutlery Drainer, ₱650/₱700): needs its real name.
- **Send staff the notes update**: `docs/staff-guides/2026-11-25_notes-update-inventory.txt`
  and `..._sales.txt` (paste into Messenger). No real tagged note sent yet as of
  2026-11-25 4:45 PM; check use after a few days.
- **18 historical store-credit gap orders**: fix after owners review the dry-run
  (BUSINESS_WORKFLOW.md "Store credit").
- **Orders on a main product**: #A435801 (5-layer rack filed under the 6-layer 120cm
  rack) and #DD58459 (HK Bank has no plain variant). The rest wait for sales (colors).
- **Customer persona: delivered installment still owing** = overdue (payment
  follow-up, no pitch)? BUSINESS_WORKFLOW.md "Customer profile".
- **Customer website** (`website/`): not launched; owner not happy with the look;
  hosting, claims, hulugan terms still open.

## Parked / ideas (not started)

- **Send chatbot / Live Chat replies through Pancake** (owner, 2026-11-30, future): Meta hasn't
  approved `pages_messaging`, so Pancake's API is the only way to send. Nothing built yet (Live
  Chat's "Pancake Mode" is only a label). Plan: a Pancake send path next to Meta's in
  `chatbot-burst-worker.ts` (`maybeDispatchAutoReply`) and Live Chat Send, behind the existing
  safety gates + 24-hour rule; check Pancake's API docs first. Owners: create a Pancake page
  token (env, never in chat) and decide auto-send vs staff taps Send. Also check whether sales
  answer in Pancake (then show drafts there). See the chatbot handover doc, section 5.
- Customer purchase planner on the website (after the website launches).
- Gamified customer wishlist app (behind the website launch).
- Blind counting against receipts (staff see names only, recount on mismatch).
- Telegram morning digest for the Priority List.
- Security follow-ups: lock the side-app tables; RLS for customer log-ins.
- Ready to Pick page is marked "temporary" (2026-11-23): decide keep or remove.
- **Messenger AI Sales Copilot — Future Backlog (Phase 3+)** (requested 2026-11-27; `docs/handover/2026-11-24_messenger_ai_sales_copilot_plan.md`):
  - Hot-lead & unanswered inquiry reminders before Facebook's 24-hour messaging window expires.
    Meta's "[System] Your AI agent transferred this…" notice = the chatbot handed the
    customer to sales; a natural start time for "no reply yet" (owner, 2026-11-28).
  - *"Nasaan na po order ko?"* tracking / ETA follow-up tasks.
  - *"Pa-inform po pag may stock na"* restock notification queue tied to Receiving / *May stock na*.

---

## Done recently

Newest first. Older history: `git log`. Feature rules: `docs/BUSINESS_WORKFLOW.md`.

- **2026-12-12** AI Copilot rollout to Sales (Antigravity, live DB): enabled `show_in_sales_tasks` and `auto_scan_enabled` for all 10 `messenger_ai_action_rules` types (`sales_visible_since = 2026-12-11T17:36:19Z` on the 9 newly enabled types; `show_sales_popup` kept ON for `payment_proof` only; `/dashboard/approval-queue` Owner-only).

- **2026-12-12** Performance quick wins & dead-code cleanup (Antigravity, fcf1435): decoupled `audit-proof-flow.ts` from `genkit`, deleted 15 unreachable `src/` files, 2 dead API routes (`/api/dev/dump`, `/api/inventory/procurement/wipe-ghost-stock`), 4 Firebase root files, unused `--chart-*` CSS/Tailwind tokens, and 3 stray `console.log` calls; uninstalled `recharts`, `genkit`, `@genkit-ai/google-genai`, `genkit-cli`, `pg` (`-566` packages) and moved `puppeteer` to `devDependencies`; added `optimizePackageImports: ['lucide-react', 'date-fns']`, migrated Google Fonts to `next/font/google`, and compressed `public/logo.png` (`582.6 KB → 27.4 KB`); converted `exceljs`, `xlsx`, `file-saver`, `html2canvas`, and `html-to-image` across 10 files to on-demand `await import(...)`; code-split 17 report tabs on `/dashboard/reports` (`410 kB → 186 kB`), click-only dialogs on `/dashboard/orders` (`467 kB → 367 kB`) and `/dashboard/orders/[id]` (`506 kB → 338 kB`), and `InventoryDashboard` / `DashboardAiChecksTab` on `/dashboard`; role-gated & staggered 5 Sales/Management popups in `DashboardLayout`; and fixed Sales double-fetch + sequential query waterfalls in `dashboard/page.tsx`, `useCustomersList.ts`, and `useOrderDetail.ts`. Verified `npm run typecheck` (0 errors), `npm run check:lines` (0 offenders), and `npm run build` (exit 0).

- **2026-12-12** Customer & Order Refund Workflow + Live Account Audit Cleanup (Antigravity, 22cf349): added Owner/Admin-only (`isManagementUser`) refund workflows for **Cancelled Paid Orders** (`recordCancelledOrderRefund`, `/api/orders/refund`, `RecordOrderRefundButton` on `/dashboard/orders/[id]`, and `'refund_now'` in `cancelOrder` / `CancelOrderDialog`) and **Store Credit Cash-Out** (`refundCustomerStoreCredit` with atomic `FOR UPDATE` RPCs, `/api/customers/store-credit/refund`, `RefundStoreCreditDialog` on `CustomerDetailHeader` / `/dashboard/customers/[id]`); excluded `Customer Refund (cancelled order)` & `Customer Refund (store credit cash-out)` from P&L operating expenses (`pnl-report.tsx`) while keeping both in Cash Flow (`cashflow-report.tsx`), wired `useOrderDetail.ts` & `StoreCreditLedgerTable.tsx` labels, and ran `scripts/fixes/fix-2026-12-12-customer-account-audit.mjs --apply` repairing 8 order/payment/SC accounts, 12 phantom SC clawbacks, and 2 hygiene fixes. Verified `refund-rules.test.ts` (11/11), `check:lines` (0 offenders), `typecheck` (0 errors), and `build` (exit 0).

- **2026-12-11–12** Inline Delivery Slip Receiving & Audit Fixes (Antigravity + Claude, ebfd9b0): added inline **Receive**, **Close Short**, and **Fill Expected** inside Delivery Slips (`delivery-slip-receive-rules.ts`, `delivery-slip-service.ts`, `DeliverySlipReceiveBar`, `useSlipReceiveDrafts`), stale-count & race guards (`receive-stale-check.ts`), Owner/Admin/Inventory receiving role guards (`receiving-roles.ts`, owner-only Trash cancel), and extracted `pending-pos-receive-service.ts` with conditional parent claims, `409` conflict handling, integer qty validation, and partial-commit tracking. Verified `delivery-slip-receive-rules.test.ts`, `receive-stale-check.test.ts`, `check:lines` (0 offenders), `typecheck` (0 errors), and `build` (exit 0).

- **2026-12-12** Picker: Find by product, phase 1 (Claude, c384c49): Picker page → Find by product (when no order is open). Look up an item, **Finish** with one tap the orders it completes (a Processing order's only line, or a Picked (with issue) order's last missing item); the rest is Open in Picker. Sorted Send today → OK to ship / Urgent → paid → oldest. `picker_finish_order` RPC (live, service role) refuses if the order changed since the list loaded; short shelf asks for the blind 3C count; inventory/owners/admins only; never-printed forms get Print form (no Reprint banner) and a "not printed yet" list; Picker Submit refuses if the order was picked meanwhile. Tested: rules test, rolled-back live DB test (shelf, edit, cancel/put-back), refusal paths, page loads with live data. Finish not tapped on a real order: owners test it first. Plan: `docs/handover/2026-12-12_picker_by_product_phase1_plan.md`.
- **2026-12-12** Statement amount differences must be settled (Claude, 81a863f): "Mark Verified" on "Ref found on statement, amount differs" verified any difference with one click (the earlier guard sat on the date/amount path, which only accepts ±₱1, so it never fired). Now **Settle & verify**: add the missing amount to a payment (order paid down, rest to store credit) or verify with a reason (`statement-mismatch-settle.ts`, `statement-mismatch-card.tsx`); reference auto-verify is ±₱1 (was ±₱5). Also commits Antigravity's `statement-match-guard.ts` + test. UI not clicked through (needs an owner login and a statement PDF).
- **2026-12-12** `#69D39DA` duplicate COD Payed cleanup & safeguards (Antigravity + Claude): rejected the Oct 17 duplicate `COD Payed` `₱1,774.75` (Complete COD Payment submitted twice), turned the Dec 11 `₱580` GCash from a Tip back into the 2nd installment payment, order now `₱2,934.75` paid / `₱575` due, and reversed `₱619.75` phantom store credit (`store_credit_entries` `payment_rejected`; fix script and backup local only). Complete COD Payment now: warns on an existing `COD Payed` / `₱0` balance (fresh balance, dates in PHT), re-checks right before saving (refuses if a payment was logged since the dialog opened), blocks double taps and `₱0` amounts. Payment Audit batch settle skips paid orders, `₱0` and the same COD amount logged in the last 10 min, and says which it skipped. Order Detail strikes out `Rejected` payments and leaves them out of the summary / receipt. Found, not fixed (owner to decide): `#E5DA673` (cancelled, 2 identical COD Payed 14 s apart on Jul 15; customer has `₱8,414.90` store credit), `#3270176` (Jun 17, before the testing cutoff), `#31FDD36` (two `₱0` COD Payed rows). Tests: `cod-complete-guard.test.ts` 12/12.
- **2026-12-11** Priority List order status & print status filter (Antigravity, f53bb9d): exposed `orders.is_printed` on `PriorityRow` (`priority-rules.ts`, `priority-list-service.ts`), added `Printed` / `Not printed` badges on `PriorityRowCard` and `PriorityPrintList`, upgraded the Order Status dropdown (`All order statuses`, `Processing` first with per-tab counts), and added the `All print status` (`Printed` / `Not printed`) filter on `src/app/dashboard/priority/page.tsx`. Verified `npm run typecheck`, `npm run check:lines`, and `order-priority-status.test.ts`.
- **2026-12-10** Allow RTS-reshipped orders to merge (Antigravity, uncommitted): added `prepareOrderForReship` in `src/lib/services/customer-returns/customer-return-rts.ts` and wired it into `outcome_done` in `src/lib/services/customer-returns/customer-return-actions.ts`. Whole-order RTS resends moving back to `For Shipping` now archive old failed tracking numbers (order + `boxes_config`) into `order_logs` and `customer_return_events` and clear them so `Merge Orders` can combine the RTS order with a new booking. Verified `npm run typecheck` (0 errors) and `npm run check:lines` (0 offenders).

- **2026-12-10** Split Items audit fixes, part 3 (Claude, 44d1487): `2026-12-10d_split_order_status_os.sql` (applied live): a Picked order with old packing data stays Picked; OS reports move in any status. Split lines on "Orders changed after printing" / the reprint say "Moved to #new: keep with that order" (not put back); the dialog ends on **Print both forms**; Payments Log compares OCR with the whole transfer for split / multi-order payments; split dialog lint fix. Rolled-back DB tests (#FA740D4, On-Hold #7BA499F), `scripts/tests/split-moved-pieces.test.ts`, typecheck, check:lines. Not clicked through in the app (live owner pop-ups covered the page).
- **2026-12-10** Split Items build audit follow-ups (Antigravity): `computeSplitPreview` (`order-split-rules.ts`) now refuses whole-order discounts upfront in the dialog (matching `split_order`) and prompts for an amount when the payment input is cleared instead of falling back to `suggestedMove`; committed the `split-order-dialog.tsx` `contextError` + Retry guard; added unit tests in `scripts/tests/order-split-rules.test.ts`. Verified `order-split-rules.test.ts`, `npm run typecheck` (0 errors), and `npm run check:lines` (0 offenders).
- **2026-12-10** Split Items audit fixes, part 2 (Claude): `2026-12-10c_split_order_bus_hold.sql` (applied live; new optional `p_copy_bus` / `p_copy_hold`), `GET /api/orders/split` (`order-split-context.ts`), dialog + `split-order-keep-options.tsx`. Paid share moves by default (+ lay-away under 90% warning), bus mark / hold kept when ticked (group "Ships with" rebuilt), installment monthly shared by total, whole-order discount refused, dialog caps by movable payments, quantity box keeps the line while retyping. Rolled-back DB tests (bus #ECB5662, group hold #A425951, installment #FB8F4A7, old call); dialog checked in the app on #467E0D8 (nothing submitted).
- **2026-12-10** Split Items audit fixes (Claude): `scripts/migrations/2026-12-10b_split_order_fixes.sql` (applied live). The item part of a payment that also paid SF/penalty now moves (it was stuck, so paid items went to store credit and the new order looked unpaid, e.g. #467E0D8); orders showing more paid than their payments are refused; the new order no longer inherits `free shipping` / `paid items, sf only`. Rolled-back tests on #467E0D8 and #1B9445E.
- **2026-12-10** Split Items to New Order (Antigravity built it; Claude reviewed and rebuilt it, commit below): the split is now one database transaction, `split_order` (`scripts/migrations/2026-12-10_split_order.sql`, applied live), so a failed step can't leave half a split. Fixed: discount is per unit, shipping fee and store credit used stay on the original, payment moves within min/max (the extra goes to store credit), sale type (COD/Lay-away/...) instead of GCash, address in the `shipping_address` shape, OS issues and picks move with the pieces, packed orders go back to Photo, "changed after printing" alert. Rolled-back tests on 5 live orders + one fake-customer test order (deleted); `scripts/tests/order-split-rules.test.ts`. Open: `#94A1CFC` has sale type `GCash` from the earlier manual split (asked owner).

- **2026-12-10** Chatbot Warm Suki Acknowledgement & Privacy-Safe Life Notes (Antigravity, `75e4157`): added `LifeClueKind` & metadata (`kind`, `source`, `notedAt`, `relevantUntil`) to [customer-profile.types.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/types/customer-profile.types.ts) and `lifeNotes` / `detectedLifeNotes` to [chatbot.types.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/types/chatbot.types.ts); created [chatbot-life-notes.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/lib/services/chatbot/chatbot-life-notes.ts) with `RAW_SENSITIVE_DETAIL_RE` privacy guard (RA 10173), default TTLs (`+21d` occasion, `+30d` gentle_care), deduplication, `mergeBuyerNeeds`, and `persistChatbotLifeNotes`; added Rule 16 (Meta-safe warm *suki* acknowledgement without forced upsell, keeping full Buying Assistant for product/buying questions) + `life_notes_detected` JSON output to [chatbot-persona-prompt.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/lib/services/chatbot/chatbot-persona-prompt.ts); wired [chatbot-customer-context.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/lib/services/chatbot/chatbot-customer-context.ts), [chatbot-reply-engine.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/lib/services/chatbot/chatbot-reply-engine.ts), [chatbot-burst-worker.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/lib/services/chatbot/chatbot-burst-worker.ts), [simulate/route.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/app/api/chatbot/simulate/route.ts), [customer-profile-ai.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/lib/services/customers/customer-profile-ai.ts), [customer-profile-service.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/lib/services/customers/customer-profile-service.ts), and [profile/route.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/app/api/customers/profile/route.ts) (`remove_life_clue`); updated [ChatbotBrainInspector.tsx](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/components/dashboard/chatbot/ChatbotBrainInspector.tsx), [ChatbotSimulatorPanel.tsx](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/components/dashboard/chatbot/ChatbotSimulatorPanel.tsx), [ChatbotDraftBanner.tsx](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/components/dashboard/chat/ChatbotDraftBanner.tsx), [ChatbotShadowQueuePanel.tsx](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/components/dashboard/chatbot/ChatbotShadowQueuePanel.tsx), [useCustomerPersona.ts](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/hooks/useCustomerPersona.ts), and [CustomerPersonaCard.tsx](file:///c:/Users/Keneth/Documents/NegoPinoy%20CRM%20POS/src/components/dashboard/customers/CustomerPersonaCard.tsx). Verified `chatbot-life-notes.test.ts` (all passed), `chatbot-photo-accuracy.test.ts`, `chatbot-copilot-handoff.test.ts`, `npm run check:lines` (0 offenders), `npm run typecheck` (0 errors), and `npm run build` (exit 0).

- **2026-12-10** COD-vs-GCash Safeguards & `#39D8400` Cleanup (Antigravity, `af4627b`): fixed `#39D8400` payment `0f827eb5...` (`COD Payed` → `GCash`, Nov 25, Ref `8047659821994`) + closed Copilot card `435bc485...`; updated stale `"Already handled"` wording in `payment-precheck-service.ts` to `"Done — AI is right"`; added `cod-complete-guard.ts` + `CompleteCodPaymentDialog` confirmation guard (pending GCash card, `Paid items, SF only`, or missing tracking # with link to Log Payment); added `findCodPayedConflictNote` in `card-guard-rules.ts` + `copilot-card-guard.ts` to flag `COD Payed` conflicts on pending GCash cards. Verified `cod-complete-guard.test.ts` (5/5), `copilot-card-guard.test.ts` (16/16), `check:lines` (0 offenders), `typecheck`, and `npm run build` (exit 0); pushed to `origin/main`.

- **2026-12-10** Real-Time Receipt Amount Detection, SF/Penalty Logging & 4-Payment Cleanup (Antigravity, `ce70637`): applied `scripts/migrations/2026-12-10_payment_fee_fields.sql` live (`payments.fee_type`, `payments.fee_amount`); added `src/types/payment-fee.types.ts` and `src/lib/payments/payment-fee-rules.ts` (`detectReceiptAmountMismatch`, `resolveEffectiveFee`, `formatFeeNoteTag`, `paymentRejectionOrderDelta`), extending `order-payment-rules.ts`, `payment-reject-money.ts`, `api/payments/manage/route.ts`, and `gcash-transfer-service.ts`; extracted `receipt-ocr-core.ts` and added `POST /api/payments/preview-ocr` (Tesseract → Vision fallback, 0 Gemini calls; `extract-ocr/route.ts` skips re-OCR when pre-scanned); wired `useReceiptPreviewOcr.ts`, `ReceiptMismatchNotice.tsx`, `PaymentExcessAndFeeSection.tsx`, `payment-basic-fields.tsx`, `useLogPaymentSubmission.ts`, and `log-payment-dialog.tsx`; added Taglish guide (`docs/staff-guides/2026-12-10_log-payment-rules.txt`) and `BUSINESS_WORKFLOW.md` rules; executed audited cleanup (`scripts/fixes/fix-2026-12-10-four-gcash-mismatches.mjs`) for `#5D8B565`, `#7FC22E1`, `#9CEC907`+`#7B90A43`, and `#1C5F7D6`. Verified `payment-fee-and-mismatch.test.ts` (10/10), `payment-reject-money.test.ts` (9/9), `tsc --noEmit` (0 errors in clean worktree), `check:lines` (0 offenders), and `npm run build` (exit 0).

- **2026-12-09** Atomic Merge Orders for Combined Shipping (Antigravity): applied `scripts/migrations/2026-12-09_merge_orders.sql`, `2026-12-09b_merge_orders_fixes.sql`, and `2026-12-09c_merge_orders_audit_fixes.sql` live (`merge_orders` RPC + `app.merging_orders` guard in `trg_shelf_sync_order`, packed `On-Hold` / `boxes_config` tracking guards, `order_issues` `MAX` per-order consolidation & `product_id IS NULL`/stale issue resolution, `paid_notice` & `procurement_request_sources` deduplication, `order_ship_holds` dissolving-group & `BUS SHIPPING:` preservation, `order_pick_skips` transfer, `free shipping` preservation, SQL installment-month bounds check); added `src/types/order-merge.types.ts`, `order-merge-rules.ts`, `order-merge-service.ts` (forced `recordOrderChange` notice without flipping unprinted `is_printed`), `POST /api/orders/merge`, `MergeOrdersDialog` (`merge-orders-result-view.tsx`, `merge-orders-warnings.tsx`, `useMergeCandidatesMeta.ts` with smart stage selection & Free Shipping/monthly estimate UI), `MergeOrderDetailButton` on `/dashboard/orders/[id]` (with customer-assignment gating & `boxes_config` tracking check), `OrderFormPrint` (`Collection (COD)` uses `balanceDue`, formatted currency, deduped change badges), `OrdersFilterBar.tsx` + `orders/page.tsx` (`useOrderStatusActions.ts`), and `customers/[id]/page.tsx` (`useCustomerDetail.ts` `payment_method` fix). Verified `npx tsx scripts/tests/order-merge-rules.test.ts` (21/21), live rolled-back DB test (`ALL_AUDIT_DB_CHECKS_PASSED`), `npm run check:lines` (0 offenders), and `npm run typecheck` (0 errors).

- **2026-12-09** Store Credit Integrity Fixes & Live Cleanup (Antigravity; reviewed by Claude, `83182e4`): applied `scripts/migrations/2026-12-09_store_credit_integrity_fixes.sql` live (`adjust_customer_store_credit` atomic 2-decimal RPC + `store_credit_entries` ledger insert; `process_order_transaction` & `settle_installment_order` now cap `effectivePaid = LEAST(old_paid, old_total)`, cap `orders.amount_paid` at `total_amount`, lock with `FOR UPDATE`, and stop inserting duplicate `Customer Store Credit Liability` expenses); extracted `computeEditOrderMoney` (`order-edit-money.ts`, `order-utils.ts`, `order-update.ts`); rounded `paymentEffect` (`order-payment-rules.ts`); wired `adjustCustomerStoreCredit` / `recordStoreCreditEntry` across all payment, GCash transfer, Copilot proof, reconcile, return, bus SF/tip, and payment-rejection writers; fixed invalid `order_logs.notes` insert in `store-credit-service.ts` / `store-credit-spx-service.ts`; added fresh DB read + error toast on New Order store-credit failure (`order-creation.ts`, `order-dialog-submit.ts`); handled `Store Credit` payment rejections/restorations (`payment-reject-money.ts`, `api/payments/manage/route.ts`); and added missing ledger labels (`StoreCreditLedgerTable.tsx`). Audited & executed owner-approved live cleanup via `scripts/fixes/fix-store-credit-edit-cleanup.mjs` (backup `scripts/reports/2026-12-09-store-credit-cleanup-backup.json`): clawed back `₱34,640.42` across 16 inflated accounts (16 `edit_overcredit_cleanup` ledger rows; the dry run's ₱35,225.04 headline had zeroed Elvis) (incl. Elvis A. Boniog `₱12,252.88 → ₱583.67`), rounded all remaining float-noise balances to 2 decimals, and cancelled Elvis's duplicate `#11960CA` & `#F0315A8` orders (with stock restored and put-back tasks closed). **Claude review follow-ups (`83182e4`):** applied `scripts/migrations/2026-12-09b_store_credit_followups.sql` live (role check via `jwt_staff_roles()` for Owner/Admin/Sales/Inventory only, `created_by_name` from login, and cancelled-order edit guard so editing a Cancelled order never re-credits or alters `amount_paid`), routed the 4 remaining direct writes (`order-cancel-service.ts`, `gcash-transfer-mutations.ts`, `supplier-flag-prompts.ts`, `bus-shipment-service.ts` rollback) through `adjustCustomerStoreCredit`, excluded legacy `Customer Store Credit Liability` rows from Cash Flow & P&L while reading `edit_refund` / `early_settlement` from `store_credit_entries` in `useOrderDetail.ts`, and verified `store-credit-integrity.test.ts` (9/9), `payment-reject-money.test.ts` (9/9), `npm run check:lines` (0 offenders), and `npm run typecheck` (0 errors) on the committed tree.

- **2026-12-09** Copilot sticker & receipt fix (Claude; with Antigravity's sticker checks): stickers (saved as photos) are no longer read as product photos or payment screenshots, and a sticker-only burst is skipped like a typed 👍 (`copilotMessageOf`); "magkano… pwede hulog?" with a photo keeps the photo search (`isPaymentReceiptCaption`). Code landed in `addb697` (swept into the irregular-counts commit); tests in `copilot-context-retrieval.test.ts`. Webhook now drops stickers too (`ae1ba70`).
- **2026-12-09** Products list review fixes (Claude, on top of the entry below): one batched unpicked-qty lookup per page (`getUnpickedQtyForProducts`, failure no longer blanks the list); group rows sum variants and warn "+N on main product" (42 main products hold 177 pcs); stock filter + status badge follow the shelf number ("On the shelf / Shelf empty / Free to sell below 0", a group is on the shelf when any variant is); "Available" → "Free to sell", wrong "Physical" line removed; Unallocated + Free to sell shown under the name on phones.
- **2026-12-09** Show unallocated stock on Products Inventory column (Antigravity; reviewed by Claude): added `unallocatedStock?: number | null` to `FormattedProduct` (`src/types/product.types.ts`), computed it via `shelfNumberOf()` (and `getUnpickedQtyForProduct()` fallback only when `shelf_stock` is `null` on non-bundle/non-group-parent rows; `null` for bundles) in `src/hooks/useProducts.ts`, displayed `Unallocated: <n>` at the top of `StockCell` and `GroupStockCell` in `src/components/dashboard/products/ProductsTable.tsx` (clickable to adjust for staff/owners with product management access, or to view allocations), and added `product.unallocatedStock` as an immediate fallback in `src/components/dashboard/view-product-details-dialog.tsx`. Verified `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build` (exit 0).
- **2026-12-09** Sales Chatbot photo checks (Antigravity; reviewed by Claude, `a474f72`): a customer photo sent up to 15 min before the question is carried over; product-search fallback capped at 14 days; matched catalog photos go to Gemini next to the customer's photo (Rule 15, `photo_match_verified`); `chatbot-photo-guard.ts` hands vague questions on an unverified photo to sales instead of guessing a price. Review fixes: stickers (a third of customer "photos") skipped, "magkano… pwede hulog?" no longer counts as a receipt caption, "verified" only counts when a catalog photo was sent. Test: `scripts/tests/chatbot-photo-accuracy.test.ts`.
- **2026-12-09** Clickable product photos on Picker & Ready to Pick (Antigravity; reviewed by Claude, `d632af0`): tap a product name (plain items, set headers, set parts, Ready to Pick items and still-missing items) to open its photo; variants/parts without a photo show the main product's photo (`src/lib/product-images.ts`); photo viewer has arrows, counter and thumbnails. Ready to Pick API adds photo links only.
- **2026-12-09** Owner Irregular Count Monitor (Antigravity; reviewed by Claude): added pure detection rules in `src/lib/services/inventory/irregular-count-rules.ts` (`detectRapidFireSessions` for <=10s/item Guardian batches, `detectCountConflicts` for <=48h contradictions with no `RESTOCK` and excluding normal sell-through, `detectSuspiciousSingleCounts` for zeroed positive shelf stock >=2 pcs or >=100-pc spikes, plus `analyzeIrregularCounts` per-staff reliability summaries), DB service `irregular-count-monitor-service.ts`, Owner/Admin-only `GET /api/inventory/irregular-counts`, `useIrregularCountMonitor.ts` with 1-tap Pabilang **Recount** (`POST /api/inventory/recount-requests`), `irregular-counts-todo.ts` wired into `owner-todo-service.ts`, and `IrregularCountsPanel.tsx` mounted on `/dashboard/inventory/recount?tab=irregular`. Verified `npx tsx scripts/tests/irregular-count-monitor.test.ts`, `npx tsx scripts/tests/inventory-guardian-daily-counts.test.ts`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build` (exit 0). Claude review fixes (2026-12-09): fast sessions flag only with 2+ zeroed stocked items; conflicts use the shelf ledger (`shelf_stock_movements`) instead of order-edit "sale" movements; Reviewed / Recount per flag (`irregular_count_reviews`, live) so the To-Do line clears; recount message to Jas no longer shows counts or names (blind count); report builder split into `irregular-count-report.ts`. Tested live 2026-12-09 (owner's Chrome): tab, tiles, Show reviewed and Reviewed work, To-Do went 75 → 74 on one review (test row deleted); Recount not clicked (real pop-up to Jas); the tab now opens on 7 days like the To-Do, and the shelf-log queries run in parallel (warm load 4-6 s, 21 s cold).

- **2026-12-09** Inventory Guardian daily stock count fixes (Antigravity; reviewed by Claude): fixed `computeGuardianDailyTarget` (`inventory-guardian-carryover-service.ts`) to paginate past Supabase's 1,000-row limit with `fetchAllPages`, use word-boundary `/\bal\b/i` matching, and skip warehouse closed/holiday days (`computeCarryOverFromAuditDates`) so staff quotas return to 5/day instead of being stuck at 20/day; fixed `getRecentMemoriesForProducts` (`inventory-guardian-memory-service.ts`) to chunk (100) and paginate (90-day lookback); added `guardian-queue-partition.ts` with a 7-day `0`-count cooldown (`shouldSkipAuditedNegativeStock`, `shouldSkipAuditedPickerIssue`), priority sorting (`sortGuardianAnomalies`), and per-staff disjoint daily queue partitioning (`partitionQueueForStaff` in `/api/inventory/guardian/anomalies/route.ts`, plus `POST` session role checks); and updated `useInventoryGuardian.tsx` + `InventoryGuardianAlertModal.tsx` to update `dailyProgress` live, confirm blind `0` entries when shelf stock is expected, lower typo confirmation to `>= 50`, and hide `Backfill Purchase` from non-owners. Verified `npx tsx scripts/tests/inventory-guardian-daily-counts.test.ts`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build` (exit 0). Claude review fixes (2026-12-09): count saves are credited to the logged-in account (not the name the browser sends), and a short per-staff slice tops up from items the other two aren't shown before sharing (`guardianSlotOf`, test 6b).

- **2026-12-08** Courier-return pop-up label (Claude): says "Case opened … · parcel not logged as arrived yet" instead of "Back since" when no parcel was logged (#52 / #B3B3663 looked like it had come back; it was a remittance-audit case on a rebooked, delivered order).

- **2026-12-07** Shelf stock handover, stock-edit route & ProductDialog fixes (Antigravity; reviewed and committed by Claude 2026-12-08): `moveProductHistory` (`product-handover-service.ts`) now reads the main product's `shelf_stock` (or `shelfNumberOf` fallback) before moving orders and transfers it to the chosen variation as logged `correction` movements (even when `stock_level` is `0`, compensating for DB trigger put-backs); `/api/inventory/procurement/edit-unallocated-stock` now enforces Owner/Admin/Inventory session auth and saves `setShelfStock` first before updating `stock_level`; `ProductDialog` / `useProductDialog.ts` disables `"Yes, save anyway"` while a duplicate name blocks Save, clears the warning box when the name changes, and loads `/api/inventory/unallocated-stock?productId=` when `shelf_stock` is `null` instead of showing free-to-sell; and `useProductSubmit.ts` saves new products/variations without `shelf_stock` and calls `POST /api/products/start-shelf-stock` (`startShelfStockForNewProducts` in `shelf-stock-ledger.ts`, logged `'start'` movement only when `shelf_stock IS NULL`) before handover. Verified `npx tsx scripts/tests/product-stock-guard.test.ts`, `npx tsx scripts/tests/shelf-stock-handover-and-start.test.ts`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build` (exit 0).

- **2026-12-07** RTS safeguard review (Claude): committed Antigravity's safeguard (its code had stayed uncommitted) plus `courier-sync-guards.ts`: courier sync never moves a delivered order back, and an old waybill's "Returned" row is skipped when the order was rebooked or delivered in the same file. DB check: no other stale whole-order RTS cases (#53, #59 are one-box cases still in progress). #52 came from the Dec 2 "System fix (Antigravity)" remittance audit, not courier sync.

- **2026-12-07** Zeroed 5 historical ghost-stock products & fixed Product Add/Edit `shelf_stock` sync + stock-typo guard (Antigravity; reviewed and committed by Claude 2026-12-08): zeroed `PRD-773768-0-129` (4199→0), `PRD-515206-2-565` (1250→0; owner-confirmed `selling_price` ₱0→₱1,250), `PRD-305526-6-436` (457→0), `PRD-491095-480` (221→0), `PRD-094234-1-946` (80→0 shelf, `-8` free-to-sell for 8 unpicked bundle orders), and owner-confirmed twin `PRD-094008-0-320` (`CYX20-11 (HABA) SYANSE ONLY`, 36→0 shelf, `-8` free-to-sell) in Supabase with `set_shelf_stock`, `inventory_movements`, `inventory_guardian_memory`, and `audit_logs` entries; applied `scripts/migrations/2026-12-07_products_stock_default_zero.sql` (`products.stock_level` default `999` → `0`); added `src/lib/product-stock-guard.ts` + confirmation banner in `ProductDialog` (`useProductDialog.ts`, `useProductSubmit.ts`, `product-dialog.tsx`) for price-in-stock typos and `>= 50` stock entries; routed Product Edit stock updates through `/api/inventory/procurement/edit-unallocated-stock` and initialized `shelf_stock` on new products/variations. Verified `npx tsx scripts/tests/product-stock-guard.test.ts`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build` (exit 0).

- **2026-12-07** Close Return #52 (`#B3B3663`) & Delivered/Rebooked RTS Safeguard (Antigravity): closed Return #52 (`7116fbb4-b3a3-44c8-bf6c-11435ed7b7d2`) in Supabase with a `cancelled` audit event while keeping Myla Quinay's order `#B3B3663` `Completed` and stock untouched; added `isSupersededWholeOrderRts` + `closeDeliveredCourierRtsCases` (`customer-return-rts.ts`), filtered superseded cases out of `listRtsPrompts`, added `POST /api/inventory/customer-returns` `action: 'courier_delivered'` and `closeRtsCasesForDeliveredOrders` (`useCustomerReturns.ts`), and wired auto-close into `useCourierSync.ts` and `useSPXRemittance.ts` (never touching partial multi-box RTS, arrived parcels, or decided cases). Verified `npx tsx scripts/tests/rts-delivered-safeguard.test.ts`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build` (exit 0).

- **2026-12-07** Messenger AI Copilot: keep future payment promises out of Payments (Antigravity): separated `payment_promise` into its own `Promises` queue filter chip (`queueFilterKeyOf` in `src/lib/messenger-ai/urgency.ts`, `messenger-ai-queue-panel.tsx`) so `Payments` only counts `payment_proof`; hardened `messenger-ai-analyzer.ts` Rule 3 + `isFuturePaymentPromiseText` (`card-guard-rules.ts`) post-parse guard so text-only future payment mentions without a receipt photo or reference number are never staged as `payment_proof` (`futurePromiseAsProof` checks `!ctx.burst.attachmentUrl` instead of `!inlineImg` so receipts whose photo failed to download are never dropped, and `COMPLETED_PAYMENT_RE` recognizes `na-?send`, `nai-?send`, `naipadala`, `nag[\s-]?transfer`, `na-?gcash`, and `nag[\s-]?g?cash` while keeping `"na send"` with a space like `"Bukas na send ko po"` as future intent). Verified `scripts/tests/copilot-card-guard.test.ts`, `npm run check:lines`, `npm run typecheck`, and `npm run build`.

- **2026-12-07** PDD Split-Box Prefix Matching & Consolidated Bag Sync (Antigravity; committed with review fixes by Claude): applied `scripts/migrations/2026-12-07_pdd_split_box_bind.sql` live so `bind_parcel_to_package` inserts a split `inbound_parcels` row instead of overwriting box #1; added `sharedBatchPrefix` + `listLikelyOrdersForBox` (`pdd-missing-box-service.ts`) ranking **Batch prefix** matches, **Split waiting** POs, and **No box # yet** POs in `PddLikelyOrdersList.tsx` / `PddBindParcelDialog.tsx`; and upgraded `extensions/pdd-sync/` to `v2.2.0` (`pdd-page-hook.js` `extractConsolidatedBags`, `orderFingerprint` now includes `traceEvents`, `popup.html`/`popup.js` Bags counter) + `syncCapturedConsolidatedBags` (`pdd-bag-sync-service.ts`) to fan out bag-level customs/sea/PH/J&T stages and inner boxes across all matched open POs. Verified live DB rollback test, `node --check`, unit tests (`BAG_HOOK_TESTS_PASSED`, `PREFIX_TESTS_PASSED`), `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build` (exit 0). **Review fixes (Claude):** the v2.2.0 bag finder made one "bag" from a whole order page (merged J&T bags 910664264646 + 910666005222) and from a shared consolidator number (Nov 5/14/23 orders), then copied both J&T #s onto each order. Now a bag needs exactly one PH number (no 12-digit 98…), a list around a bag isn't a bag, and an order already showing another bag # keeps it (`pdd-bag-extract.js`, ext v2.2.1); the server skips bags without exactly one PH #, adds no split boxes from a bag list and writes only the J&T # onto an order; the regular sync never moves a box out of an opened bag. Bag code split out to `pdd-bag-extract.js` / `bag-store.js` (hook 317, background 398 code lines); saved v2.2.0 bags with 2+ PH #s are dropped.

- **2026-12-07** Data fixes (Claude, owner approved): #E74F4FB amount paid ₱500 → ₱2,170 (balance ₱21.70, Activity "Payment Corrected"); Copilot card for Ma Cristina Rambuyon (#C8ECF5E, old order summary taken as a payment) re-graded wrong + mistake lesson saved.
- **2026-12-07** Edit Order no longer wipes a payment logged while it was open (Claude, `31a1cc2`): `editOrder` reads `amount_paid` at save time (#E74F4FB lost a ₱1,670 Copilot payment to an edit saved 24 s later; the only order hit since Jul).
- **2026-12-07** Clickable Per-Sales Agent Summary & Card Age Badges on `/dashboard/approval-queue` (Antigravity, `e6517c2`): made each agent card's name, **Pending now**, **Urgent now**, and **Checked (7d)** clickable to filter Pending Checks (All/Urgent) or Checked (`agentCheckedLast7d` full 7-day self-checked coverage past the 100-row cap) with active highlights and removable filter pills; added Manila date + sitting-age pills (`card-age.ts`, amber 1–2d, rose 3d+) on pending cards, created date on checked cards, and `Oldest: Xd ago` on agent summary cards (`messenger-ai-agent-stats-strip.tsx`, `messenger-ai-action-card.tsx`, `messenger-ai-queue-panel.tsx`, `messenger-ai-checked-panel.tsx`, `approval-queue/page.tsx`, `messenger-copilot-queries.ts`, `messenger-ai.types.ts`). Verified `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build` (exit 0).
- **2026-12-07** Consolidator 98 numbers never make a bag (Claude, 74b5371): since 89622c8 the PDD sync would have made a "bag" from a 12-digit 98 number and moved boxes from different J&T bags into it (980332297729 is on Nov 5/14/23 orders); the sync and the paste parser now skip them. No such bag had been made yet.
- **2026-12-07** Faster box scan feedback (Claude): "checking box…" banner with spinner right after the camera reads, result before the bag reload, no bag-list reload on scans (~0.4 s and one call saved), scan button blocked while busy; camera: native BarcodeDetector when supported, wider scan box, vibrate on read. DB lookup measured ~40 ms.
- **2026-12-07** Bag "autofill" (Claude): the outer scan only fills a bag whose J&T 91… number is on the POs; none of the 7 bags opened today had it. PDD bags now have one **Snap Outer Sticker (Load Boxes)** button (the plain outer photo button only saved the picture, so the sticker read was never run); empty-bag text explains why; Link saves box #s upper-case; misread Yt724522126169 corrected to YT0724522126169.
- **2026-12-07** 12-digit 98… = consolidator number (Claude, 89622c8): owner confirmed; `pdd-tracking-classifier.ts` + extension hook (v2.1.2) treat 12-digit 98… as a bag-type number, 13-14 digit 98… stay China boxes. Repaired 9 parcels saved with a consolidator number as box # (`scripts/migrations/2026-12-07_consolidator_98_numbers.sql`, applied live).
- **2026-12-07** Scan-to-Unbox: bag contents + inner box linking (Claude, 3c021ab): camera misreads match a known box when only one fits ("Read as X → matched box Y"), every box scan/sticker read saved in `pdd_box_scan_log`; sticker OCR finds known box #s inside glued text and lists unknown printed #s with Link; unknown box shows Likely orders (open PDD orders with no box #); PDD Aging → Box # Missing tab (Copy order # / Open in PDD); 3 duplicate China boxes merged + unique index (`scripts/migrations/2026-12-07_pdd_box_scan_log_and_parcel_dedupe.sql`, applied live). Rolled-back scan test on bag 910664264646 → auto_bound with lines; typecheck, check:lines, build pass. Phone retest by owner pending.
- **2026-12-07** Multi-PO Inner Box Scan & Already-Received Box Card (Antigravity): updated `scan_inner_parcel_in_package` (`scripts/migrations/2026-12-07_pdd_scan_multi_po_inner_box.sql`, applied live) to bind & hydrate all matching open POs/parcels sharing a China tracking # instead of stopping at `LIMIT 1` on an already-received parcel, and updated `PddBagManifestView.tsx` to display a clear "All items on this PO were already received earlier" card with `Receive Product in This Box` when `parcel.items.length === 0`. Verified live DB rollback test (`MULTI_PO_SCAN_ROLLBACK_PASSED`), `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-07** Outer Bag Sticker OCR Auto-Link & `98...` China Post Fix (Antigravity): fixed `98\d{10,12}` misclassification as PH waybill in `src/lib/pdd-tracking-classifier.ts` and `extensions/pdd-sync/pdd-page-hook.js` (`v2.1.1`), cleaned up 31 mistaken `in_transit` `98...` rows in Supabase, and added `pdd-bag-sticker-ocr-service.ts` (`scanOuterBagStickerAndLink` via Google Vision OCR + Tesseract fallback + unique partial-prefix/suffix matching), `POST /api/inventory/pdd/unbox` `scan_outer_sticker`, `PddStickerScanButton.tsx`, and `Read Sticker (Load Boxes)` / `Snap Outer Sticker & Load Contents` in `PddBagManifestView.tsx`. Verified on both live bag photos, `node --check`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-07** PDD/Shopee sync speed-up review fixes (Claude, `e3ff3b0`): extension v2.1.1 keeps every row of a Shopee cart in one chunk (split carts were linked to the PO's product again); bags turning Delivered get `delivered_at` (Refund Guard clock); bags only for orders with a PO (one empty bag, `9841613225764`, was made at 9:07 AM and left as is). Reload the extension to get it.
- **2026-12-07** PDD/Shopee Extension Sync Speed, Host Permission & `order_goods[0]` Fix (Antigravity): fixed `extensions/pdd-sync/manifest.json` (`v2.1.0`, explicit Vercel host permission), `background.js` (in-flight lock, 25-order chunking, dirty-order fingerprinting on auto-sync, no retry on `504` timeouts), `pdd-page-hook.js` (extract `goods_id`, `sku_id`, `goods_name`, `spec`, `goods_number`, `goods_price` from nested `order_goods[0]`), `pdd-price-match-service.ts` (`expected_qty` fallback), `platform-sync-helpers.ts` + `pdd-extension-sync-service.ts` + `shopee-extension-sync-service.ts` (bulk PO/package prefetch, 8-worker concurrency, `addPoEventOnce` dedup, `maxDuration = 60`), and cleaned up 116 bogus `goods_id = null` price diffs + 187 duplicate tracking events. Verified `node --check`, `npx tsx` unit tests, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-05** Copilot Card Guard (Claude, `58a7872`): rule checks close duplicate, already-done and too-late Copilot cards (new order under another record, item on another order, payment without the ref...); a Gemini checker labels doubtful cards "Checker: please verify" (shadow; per-type auto-close switch). Migration `2026-12-06_copilot_card_guard.sql` applied. Queue cleared 83 cards the same day.
- **2026-12-05** Shopee Sync review fixes (Claude, `ba1c0bb`): multi-item Shopee orders no longer link every item to the PO's one product or use the whole order total as an item's cost; "being delivered to you" isn't Delivered; no blank missed orders from tracking-only pages; extension v2.0.1 sends the 200 newest captures. Not yet tested on a real Shopee page.
- **2026-12-05** Shopee Sync & Direct-to-3C Unbox (Antigravity): added `platform` (`Pinduoduo` | `Shopee`) + `order_placed_at` across sync/unbox/dispute tables & updated Unbox RPCs (`scripts/migrations/2026-12-05_shopee_sync_and_3c_unbox.sql`, applied live) so Shopee packages default to `UNIT1` (3C) with `handoff_status = 'none'`; added `src/lib/shopee-status-mapper.ts`, `platform-sync-helpers.ts`, `shopee-extension-sync-service.ts`, `shopee-price-match-service.ts`, and `pdd-package-completion-service.ts`; upgraded `extensions/pdd-sync/` to **"NegoPinoy PDD & Shopee Sync" v2.0.0** (`shopee-page-hook.js` passive `fetch`/`XHR` listener on `shopee.ph`); and added `All / PDD / Shopee` filter pills (`PlatformFilterPills.tsx`) + English Shopee dispute packets across `/dashboard/inventory/pdd-{unbox,prices,disputes,aging}`. Verified `node --check`, `npx tsx` unit tests, live DB rollback test, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-05** One GCash statement line verifies one payment (Claude, ba2708f): payment scan found 44 statement lines credited to 2-4 customers; Pass 2 now skips lines another payment already holds (`statement-line-claims.ts`), Verify Selected refuses them server-side, and the review screen picks one payment per line. Past wrong verifications not changed yet (owner to decide; list in scripts/reports/2026-12-05-payment-scan.md, local).
- **2026-12-05** Missed PDD order alerts, review fixes (Claude, review of d5f3a66): **Link to this PO** on the missed-order card (`linkMissingPddOrderToPo`, shared `attachPddOrderNoToPo`) so an order already encoded without its PDD order # isn't encoded twice; suggestions only show POs with no order # and also for memorized products. New alerts only for orders placed in the last 30 days (`isTooOldForMissingAlert`, date from the order #; the extension sends no dates). Cancelled orders close their alert, refunded ones alert. Encoding a 2nd item of an order adds it to that order's PO; a matched PO closes only the alert it covers (`pdd-missing-order-queue.ts`). Typecheck + check:lines pass; not run against a real sync (none has run yet).

- **2026-12-05** PDD Sync v2 review fixes (Claude, 7343116): PH waybill = "Dispatched from warehouse" (not J&T), China-side 签收/派送 no longer mark Delivered, refunds keep tracking, warning notes once per PO, extension can't undo the CRM exchange rate (reload the extension), dismissed/applied price reviews stay closed, suggested PO gets the PDD order #. Rules in BUSINESS_WORKFLOW.md (PDD Sync v2).

- **2026-12-05** PDD Missed / Unencoded Order Alerts & 1-Click PO Encoding (Antigravity): applied `scripts/migrations/2026-12-05_pdd_missing_order_alerts.sql` (adding `china_tracking_nos`, `ph_tracking_nos`, `status_text`, and `kind = 'missing_order'`); added `pdd-missing-order-service.ts` (`notifyOwnersOfMissingPddOrders`, `pddMissingOrdersTodoRow`, `encodeMissingPddOrder`), wired into `owner-todo-service.ts` (`pdd_missing_orders`), `pdd-extension-sync-service.ts`, `/api/inventory/pdd/prices`, `PddMissingOrderCard.tsx`, `/dashboard/inventory/pdd-prices?tab=missing`, and the Chrome extension popup alert banner. Verified `node --check`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-05** Shelf counts no longer fill waiting orders' cost (Claude, review of 0e39947): removed the `backfillOrderItemCosts` call from `applyPhysicalShelfCount`. Extra pieces on a count usually belong to a purchase not recorded yet, and the backfill only fills lines at 0, so the guessed last-purchase cost blocked the real purchase / Encode Costs cost from reaching those orders (and a typo count could fill every waiting line). Still kept: the product's missing `initial_unit_cost` autofill and the cost on the count's movement row.

- **2026-12-05** Autofill cost on physical shelf counts (Antigravity, 0e39947): updated `applyPhysicalShelfCount` in `src/lib/services/inventory/inventory-guardian-action-service.ts` to resolve missing `initial_unit_cost` via `suggestSupplierAndCost` + `applyProductCost`, stamp the resolved `unit_cost` on the `inventory_movements` adjustment row, and backfill waiting `order_items.cost_price_at_sale` via `backfillOrderItemCosts` when `discrepancy > 0` (without exposing supplier/cost to staff). Verified `npm run typecheck` and `npm run check:lines` (0 offenders).

- **2026-12-05** PDD Sync v2 — 24-Stage Status Sync, Permanent Product Link Learning & RMB→PHP Price Review (Antigravity): applied `scripts/migrations/2026-12-05_pdd_product_links_and_price_review.sql` (`pdd_sync_settings`, `pdd_product_links`, `pdd_sync_price_reviews` with owner-only RLS); added `src/lib/pdd-status-mapper.ts` (forward-only 24-stage `china_import` detection + cancelled/refunded flagging), `pdd-price-match-service.ts`, `pdd-price-review-service.ts`, `/api/inventory/pdd/prices`, `usePddPriceReviews.ts`, `PddUnmatchedProductCard.tsx`, `/dashboard/inventory/pdd-prices` (`PDD Prices & Match` nav link), and upgraded `extensions/pdd-sync/` (`pdd-page-hook.js`, `background.js`, `popup.html`, `popup.js`) with `goodsId`/`skuId`/RMB price/trace capture and `¥1 = ₱` FX rate editor. Verified `node --check`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-05** Portfolio Demo Mode & Interactive Spotlight Tour (Antigravity, uncommitted): added `NEXT_PUBLIC_DEMO_MODE=true`-gated 1-click role login (`POST /api/demo/login`, `DemoLoginSection` + `?demo=1|owner|sales|inventory` on `/`), slim `DemoBanner` with in-app Role Switcher (`Owner` / `Sales` / `Inventory`), simulated email-send guard in `/api/crm/send-email`, interactive SVG-cutout `SpotlightTour` (`TourProvider`, `OVERVIEW_TOUR_STEPS`, `PAGE_MINI_TOURS` with **"Take Tour"** and **"Explain this page"**), and `scripts/seed-demo-data.ts` (`--confirm-demo` guarded). Verified `npm run typecheck`, `npm run check:lines` (0 offenders), and `npm run build` (exit 0).

- **2026-12-04** Messenger AI checks: **"Is this your customer?"** (Claude, `c1e4597`): Sales Team cards ask Yes, my customer (link chat → profile, assign if unowned, else card moves to the owner) / No, not mine (hidden for that agent, `not_mine_ids`); team cards follow the customer's agent automatically. `copilot-claim-service.ts`, `/api/messenger-ai/claim`.

- **2026-12-05** Product Specs review fixes (Claude, `ec81313`, committed together with the Antigravity entry below): shared fields (material, stove, includes...) can be changed after the first save (saved variants no longer keep the old values; blank variant fields clear); Edit Product on a product with variants hides Size/Capacity and passes spec changes on to the variants (the chatbot reads variants); `get_product_family_sales_90d()` counts archived variants under their main product and orphans under their own id (re-applied live), paged past 1,000 rows; chatbot gets specs then description; stove "Gas"/"N/A" sets induction-ready false. typecheck (also on the commit alone) + check:lines pass; not tested in the browser.
- **2026-12-04** Product Specifications Staff Fill-In Page & Add/Edit Product Integration (Antigravity, committed in `ec81313`): added `products.specs` (`jsonb`), `specs_updated_at`, `specs_updated_by`, and `get_product_family_sales_90d()` RPC (`scripts/migrations/2026-12-04_product_specs.sql`, applied live); added `ProductSpecs` types (`product.types.ts`), helpers (`src/lib/product-specs.ts`), confidential-safe `product-specs-service.ts` & `/api/products/specs` (Owner/Admin/Inventory only), `/dashboard/products/specs` (`useProductSpecsQueue`, `ProductSpecsFields`, `ProductSpecsFamilyCard`) prioritizing Top 50 90-day sellers with shared family + per-variant inputs and `Save & Next`, optional **Product Specifications** section inside `ProductDialog` / `ProductVariationsSection` (`useProductForm`, `useProductDialog`, `useProductSubmit`), read-only specs display in `ViewProductDetailsDialog`, sidebar & `/dashboard/products` links, and live `formatProductSpecsLine` injection in `chatbot-retrieval-service.ts`. Verified live DB rollback round-trip, zero-confidential-field audit, zero-API chatbot retrieval, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-04** Messenger AI Copilot: **Sales check-first mode + Urgent Pop-up** (Claude, `b68cc2b`): Sales cards are check-only (Done — AI is right / wrong) except payment proofs (Apply Payment / Edit); Draft Reply hidden for Sales except the save-the-sale reply on cancels; per rule **Show to Sales** + **Urgent Pop-up** (+ "Start fresh"); urgency rules in `src/lib/messenger-ai/urgency.ts`; Messenger Checks on Tasks; Per-Sales Agent Summary for owners. Migration applied live (only Payment Proof shown to Sales).

- **2026-12-04** OS items back on the shelf → **re-pick** (Claude, `e5008dd`): each OS item of a Picked (with issue) order is shared out on its own (paid first, then oldest); covered ones are "Back on shelf — re-pick" (warehouse) on the Priority List and Order Detail (93 items on 47 orders at release); Ready to Pick lists partly covered orders. Need to Buy unchanged.

- **2026-12-04** Bell pop-up: **Open linked page** works (Claude, `706addb`): it now closes the pop-up and goes to the page (it used to navigate behind it). Bells saying "#922819F" / "#9DB6F98F" (no "Order") now show the related order card.
- **2026-12-04** Payments Log: proofs that hide our number (Claude, `e3399d9`): receipts naming Keneth/Danna Ornos (full or GCash-masked) count as ours, `0917*****54` with the 0 now matches, and owners can tap **✓ Sent to us** (Keep Pending / Verify now) on No Receiver / Wrong Account rows. 2 flagged Pending at the time (one RIA PIN slip, ₱5,003.39) left for the owners.
- **2026-12-04** Order Detail priority status review (Claude, `a50176f`): tested `98c79af` on 60 live Picked (with issue) orders (matches the Priority List, 0 differences); now reuses the Priority List step tables, counts payments for the recheck due date, fixed the hook lint error.
- **2026-12-04** Rejecting a payment lowers the order's amount paid (Claude, `76d0ab7`): `payment-reject-money.ts` via
  Payments Log `bulk_status`; un-reject restores; overpayment credit taken back / given back (`store_credit_entries`);
  cancelled orders skipped; agent bell + order Activity. Test: `scripts/tests/payment-reject-money.test.ts` (6).

- **2026-12-04** Payments Log fixes (Claude, `c04e0f3`): Cash / COD filter had 10 GCash/InstaPay/remittance screenshots
  logged as Cash or COD Payed; they are Flagged now (+ ⋯ Change method, statement Pass 2 includes them,
  Log Payment hint) and the 11 live rows were marked `cash_mismatch` (backup local). Owner To-Do "Check flagged
  payments" had been failing (400: comma in the `.or()` filter) since `9083eb8`. COD Payed chat screenshots no
  longer flagged "no receiver"; `917*****54` matches. Search takes `#ORDER`. Test: `payment-receiver-check.test.ts` (20).

- **2026-12-04** Order Detail `Picked (with issue)` Priority Status, Shelf Stock & Comments (Antigravity, `98c79af`): added `src/lib/services/order-priority-status-service.ts`, `GET /api/priority/order-status`, `src/types/order-priority-status.types.ts`, `src/lib/priority/priority-item-display.ts`, `src/hooks/useOrderPriorityStatus.ts`, `OrderItemPriorityBadges` (`order-item-priority-badges.tsx`), and `OrderItemIssueDialog` (`order-item-issue-dialog.tsx`), and updated `OrderItemsCard`, `OsDecisionDialog`, and `src/app/dashboard/orders/[id]/page.tsx` so `Picked (with issue)` orders show Priority List item statuses (`To buy`, `Bought`/ETA/stage, `Bought — late`, `Arrived`, `OS — waiting for sales to decide`, `Remove it from the order`, `Supplier owes a replacement`), live `shelf_stock` availability via `shelfNumberOf()`, borrowed notices, Sales OS decision comments, latest issue discussion previews, and inline `Decide` / `Change` / `Edit order` actions (zero supplier/cost exposure). Verified `npx tsx scripts/tests/order-priority-status.test.ts`, `npm run typecheck`, `npm run check:lines` (0 offenders), and `npm run build`.

- **2026-12-04** Part-only returns (Claude, `cfa3e88`): customer returns can split a bundle into parts when checking (good parts back on the shelf), say which part of a single product is damaged, and pick parts when opening a case / logging a parcel; RTS re-ship can swap a fresh part from the shelf into the parcel (`swap_from_shelf`, off shelf stock) so the order goes back to For Shipping; replacement orders send the whole item, a loose catalog part, or a `[PART ONLY]` note line with no product. Supplier returns: bundles pick the part, single products can go part only with "Take unit off shelf stock" (off = stock unchanged, not counted as owed). `process_order_transaction` and order edits skip product-less lines. `2026-12-04_part_only_returns.sql` (applied). Not tested by hand in the app yet.

- **2026-12-04** Snap Receipt / Delivery Slip review fixes (Claude, `c3d7eac`): line claimed before its purchase is recorded (no double purchase from two taps); stable per-day slip numbers (Staff Slip = Receiving); old unmatched lines shown on Receiving; plain text no longer remembered/trusted onto one of several variants (`receipt-alias-rules.ts`; 3 wrong aliases deleted); owner Edit on variant-split lines changes only the remainder; print escapes receipt text; suggestion shorthand drops g/r/kit; receipt-lines API owner/admin/inventory only.
- **2026-12-04** PDD unbox fixes (Claude, `f4b0e8f`): split boxes of one order no longer get a copy of its lines on bag open/scan/link; uncounted bag lines follow the PO line (received elsewhere = not expected; 15 stale lines cleaned); counts use the bag's warehouse; 4A → 3C capped at 4A stock; Complete Bag idempotent, uncounted lines in opened boxes = short; boxes in another opened bag refused; staff Receive Product → "Go to that line" for uncounted list items. `2026-12-04_pdd_unbox_fixes.sql`.
- **2026-12-04** Delivery slip unmatch fixes (Claude, `3c0a30f`): Change/Re-match no longer deletes the staff request a receipt purchase took over (it and its order links go back on the shopping list; 181 of 381 receipt purchase lines had one), removes the wrong supplier code (code matches are trusted, so it repeated), blocks staff Re-match on Removed lines already received on another delivery (owners still can from Counter-Check), and handles variant-split remainders. `receipt-line-reopen-helpers.ts`.

- **2026-12-04** Multi-account payment receiver auto-flagging & Czary/Jas Office Cash Box (Antigravity, `9083eb8`): added `src/lib/services/payments/official-accounts.ts` (`inspectPaymentReceiver`) checking all uploaded proofs against GCash (`0917 186 9554`, `0923 290 2128`), Maya (`0923 290 2128` only), BPI (`3905842246`), and BDO (`012900000463`) with Google Vision fallback, cross-channel transfer support, `cash_mismatch` flagging, split-transfer propagation, and `payment-ref-utils.ts` bank-acct exclusion; fixed `LogPaymentDialog` default (`GCash`), made `Cash` proof optional, added `Maya`, and updated Payments Log + `owner-todo-service.ts` (`cash-box-todo.ts`). Added `Cashier` role (`app_metadata`) + `/dashboard/cash-box` (`office_cash_turnovers`, `office_cash_ledger`, `office_cash_counts`, `/api/cash-box`, `cash-box-service.ts`, `cash-box-mutations.ts`) for walk-in cash confirmation, cash-outs (1-tap Owner post to `expenses`), turnovers (Owner confirm auto-verifies covered Cash payments), and drawer counts. Applied `scripts/migrations/2026-12-04_payment_receiver_and_cash_box.sql` live and assigned `Cashier` role in `app_metadata` to Czary (`['Sales','Cashier']`) and Jas's 3 accounts (`['Inventory','Cashier']`). Verified `scripts/tests/payment-receiver-check.test.ts` (13/13 passed), `npm run check:lines` (0 offenders), `npm run typecheck` (0 errors in touched/new files; 1 pre-existing error in Claude's `customer-return-service.ts`), and `npm run build` (exit 0).

- **2026-12-04** Staff-safe Delivery Slip & Counter-Check line unmatch/re-match (Antigravity, `ac120a2`): added `unmatchReceiptLine` (`src/lib/services/receipt-line-reopen-service.ts`) so Inventory staff (Jas) and Owners can reopen unreceived `pending`, `removed`, `not_in_list`, or `not_product` receipt lines from Delivery Slips (`POST /api/inventory/receipt-lines` `action: 'unmatch'`) and Counter-Check (`PATCH /api/inventory/purchase-receipts/counter-check` `action: 'unmatch_line'`), safely detaching/shrinking unreceived PO items and cleaning up wrong `receipt_line_aliases` without exposing supplier or cost info. Verified `npm run check:lines` (0 offenders), `npm run typecheck` (0 errors in touched files; 1 pre-existing error in Claude's in-progress `src/lib/services/customer-returns/customer-return-service.ts`), and `npm run build` (exit 0).

- **2026-12-04** Chatbot → Copilot handoff fixes (Claude, `69f162a`): a failed chatbot reply, or a chat with payment/cancel/hold/bus/damage words, no longer counts as "just a question" that hides the messages from Copilot; Copilot gets the customer's real message times (they were repeated as "earlier chat"). Test: `scripts/tests/chatbot-copilot-handoff.test.ts` (no DB). No handoff had run live yet (0 chatbot drafts since 7b31a62 as of 10:12 AM).

- **2026-12-04** PDD `Ready at 4A — Bring to 3C` Handoff Queue Fix (Antigravity): updated `getUnboxOverview` (`src/lib/services/pdd/pdd-receiving-service.ts`) to always fetch all `handoff_status = 'ready_for_3c'` bags plus the 60 most recently updated bags and scope `inbound_parcels` to those package IDs, fixing bag `910661361587` being truncated by the old `created_at DESC limit(40)` query. Verified `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-04** Copilot Accuracy Fixes & 100-Day Replay Hardening (Antigravity, `7b31a62`): added peso price-hint boosting (`extractPriceHints` +12) and full-catalog leaf-name fallback (`buildCatalogLeafSummary` + `findVariantByName` in `messenger-payload-parser.ts`) + `"lahat yan"` multi-order bus expansion, sharpened `new_order` vs `inquiry_only` and `order_hold` vs `payment_promise` rules (`messenger-ai-analyzer.ts`), extracted `loadCustomerOpenOrdersForCopilot` (`messenger-card-helpers.ts`) with historical `asOfIso` time-machine visibility for shipped/cancelled orders, hardened `GENERIC_ALIAS_RE` (`messenger-learning-service.ts`) + seeded 6 verified leaf aliases in `messenger_product_aliases`, raised Colab `num_predict` to 1024 (`colab-llm.ts`), and added 5-slice stratified sampling + rolling 15-case checkpoints + noise filtering to `scripts/copilot-replay-test.ts`. Verified `npm run typecheck`, `npm run check:lines` (0 offenders), `scripts/tests/copilot-context-retrieval.test.ts` (0 LLM calls), and `npm run build`.

- **2026-12-04** Shared Conversation Brain & Sales Chatbot → Copilot Handoff (Antigravity, `7b31a62`): unified Sales Chatbot and Messenger AI Copilot on one shared conversation & product brain (`messenger-thread-context.ts`, `messenger-product-retrieval.ts`, `messenger-chatbot-bridge.ts`, `chatbot-product-ranking.ts`, `messenger-context-builder.ts`, `messenger-ai-analyzer.ts`, `chatbot-persona-prompt.ts`, `chatbot-reply-engine.ts`, `chatbot-burst-worker.ts`). Added `[META AI]`/`[SALES]`/`[OUR BOT]`/`[CUSTOMER]` thread parsing with PHT timestamps, gap markers, `lastStaffQuestion` anchoring, and confirmation-aware burst filtering (`"Opo"`/`"Yes po"` kept after Sales prompts); added visual photo search on non-receipt photos + Taglish synonyms (`kawa`/`pangkawa`/`gulong`/`gasul`/`lagayan`) + parent-to-variant inheritance; reordered Copilot JSON output to `conversation_analysis` first with configurable `COPILOT_THINKING_BUDGET` (default `512`); and added `copilot_handoff` from Sales Chatbot to stage confirmed new orders directly, skip pure inquiries, or pass instructions for complex CRM actions while keeping 100% coverage on human-handled chats. Verified `npm run typecheck`, `npm run check:lines` (0 offenders), `scripts/tests/copilot-context-retrieval.test.ts` (0 LLM calls), and `npm run build`.

- **2026-12-03** Sales chatbot retrieval & context upgrades (Antigravity, uncommitted): fixed 4 retrieval gaps found in a zero-API/zero-Colab 16-case Meta AI comparison (`chatbot-product-ranking.ts`, `meta-thread-state.ts`, `chatbot-retrieval-service.ts`): added `prioritizeInquiryLines` to strip pasted address/contact blocks and prioritize question lines, partitioned specific product/unit keywords ahead of vague/context words, made `UNIT_RE` case-insensitive (`/i`) with `kls`/`kl` support, added `casserole`/`stockpot`/`wok` synonyms and Taglish inquiry/chat filler `STOP_WORDS`, and expanded `chatContextForSearch` from 4→8 lines (500→900 chars). Re-verified on all 16 live cases (15/16 exact family retrieval vs 11/16 before; Case 5 remains expected cold unreferred ad-click with `50kg` parsed), `npm run typecheck`, and `npm run check:lines` (0 offenders).

- **2026-12-03** Messenger AI Copilot accuracy upgrades & alias cleanup (Antigravity, `2d091cd`): improved short model-code matching (`v8`/`v12`/`8l`), expanded thread lookback (24 non-system messages), sharpened multi-order payment & add-on `createNewOrder` rules, added `isValidProductAliasPhrase` hygiene guard (`messenger-learning-service.ts`), hardened replay/Colab retries (`copilot-replay-test.ts`, `copilot-replay-checkpoint.ts`, `colab-llm.ts`), and cleaned `messenger_product_aliases` in Supabase (5 polluted rows deleted, 11 Taglish aliases seeded). Verified `npm run typecheck` and `npm run check:lines`.

- **2026-12-03** Colab notebook picks the strongest model for the GPU (Claude): `scripts/colab/negopinoy-ollama-tunnel.ipynb`,
  MODEL "auto" = qwen2.5:72b on an 80 GB A100, 32b on an L4 / 40 GB A100, 14b on a T4; requests-at-once lowered to
  what fits. Test scripts only (live chatbot stays on Gemini). Colab calls now wait up to 3 min (COLAB_LLM_TIMEOUT_MS).
- **2026-12-03** Colab notebook for free test runs (Claude): `scripts/colab/negopinoy-ollama-tunnel.ipynb` starts Ollama +
  a Cloudflare tunnel on Colab's GPU and prints `COLAB_LLM_URL` / `COLAB_LLM_MODEL` for `.env.local` (address changes each run).
- **2026-12-03** Sales grader name-matching for new orders (Antigravity): updated `gradeOrderEditItems` in `src/lib/services/messenger-ai/messenger-sales-grader.ts` so `createNewOrder` proposals without `productId` still match Sales's new order by normalized product name (or grade as `edited` with actual items); ran `gradePendingChecksFromSales` on 257 pending checks (2 matched correct, 7 matched edited, 248 skipped). Verified `npm run typecheck` and `npm run check:lines`.
- **2026-12-03** Remove 250-item cap on Messenger AI pending checks (Antigravity, `75aafbc`): replaced `.limit(250)` in `messenger-copilot-queries.ts` and `messenger-sales-grader.ts` with `fetchAllPendingActionRows` (1,000-row `.range()` pagination in `messenger-card-helpers.ts`) so pending checks keep piling past 250 and 1,000; batched `isActionSuperseded` in chunks of 25; added `Show 60 more` / `Show all` progressive rendering in `messenger-ai-queue-panel.tsx`. Verified `npm run typecheck` and `npm run check:lines`.
- **2026-12-03** Honorifics never guessed (Claude): persona builder no longer saves a guessed Ma'am/Sir on the
  customer; 2,009 guessed values cleared (they came back with the PSID-linked personas). Replay 2026-12-03:
  good 80% (63% Dec 1), but chats with and without a persona scored the same.
- **2026-12-03** PDD Smart Split-Box & Open-PO Auto-Match + Bag `910661361587` Split-Box Cleanup (Antigravity): added `receive_split_box_onto_bag_item` & `receive_product_onto_open_po` RPCs (`scripts/migrations/2026-12-03_pdd_smart_split_match.sql`, applied live), `findOpenPoMatchesForProduct` (`GET ?matchProductId=`), `pddUnboxApi.ts`, and `PddSmartMatchBanner.tsx` inside `PddDirectProductTab.tsx` so unrecognized inner China boxes auto-match (1) short/open items in the same bag or (2) open `china_import` POs before falling back to Direct Entry; also reconciled the 2 split-box pairs on bag `910661361587` and closed their 2 false shortage claims with zero stock change (`8` pcs preserved, `status = 'completed'`, `ready_for_3c`). Verified live rollback RPC tests, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-03** PDD Direct Product Search & Receive for Unrecognized Inner China Boxes (Antigravity): added `add_unlinked_product_to_package` RPC (`scripts/migrations/2026-12-03_pdd_direct_product_unbox.sql`, applied live) calling `reconcile_parcel_item` so unrecognized China boxes can receive a searched leaf product directly into bag & warehouse (`4A`) inventory (incl. `shelf_stock` & `4A → 3C` handoff); added `searchReceivableProducts` (`GET ?searchProduct=`), `POST add_unlinked_product`, `PddDirectProductTab.tsx`, 2-tab `PddBindParcelDialog.tsx` (`Receive Product` default on unrecognized scan + `Link Open PO`), and `Direct Entry · No PO` + `+ Add Product` in `PddBagManifestView.tsx`. Verified live DB rollback RPC test, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-03** PDD 2-Stage Inner China Box Scanning, Extra Box Logging & Live-Test Fixes (Antigravity): added `scan_inner_parcel_in_package` & `log_extra_unlinked_parcel` (`scripts/migrations/2026-12-03_pdd_inner_box_scan_and_cleanup.sql`, applied live), updated `lookup_or_start_package_unbox` to reject 2D non-tracking payloads and auto-hydrate open `purchase_orders` matching `ph_tracking_no` (incl. moving un-unboxed `in_transit` parcels), cleaned live `DEPARTURE`/garbage rows, hardened `PddBarcodeScannerModal` (1D formats + `isValidTrackingBarcode`), `extensions/pdd-sync/pdd-page-hook.js` & `pdd-extension-sync-service.ts` (`>= 6` digits), extracted `PddBagManifestView.tsx`, and added `Log as Extra / Unexpected Box` in `PddBindParcelDialog`. Verified live DB rollback RPC tests, `node --check`, `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-03** Customer persona PSID-link auto-refresh & 1,400-profile chat backfill (Antigravity): added `trg_customer_profile_refresh_psid` (`scripts/migrations/2026-12-03_customer_profile_refresh_on_psid_link.sql`, applied) so linking/changing `customers.psid` automatically sets `needs_refresh = true` (`needs_refresh_reason = 'psid_linked'`), added a `psidLinkedChanged` staleness check in `computeFreshMeta` (`customer-profile-service.ts`), and refreshed the newly linked + dirty queue (`1,666` Gemini refreshes across 2 passes; `2,786` total profiles, `0` unprofiled order customers, `1` fallback).

- **2026-12-03** Messenger AI Check pop-up overflow & tablet sizing fix (Antigravity, `a59cca3`): added `grid-cols-1` to base `DialogContent` (`src/components/ui/dialog.tsx`) to prevent implicit grid track blowout from `nowrap`/`truncate` children, constrained `MessengerAiCheckPopup` (`w-[calc(100vw-1.5rem)]`, `max-h-[85dvh]`, `overflow-x-hidden`, compact tablet padding), hardened `MessengerAiActionCard` (wrapping `itemsSummary` via `line-clamp-2 break-words`, `min-w-0` & `break-words` on text/containers), and updated `messenger-ai-queue-panel.tsx`, `messenger-ai-edit-dialog.tsx`, `messenger-ai-reject-dialog.tsx`, and `messenger-ai-order-search.tsx`. Verified `npm run typecheck`, `npm run check:lines` (0 offenders), and ESLint.

- **2026-12-02** Customer ↔ Messenger Linking v2 (Antigravity, uncommitted): fixed `facebook-webhook` `UNIQUE(mobile_number)` auto-link bug + upgraded format-agnostic PH phone extraction (`+63`/`0063`/`63`/`09`/`9XX`, excl. own GCash) and deployed `facebook-webhook`; applied `scripts/migrations/2026-12-03_messenger_chat_linking_v2.sql` (`normalize_ph_phone`, `extract_ph_phones`, `messenger_chat_phones` + `trg_index_messenger_chat_phones`, `messenger_link_suggestions`, upgraded RPCs); added multi-signal chat-content scorer (`ph-address-normalizer.ts`, `messenger-link-scorer.ts`, `messenger-link-matcher-service.ts`), `/api/customers/messenger-link`, Order Form auto-match & compact **Search Chat**, `/dashboard/customers` **Linked/Unlinked** filter & Owner **Review Messenger Links** modal (`MessengerLinkReviewModal.tsx`), plus `backfill-messenger-history.ts` (reached `2026-06-08`, +74,610 msgs), `deep-sync-cutoff-threads.ts` (800/800 cut-off threads, +47,738 msgs), `dig-ordered-unlinked-threads.ts` (1,746/1,746 ordered-unlinked threads, +74,579 msgs), and `backfill-messenger-links.ts`. Linked buyers jumped **309 → 2,285 / 2,785 (82.0%)**, open-order buyers **281 → 1,599 / 1,907 (83.9%)**, and 60d buyers **290 → 946 / 1,074 (88.1%)** (Nov 89.1%, Oct 86.1%, Dec 85.4%), with **3,987** indexed chat phones and **235** queued for Owner Review (`review`: 98, `conflict_multi_buyer`: 78, `conflict_multi_psid`: 36, `conflict_merge`: 23). Verified unit tests, `npm run check:lines` (0 offenders), and `npm run typecheck`.

- **2026-12-03** PDD Scan-to-Unbox — Default to `4A` & 1-tap `4A → 3C` Bag Handoff (`9ffee0e`, Antigravity): defaulted Scan-to-Unbox to `4A` (`UNIT2`, owners' home), added `inbound_packages.handoff_status` (`none` / `ready_for_3c` / `transferred_to_3c`), updated `complete_package_unbox` + added `transfer_package_4a_to_3c` (`scripts/migrations/2026-12-02_pdd_4a_to_3c_handoff.sql`, applied live), split `pdd-photo-and-po-helpers.ts`, and added `PddHandoffQueueCard` ("Ready at 4A — Bring to 3C") on both Scan-to-Unbox and Receiving so Al/Jas move verified bags to 3C in 1 tap with zero recounting. Verified live rollback RPC test, `npm run check:lines`, `npm run typecheck`, and `npm run build`.
- **2026-12-02** PDD Aging Radar — **All Open** tab, search bar & split-box badges (`21b0874`, Antigravity): added `all_open` (default) and `on_track` tabs, real-time search (item, PDD Order #, China tracking #, PH bag #, supplier), and multi-box `chinaTrackingNos` / `phTrackingNos` badges to `/dashboard/inventory/pdd-aging` ([pdd-aging-service.ts](src/lib/services/pdd/pdd-aging-service.ts), [page.tsx](src/app/dashboard/inventory/pdd-aging/page.tsx)). Verified `npm run check:lines`, `npm run typecheck`, and `npm run build`.
- **2026-12-02** Procurement Shipment Tracking — Split China Boxes & PH Bags (`aece8a3`, Antigravity): updated `getPoTracking` ([online-order-tracking-service.ts](src/lib/services/online-order-tracking-service.ts)) and added `ShipmentTrackingParcelsSection` inside `ShipmentTrackingDialog` so `china_import` POs list all split China tracking #s, parcel statuses, linked PH consolidated bags, 1-click Copy buttons, and an inline `+ Add Box / Bag` linker. Verified `npm run check:lines`, `npm run typecheck`, and `npm run build`.
- **2026-12-02** Procurement Sheet — Collapsible Supplier Tables (Antigravity, `3ad3db3`): updated `SupplierGroupCard` (`src/components/dashboard/procurement/supplier-group-card.tsx`) and added `SupplierGroupsList` (`src/components/dashboard/procurement/supplier-groups-list.tsx`) wired into `src/app/dashboard/reports/procurement/page.tsx` so per-supplier tables start collapsed by default with item/piece counts, priority/selection badges in the header, mobile-friendly header actions, and an **Expand All / Collapse All** toolbar. Verified `npm run check:lines` (0 offenders), `tsc --noEmit` (0 errors in procurement files; 4 pre-existing errors in `src/app/api/customers/messenger-link/route.ts`), and ESLint on the supplier group components.

- **2026-12-02** Pinduoduo Passive Chrome Extension (`extensions/pdd-sync/`) & CRM Sync (`POST /api/inventory/pdd/extension-sync`, `src/lib/services/pdd/pdd-extension-sync-service.ts`) (Antigravity, `a030a7f` — bundled with Pinduoduo Phase 1): Manifest V3 extension passively reads PDD `fetch`/`XHR` order & logistics JSON while browsing `mobile.yangkeduo.com` (zero automated clicks), includes a PDD JSON Field Inspector in the popup, and syncs Order #s, split China tracking #s, merged PH waybills, and delivery state for matched `china_import` POs (Owner/Admin only). Verified `node --check`, `npm run check:lines`, `npm run typecheck`, and `npm run build`.

- **2026-12-02** Snap Receipt **Counter-Check** tab & **Sanitized Delivery Slips** (Antigravity, `1404cb6`, `acc8e3a`, `ac88818`, `9c0f93d`): added a **Counter-Check** tab inside `/dashboard/inventory/snap-receipt` (Owner/Admin only) matching each snapped receipt line-by-line against received stock (incl. 2-level parent→variant splits and cancelled short-delivery fallbacks) with private photo viewer, inline OCR edits/matching, and **Mark Checked ✓** (`2026-12-02_purchase_receipt_counter_check.sql`, applied live); plus staff-safe **Delivery Slips** (`GET /api/inventory/receive/delivery-slips`, `DeliverySlipsSection` on `/dashboard/inventory/receive`, and **Staff Slip** preview/copy/PNG/print on Snap Receipt) showing only slip #, date/time, item names, and expected/received quantities with inline matching (`Main · splits variants` picker hint + inline **Split** for mixed-variety lines, replacing the standalone "From receipts: match these" box) and zero supplier names, prices, or raw photos. Verified `npm run typecheck`, `npm run check:lines` (0 offenders), `npm run build`, and live DB confidentiality checks.

- **2026-12-02** Messenger AI Copilot — Historical Replay & Simulation Benchmark + Prompt/Context Upgrades (Antigravity, `e46cf0d` + 150-case payment benchmark): added `asOfIso` anti-time-travel cutoff (`messenger-context-builder.ts`, `messenger-card-helpers.ts`), `scripts/copilot-replay-grader.ts`, and `scripts/copilot-replay-test.ts` (with `--only`, name-fallback PSID, and `proof_url` fallback). 150-case 60d `payment_proof` benchmark (`scripts/reports/2026-12-02-copilot-payment-150.md`): **149/150 (99%) detected**, **122/150 (81%) exact amount**, **126/144 (88%) exact reference #**, **43/150 (29%) exact order** (`96` `wrong_order` due to `psid = null` on unlinked CRM order records).

- **2026-12-02** Messenger AI Copilot — Smart order lookup & 4 verified payment links (Antigravity): added `findExtraCopilotOrders` (`messenger-card-helpers.ts` + `messenger-context-builder.ts`) to resolve `#XXXXXXX` order IDs mentioned in chat, unpaid `Completed`/`Shipped` orders (`balance_due > 0`), and duplicate-name customer records; linked 4 verified pending `payment_proof` cards (`#A364A77`, `#3EE80FF`, `#C8ECF5E`, `#3A4EA7E`) to their exact orders & agents.

- **2026-12-02** Messenger AI Copilot — Ignore SPX/courier remittances in auto-grader & superseder (Antigravity): updated `gradePaymentProof` (`messenger-sales-grader.ts`) and `isActionSuperseded` (`messenger-action-executor.ts`) to ignore `SPX COD Remittance`, `COD Payed`, `Store Credit`, and auto-synced remittance rows (plus mismatched 8+ digit refs); re-opened 8 falsely graded Nov GCash cards and deleted their 8 bogus mistake lessons.

- **2026-12-02** SPX Remittance Hardening, Payment/Tracking Guards, Multi-Box Payouts, Payment Audit & Oct–Nov Data Repairs (Antigravity, uncommitted): fixed `Edit Order -> Full Payment` ghost payment (`useOrderDialog.ts`, `order-update.ts`); added `VerifyShippingCodGuard` unpaid/SF-only guard + store-credit prompt (`verify-shipping-dialog.tsx`); added courier waybill uniqueness checks (`tracking-validation.ts`) across `MarkShippedDialog`, `MissingTrackingReport`, `createOrder`/`editOrder`, `useSPXUpload`, and `useCourierSync`; hardened SPX Remittance (`spx-remittance-processor.ts`, `remittance-anomaly-tabs.tsx`) with RTS/Refund detection + 1-click Open RTS Case, SF-only unpaid guard, duplicate tracking skip, zero phantom shortfall/refund expenses, and per-box `boxes_config` tracking/remittance status (`OrderBoxesSummary`, `OrderFinancialSummary`); upgraded `/dashboard/accounting/unpaid-shipped` into 4-tab **Payment & Remittance Audit** (`/api/accounting/payment-audit` w/ batch settle) + `payment_audit` Owner To-Do row; added `dispatch-payment-guard.ts` + `DispatchPaymentGateDialog` for Walk-In/Lalamove/Bus/Installment DP dispatch. Live DB cleanup (`scripts/reports/2026-12-02-spx-audit-cleanup-backup.json`): repaired `#da6e19cb` vs `#aa02d226` (reassigned ₱843.35 payment, cleared duplicate tracking), deleted 13 phantom expenses, reversed 7 Dec 1 SF-only pass-through payments, and transitioned 10 full-RTS orders to `Returned` with open RTS cases + 1 partial Box 1 RTS on `#6de91b35` (zero stock touched). Verified `npm run check:lines` (0 offenders), `npm run typecheck`, and `npm run build`.

- **2026-12-01** Pinduoduo Phase 1: Scan-to-Unbox Receiving, Split-to-Merge Tracking & Refund Guard (Antigravity, uncommitted): added `inbound_packages`, `inbound_parcels`, `inbound_parcel_items`, `pdd_dispute_claims`, private `unboxing-proofs` bucket, `app_metadata` RLS helpers (`scripts/migrations/2026-12-01_pdd_phase1_receiving_and_disputes.sql`), 4 atomic RPCs (`scripts/migrations/2026-12-01_pdd_phase1_rpcs.sql`), backfilled 117 open `china_import` POs / 123 items / 9 PH bags (incl. `910661361587` with 5 parcels), added `src/lib/pdd-tracking-classifier.ts`, `src/lib/services/pdd/*`, `/api/inventory/pdd/{unbox,photos,disputes,aging}`, Owner To-Do `pdd_disputes` alert (`owner-todo-service.ts`), and 3 mobile-first CRM pages (`/dashboard/inventory/pdd-{unbox,disputes,aging}`) with staff blind-count + server-side confidentiality stripping. Verified live RLS, rollback RPC tests, and `npm run check:lines` (0 offenders).

- **2026-12-01** Bus & Cargo Shipping — **Customer pays on pick-up (freight collect)** & Justin Rabano repair (Antigravity, uncommitted): added `bus_shipments.customer_pays_on_pickup` (`scripts/migrations/2026-12-01_bus_cargo_freight_collect.sql`, applied live), repaired JUSTIN RABANO's Prieto Cargo shipment (`12fe2d24-ae0b-4474-8699-f2c2d2080249` — removed erroneous ₱1,940 expense, restored 3 orders' `shipping_fee = 0` & `total_amount`, cleared sales SF pop-up & 2 owner bell alerts, kept all 5 orders `Shipped` and kept the ₱1,940 / 54 kg / 9 boxes rate record), updated `busTrackingText` (`CARGO:` prefix + `(SF ON PICK-UP)`), `busSfResult`, `saveBusShipment`, `owner-todo-service.ts`, and the Bus & Cargo Shipping UI with a 3-option "Who pays the shipping fee?" selector. Verified `npm run typecheck` and `npm run check:lines`.
- **2026-12-01** Code house cleaning & refactoring (Antigravity; reviewed and committed by Claude): split all 6 files over 400 code lines (`purchase-summary-service.ts` → `purchase-line-edit-service.ts`, `priority-list-service.ts` → `priority-list-helpers.ts`, `shipment-tracking-dialog.tsx` → `shipment-tracking-stages-section.tsx` + `shipment-tracking-items-section.tsx`, `received-comparison.tsx` → `received-comparison-row.tsx`, `useOrderDialog.ts` → `orders/order-dialog-submit.ts`, `customers/[id]/page.tsx` → `CustomerDetailHeader.tsx` + fixed empty-state `colSpan`), removed dead routes (`trial-procurement`, `inventory-fix` + middleware matcher), `vite-backup/`, and 16 root scratch files, fixed cross-platform `npm run check:lines`, pruned 7 unused npm deps, hardened `.gitignore` for local `scripts/reports/*` backups/replays, and fixed `react-hooks/set-state-in-effect` ESLint errors + `any` types in refactored modules. Verified `npm run check:lines` (0 offenders), `npm run typecheck`, ESLint, and `npm run build`.
  Reviewed by Claude: moved code compared line by line, logic unchanged. Put back 37 business-rule comments the split had dropped, and Edit Order can no longer fall through to creating a new order when no order is loaded. Small change: the shipment dialog now remembers the last PO picked instead of resetting to the first.
- **2026-12-01** Payment Discrepancies tabs (Antigravity, `409bec5`): split `/dashboard/payment-discrepancies` into **To Resolve** (default) and **Resolved** tabs with live counts while keeping staff filters, search, and KPI totals intact (`src/app/dashboard/payment-discrepancies/page.tsx`).
- **2026-12-01** Chatbot: vague product words use the chat's product (Claude): replay good 56% -> 63%,
  product questions 25% -> 38%, wrong product 13 -> 9. Specs (dimensions) missing from descriptions.
- **2026-12-01** Customer persona trigger, cron throughput & backlog/fallback clear (Antigravity): narrowed `mark_customer_profile_refresh_on_order` (`scripts/migrations/2026-12-01_tune_customer_profile_refresh_trigger.sql`, applied) to skip routine fulfillment status steps, updated `refreshStaleCustomerProfiles` (`customer-profile-refresh.ts`, `recount-reminder/route.ts` 35/run = 70/day, `refresh-customer-profiles/route.ts` 40/run) to reserve 40% capacity for new buyers and auto-heal `heuristic-fallback` rows with a time-budget guard, added `--dirty` + 1,000-row pagination to `scripts/backfill-customer-personas.ts`, and cleared 682/682 queued customers (`gemini=682, fallback=0, failed=0` — 2,775 total profiles on `gemini-2.5-flash`).

- **2026-12-01** Messenger AI Copilot — Duplicate-payment guard & green verified note (Antigravity): cleaned up duplicate `₱1,680` payment & restored `₱0.70` store credit on `#9E2518FD`, added `assertNotDuplicatePayment` (reference tail/prefix + same-order/amount 7-day check) in `messenger-payment-executor.ts`, 11-digit prefix matching in `isActionSuperseded` (`messenger-action-executor.ts`), `₱0` balance warning in `messenger-ai-edit-dialog.tsx`, and green `CheckCircle2` styling when `receiverVerified === true` in `messenger-ai-action-card.tsx`.

- **2026-12-01** Customer-account sales assignment (Antigravity, uncommitted): added `customers.assigned_agent_id` / `assigned_agent_name` / `assigned_source`, `meta_agent_aliases`, `customer_assignment_logs`, sticky Meta auto-assign triggers (`trg_auto_assign_customer_from_meta`, `trg_auto_assign_new_chat_customer`), `link_chat_psid_to_customer` owner preservation, and live backfill (2,607 order customers + 18,575 Meta chat customers). Added Admin-only `PATCH /api/customers/assignment` (transfers open orders & pop-ups while preserving shipped/completed history), routed all sales pop-ups/follow-ups/Copilot/notes to CRM customer owner, enforced cross-agent lock in New/Edit Order, Customer Detail, Customer CRM (`useCustomersList`), and Layaway Review, and added `CustomerOwnerControls` on Customer CRM, Customer Detail, and Live Chat.
  Checked by Claude (2026-12-01, uncommitted): typecheck passes; live DB objects, triggers and backfill match; Customer CRM owner filter/counts, Customer Detail assign + unassign (on FAKE ORDER TEST, audit rows removed after) and the New Order owner tag work as an owner. Not tested: the lock as a Sales user (no sales login). Owner: the 6 unmapped Meta names are past agents (BUSINESS_WORKFLOW.md).

- **2026-12-01** Messenger AI Copilot — **Checked History & Clickable KPI Cards** (Antigravity, uncommitted): added the **Checked** tab (`MessengerAiCheckedPanel`, `MessengerAiPayloadSummary`) on `/dashboard/approval-queue` showing graded checks (Correct / Edited / Wrong, up to 100) and staff-closed "Already Handled" cards (up to 50) with who checked, timestamp, customer chat/photo, AI Proposed vs. Final Applied diff, and notes/mistake reasons; made all 4 KPI cards (`Pending Checks`, `Overall Accuracy`, `Active Lessons`, `Product Aliases`) plus per-action accuracy summaries and Top Mistake Reasons chips clickable to drill into the filtered views.
  Checked in the browser by Claude (2026-12-01, uncommitted): all of it works. Fixes: "Already Handled" now only lists `auto_superseded` cards (a card mid-apply also has `reviewed_at`); mistake reasons are in English and edited-field tags readable (`copilotMistakeLabel`); AI Proposed says "No order picked" when the AI had none.

- **2026-12-01** Messenger AI Copilot — **Payment Proof** Sales Pop-up & AI Checks enabled (Antigravity, data/rule rollout): turned on `show_sales_popup = true` for `payment_proof` only (all other 8 rules stay `false`), enriched existing pending cards, and queued all 25 confirmed unlogged Nov 0917 GCash/chat-audit payments (incl. `#D1A88C6`, `#F08CF9A` ref, and SF warnings on 4 SF-included orders; 1 possible match held for owner check).

- **2026-12-01** Payments OCR & duplicate-save guard (Antigravity, uncommitted): updated `extractOcrAmount` in `src/app/api/payments/extract-ocr/route.ts` to prefer labeled `Total Amount Sent` / `Amount` and ignore balance/fee lines instead of taking `Math.max`, and updated `isSplitOfOneTransfer` in `src/lib/services/payments/payment-reference-check.ts` so same-amount payments logged within 5 minutes without a shared `transfer_id` are always flagged as duplicates. Also verified `enc-0917186_1796099181864.pdf` (43 payments) and cancelled duplicate double-save orders `#A07B3460` and `#F70B167C`.

- **2026-12-01** Messenger AI Copilot — **Grade from Sales** auto-grader (Antigravity, `5bfd385` + follow-up): added `gradePendingChecksFromSales` / `gradeActionFromSales` in `src/lib/services/messenger-ai/messenger-sales-grader.ts`, wired into `scanAndAnalyzeBursts` (Auto-Scan 90s), `fetchVisibleOpenActions` (grades before `auto_superseded`), `POST /api/messenger-ai` (`grade_from_sales`), `useMessengerAiDashboard().gradeFromSales`, and the **Grade from Sales** button on `/dashboard/approval-queue`. Compares `pending_confirm` checks (`payment_proof`, `order_edit_items`, `order_cancel`, `order_hold_or_reschedule`, `bus_shipping_request`) against actual Sales updates in `payments`, `orders`, `order_items`, `order_logs`, and `order_ship_holds`, recording accuracy, mistake lessons, and product aliases automatically.

- **2026-12-01** Bell card & 5-minute escalation pop-up: direct replies (notifying staff via bell + `thread_participants`), **Request Recount**, **Assign Task**, **Mark resolved**, and auto-resolving fixed PO short-delivery escalations (Antigravity, uncommitted). `notification-details-dialog.tsx`, `escalation-modal.tsx`, `thread-action-bar.tsx`, `purchase-discrepancy-service.ts`, `/api/messages/escalations`, `/api/notifications/context`, `/api/inventory/recount-requests`.
  Review fixes (Claude Code): **Mark resolved** shows for owners/admins only (staff still clear a tag by replying);
  **Request Recount** on a main product with variants recounts each variant instead (stock never sits on the main
  product), and `createRecountBatch` refuses main products. A short-delivery alert closes only when no line of that
  purchase still waits for the product (one check, `resolveFixedDiscrepancyIssues`, used by the escalations route
  and every receive path), and cancelling a PO line now closes its alert too.

- **2026-12-01** Auto-resolve sibling copies of grouped order notes (Antigravity): added `closeGroupedNoteSiblings` in
  `src/lib/services/staff-tasks/staff-task-service.ts` and wired it into `markSeen` (for no-answer notes), `markDone`,
  and `postTaskMessage` (`staff-task-messages-service.ts`) so resolving one copy of a `group_id` note closes all
  open sibling copies and stamps `seen_at`. Backfilled 15 already-handled open duplicate note rows in Supabase.
- **2026-12-01** Closing playbook + 24-hour follow-up pop-up (Claude): chatbot rule 12 (Nanay's pick, lay-away,
  no urgency + code filter), `chat_followups` scan from open dashboards (~3 h / ~21 h, not 9 PM-8 AM), sales
  pop-up with draft (Sent / Ordered / Not needed). Dropped questions 49 -> 38. BUSINESS_WORKFLOW.md.
- **2026-12-01** Chatbot re-asking fixed (Claude): only unanswered messages + 30 earlier lines; replay good
  54% -> 61%, "team will check" 7%. Ad clicks: 0 saved (Meta's AI is main receiver; chats come via sync).
- **2026-12-01** Chatbot knows the ad the customer clicked (Claude): webhook saves Meta's `referral`
  to `messenger_ad_referrals`; chatbot searches by ad title/photo when "Hm po" names nothing.
  facebook-webhook deployed 2026-12-01 1:15 AM; check the table fills after ad traffic (else enable
  `messaging_referrals` in the Meta app).
- **2026-12-01** Chatbot hand-offs cut (Claude): replay 32% -> 13% "team will check", 83% OK to send.
  Prompt (answer what it can, installment math, catalog price = today), warranty + shipping fee FAQs,
  search fixes (chat-context fallback, whole words, alias column bug), markdown stripped. BUSINESS_WORKFLOW.md.
- **2026-12-01** Chatbot replay test + library of past answers (Claude): `scripts/chatbot-replay-test.ts`
  grades drafts on 200 past Meta handovers vs real sales replies (baseline 51% good); `chatbot_past_answers`
  (15,669 pairs since Aug, `scripts/build-chatbot-answer-library.ts`) feeds similar past answers into drafts
  (54% good). Installment terms FAQ added; page automated greetings now ignored as noise. BUSINESS_WORKFLOW.md.
- **2026-11-30** Auto-complete fulfilled order tasks (Antigravity):
  audited Jas's 80 open "Please pick and book" tasks (38 already `For Pick-up` / `Shipped` / `Completed`;
  42 still pre-booking: `Photo` 18, `Picked` 13, `Packed` 5, `Picked (with issue)` 4, `Processing` 2 — 18 on active ship hold, 3 bus requests).
  Added and applied live `scripts/migrations/2026-11-30_auto_complete_fulfilled_order_tasks.sql` (`trg_zz_order_auto_complete_tasks` + backfill)
  to auto-mark open non-`put_back` tasks `done` by `System` when an order moves to `For Pick-up` / `Shipped` / `Delivered` / `Completed` / `Payment Received (COD)` / `Returned`.
  Verified live: 40 tasks auto-completed (38 regular + 2 notes); Jas's open regular tasks dropped from 80 to 42.

- **2026-11-30** Sales AI Transition Phase 1 — Owner-Only Silent Baseline Scorecard & Copilot Stale Cleanup (Antigravity):
  added `Reports → Sales Scorecard` (Owner/Admin-only via `GET /api/reports/sales-performance`, 403 for staff)
  tracking shipped sales & Big Items (`₱1,600+` excl. Gold category) + current incentive estimate, 3-band Receivables Health
  (Green/Amber/Red) splitting Unshipped Lay-aways vs. Delivered Installments, Suki retention & finished lay-aways ready to re-pitch,
  and Meta handover reply speed (8 AM–9 PM PH); plus owner-only **Clear Stale (> 24h)** on `/dashboard/approval-queue`
  (`auto_superseded` without affecting Accuracy % or lessons). Verified `npm run typecheck`, `npm run build`, and < 400 lines.

- **Chatbot shadow mode on** (Claude, 2026-11-30). Open dashboards trigger a scan every 2 min (`/api/chatbot/auto-scan`); drafts for unanswered Meta handovers, paired with sales' reply. 6 drafts from the first runs. `scripts/chatbot-scan-once.ts [--drain]` runs one now.
- **2026-11-30** Copilot card fixes (Claude): payment Edit finds any order by # or name;
  "Already handled" closes a card with no lesson; new-order cards need clear buying intent,
  a phone + address on file, and no Out at supplier items (edits too).

- **2026-11-30** Copilot queue check (Claude, 756ddad): 131 of 147 pending cards closed (7-day
  scan of old chats, ₱0 payment cards); 16 kept (13 payment screenshots not in Payments, 3 fresh).
  Scans capped at 2 h, cards clear by the customer's message time / GCash ref, no ₱0 payment cards.

- **2026-11-30** Sales helper + chatbot check-up (Claude): Copilot auto-scan had never run
  (RPC UPDATE without WHERE, blocked by safeupdate) — fixed live; 6,244 duplicate chat rows
  (same fb_mid, racing syncs) removed + unique index; payment draft no longer says
  "na-receive na"; chatbot prompt: no guessed Ma'am/Sir, no internal terms, no promises;
  customers.preferred_honorific default 'Ma'am' cleared (all 37,563 rows were the default);
  FAQ Dismiss button fixed (status check); 167 May test FAQs dismissed, 7 core FAQs added +
  all 9 embedded; simulator panel split (<400 lines); `scripts/chatbot-backtest.ts`.
- **2026-11-30** AI Checks review fixes (Claude, 9c07840): one shared queue poller per
  tab (badge + tab count + list polled 3x a minute), parallel superseded checks, cards
  stay busy until the list refreshes, Overview / AI Checks tab kept in the URL, pop-up
  hidden on the AI Checks tab, Scan default back to 2 hours (502d9b4 had 72), Copy
  reply on the toast after Tama / Edit.
- **2026-11-30** Dashboard **AI Checks** tab + filter chips + lightweight pop-up
  cap: added `GET /api/messenger-ai?view=queue` (management sees all pending checks
  while dry-running; sales only see rules with `show_sales_popup = true`), quick
  filter chips (*All*, *Payments*, *Edits*, *Holds*, *Cancels*, *Other*) sorting
  `payment_proof` first, top **Overview / AI Checks** tab on `/dashboard`, live
  sidebar `AiChecksNavBadge` right under **Tasks**, and capped the pop-up modal to
  top 3 cards with a *"View all N in AI Checks tab →"* link. (Antigravity, 502d9b4)
- **2026-11-30** Messenger AI Copilot independent Auto-Scan ON/OFF toggle
  (`auto_scan_enabled`): decoupled 90s background scanning from
  `show_sales_popup` so owners can dry-run and learn on `/dashboard/approval-queue`
  without interrupting sales with pop-ups yet. Turned `auto_scan_enabled = true`
  live (`show_sales_popup` stays `false`), added 1-tap `Auto-Scan: ON/OFF` +
  60s auto-refresh to `/dashboard/approval-queue`, and verified 2-burst live scan
  creating a `payment_proof` check. (Antigravity, 6674839)
- **2026-11-28** Inquiry chatbot fixes after testing (Claude, committed with
  Antigravity's chatbot on 2026-11-30): product search ranked by name matches + Taglish words
  (`chatbot-product-ranking.ts`; "rice barrel 25kg" had answered "not on my list" with 10 on
  the shelf); Create Order follows the Out at Supplier rule and makes one order per draft.
  Still open: `ChatbotSimulatorPanel.tsx` 424 lines; 2 lint errors in banner/useChatbotHub.

- **2026-11-28** Wais na Nanay Buying Assistant & Tier-2 Inquiry Chatbot (Antigravity):
  native Next.js + Supabase + Gemini 2.5 Flash inquiry chatbot (`src/lib/services/chatbot/*`,
  `/dashboard/simulator`, Live Chat `ChatbotDraftBanner`, `/api/chatbot/*`,
  `/api/cron/chatbot-scan`). Activates only after Meta AI transfers a chat,
  supports text + visual photo search (`product_image_embeddings`) + `supplier_stock_flags`
  + linked orders/tracking + smart hybrid probing + 1-click variant-only Draft Orders,
  and pairs real staff replies for Shadow Accuracy. Kept in **Draft & Copy mode**
  (`auto_send_enabled = false`, all 6 rules `draft_only`) while Meta Send permission is pending;
  refactored `dashboard/layout.tsx` nav links into `dashboard-nav-links.ts` (< 400 lines) and
  exposed Live Chat to Sales. (Migration `2026-11-28_inquiry_chatbot.sql` applied; context doc:
  `docs/handover/2026-11-28_wais_na_nanay_inquiry_chatbot_context.md`.)

- **2026-11-28** Messenger AI Copilot fixes (Claude): AI cancel uses `cancelOrder`
  (was leaving orders open with stock put back), one apply per card, GCash receiver
  flag, skip Meta "[System]" notices, 2-hour newest-first scans with claim + 3-try
  cap (`ai_scan_attempts`), owners-only manual scan. `facebook-webhook` v33: sync
  saves customer photo messages (also shipped the undeployed 4b082a2 backfill).
  Photo saving not yet seen live (deployed after midnight).
- **2026-11-27** Messenger AI Sales Copilot (Phase 2): enabled all 9 action types
  (`bus_shipping_request`, `damage_or_complaint` with `customer-returns` photo
  archiving, `waiting_prompt_reply` for RTS / Supplier / Ship Hold, and OFW-safe
  `delivery_or_order_note`), added `before_snapshot` + safe `auto_apply` / 1-tap
  `Undo / Mali`, split services & UI components cleanly (< 400 lines), and saved
  3 Phase 3+ backlog ideas under Parked/ideas. All 9 rules stay in `stage_confirm`
  with `show_sales_popup = false` for owner dry-run first. (Antigravity, 758c4d8)
- **2026-11-27** Cancel work-chain tested (Claude, rollback-only tests on live DB): works,
  except Edit Order on an already-cancelled order added phantom stock (fixed live,
  `2026-11-27_edit_cancelled_order_stock_fix.sql`) and #97F28E7's answered task was
  closed as cancelled during the 11:16–14:41 DB/app gap (repaired to Done).
  2026-11-28: cancelling no longer auto-rejects Pending payments (owner decision,
  `2026-11-28_cancel_keeps_pending_payments.sql`, applied live).
- **2026-11-27** Messenger AI Sales Copilot (Phase 1) + Payment Detection
  Auto-Scan & Receipt Archiving: native Next.js + Supabase + Gemini 2.5 Flash
  pipeline (zero n8n, zero Meta Send API calls); Phase 1 Core 5 actions
  (`order_edit_items` + create new order, `order_hold_or_reschedule`,
  `order_cancel`, `payment_proof`, `payment_promise`) in Approval First
  (`stage_confirm`) mode with 1-tap multi-order switcher, Copy Reply for Meta
  Business Suite, learning loop (mistake lessons + variant-only product aliases),
  owner Dry-Run & Accuracy Dashboard at `/dashboard/approval-queue` (replaces old
  n8n queue), `proof_of_payment` permanent screenshot archiving, photo-burst
  prioritization, `CRON_SECRET` `/api/cron/messenger-ai-scan`, and 90s DB-throttled
  auto-scan (`show_sales_popup` defaults to `false`). (Antigravity, c3f018e)
- **2026-11-27** Order Cancellation Work-Chain & Packed Orders upgrades: put-back
  tasks assigned to Al & Edric only; fixed `process_order_transaction` cancel
  double-deduct and `shelf_order_targets` re-packed RTS edge case; added
  `trg_zz_order_cancel_cleanup` (auto-closes open tasks/alerts/pick-skips/issues,
  resets `is_packed`, cleans `STAFF_DRAFT` demand, rejects `Pending` payments,
  updates ship-together siblings); added canonical `POST /api/orders/cancel` +
  `CancelOrderDialog` wired into Orders, Layaway Review, Ship-Hold pop-up,
  Task Answer, and Packed Orders (plus Unpaid/Paid badges, hold check dates,
  and Ask Sales on Waiting to be Shipped). (Antigravity, 10bd17b)
- **2026-11-27** Out at Supplier: Dashboard prompts card (`SupplierPromptsCard`,
  shared `useSupplierPrompts` hook, cross-view sync) and top-level Out at Supplier
  menu item (`layout.tsx`). (Antigravity, 31443a2)
- **2026-11-27** Bundle recipe self-loop guard (`procurement-service.ts`,
  `procurement-request/route.ts`) + shelf count 500+ typo confirmation and integer
  rounding (`InventoryGuardianAlertModal.tsx`, `alert-review-adjust-dialog.tsx`).
  (Antigravity, 54732bd)
- **2026-11-27** Messenger backfill (`backfill_conversations`) + comment access
  diagnostic (`comments_check`) in `facebook-webhook` (already deployed on Supabase
  as version 32, matching repo byte-for-byte). (Antigravity, 4b082a2)
- **2026-11-26** Picker shelf counts: removed the blocking owner-approval hold so
  higher picker counts save immediately (with 50+ typo confirmation, existing 48h
  Receiving warning, and non-blocking owner bell alert), removed from Owner To-Do,
  and resolved the 5 open holds from Nov 26.
- **2026-11-26** Priority List: Print list (the tab as filtered, tick box per order).
- **2026-11-26** Priority List: green OK to ship tag on orders sales OK'd, plus an
  "OK to ship only" switch (from done tasks with an OK to ship answer).
- **2026-11-26** OK to ship tells the warehouse: Jas's copy of the task pops up again
  with a green OK to ship tag, or a shared Inventory task when only sales had it
  (`ok-to-ship-service.ts`, columns `staff_tasks.ok_to_ship_at/by`). Backfilled 33
  answers from 2026-11-25/26.
- **2026-11-25** Payments Log: unverified payments from before Jul 1, 2026 (testing
  period) hidden from Pending, its count, statement matching and owner to-do
  (`payment-review-cutoff.ts`). 60 pending payments verified by hand against the
  0917/0923 statements; Cash payments that were really GCash/BDO relabeled.
- **2026-11-25** Payments Log triage & 2-pass GCash statement matching: own-phone OCR
  guard + notes ref fallback (`extract-ocr`), multi-line PDF parser & Date+Amount
  bank/remittance matcher with reused-ref safety (`verify-pdf`), Pending bucket
  filters/search/bulk actions/inline ref edit/re-run OCR (`/dashboard/accounting/payments`
  + `/api/payments/manage`), and backlog cleanup (21 cancelled rejected, 19 refs
  backfilled from notes, 15 phone-number refs fixed; backup in
  `scripts/reports/2026-11-25-payments-cleanup-backup.json`); receipt date/time OCR
  (`ocr_payment_date`, `ocr_payment_time`) + Vision backfill of 451 receipt dates /
  427 times / 82 refs + time-based statement scoring. (Antigravity, 6263ad5, 79f5ca9, 2f23098)

- **2026-11-26** Priority List: Ready to pack checks the shelf for unpicked orders
  (paid first, then oldest, same as Ready to Pick); short ones go to Waiting as
  "Not on the shelf" or Bought. Was 180 ready, 60 short. c0dca34 (Claude).

- **2026-11-25** Inventory staff activity history ("My Activity"): dedicated
  `/dashboard/inventory/my-activity` page, "My Activity Today" card on
  `InventoryDashboard`, and `GET /api/inventory/activity` aggregating picking, Second
  Check, packing, receiving, shelf counts (with shelf-match scoring), transfers,
  returns, tasks/notes, and bus shipments retroactively across multi-account profiles
  with strict role isolation and zero supplier/cost fields. Migration
  `2026-11-25_activity_history_indexes.sql` (applied). (Antigravity, 1f2a1b4)

- **2026-11-25** Customer persona & profile, phase 2: DB triggers (`orders`, `payments`,
  `conversation_logs`) + on-view auto-refresh + daily cron refresh + paginated
  2,705-row listing + full order backfill (2,705/2,705 order customers profiled:
  2,349 Gemini + 356 heuristic fallback after AI Studio credits ran out;
  `--retry-fallback` ready after top-up). (Antigravity, 2e3e586)

- **2026-11-25** Task answer buttons for sales: OK to ship / Don't ship yet / Ship by
  bus / Customer hasn't replied (back in 4 hours) / Cancel the order (paid = owners
  decide); "Waiting for customer" tile. Migration
  `2026-11-25_task_progress_waiting.sql` (applied). Tested on fake order #68BF109
  (undone). Not tested live: OK to ship releasing a hold, the paid-cancel Problem.
  (Claude)

- **2026-11-25** Owner to-do "Only you can do these" on the owners' Dashboard and Tasks
  page (GCash statement, SPX file, flagged payments, held counts page, returns, staff
  waiting, supplier returns, Payment Fix, costs, bus unpaid); GCash/SPX uploads saved in
  `owner_uploads`; "Task for me" (Me in Assign a task). (Claude)
- **2026-11-25** Tasks close from the hold / bus dialogs (built by Antigravity,
  reviewed and tested by Claude, 98e991a): Don't ship yet / Change hold / Ship by
  bus on order tasks, Send & mark Done, Move deadline, working-today pause, 7
  status tiles on the Tasks page. Owner holds no longer pre-tick staff tasks
  (follow-up commit). Known small gaps: Ship by bus from the order page
  lists only your own tasks; the Done-needs-a-note rule is checked in the browser
  only. (Antigravity, Claude)
- **2026-11-25** Notes to a person tested end to end on the live site (owner ->
  Keneth Sales, fake order #68BF109, test rows deleted); staff update texts for
  inventory and sales in `docs/staff-guides/`. (Claude)
- **2026-11-25** New tasks and notes (and replies, deadlines, withdrawals) pop up for
  the person right away: live ping on every staff_tasks change. (Claude, 126e30c)
- **2026-11-25** Answer to a note you sent pops up right away (Realtime ping from a
  trigger on staff_tasks, no content; 3-minute check kept). (Claude, 2af97e7)
- **2026-11-25** Answer to a note you sent now pops up on the Tasks page too (your own
  tasks still don't pop up there). (Claude, f84ada9)

- **2026-11-25** Priority List: held Picked/Photo orders go On hold ("pack it while
  waiting") instead of Ready to pack; old "Hold" button removed, 7 old holds converted
  (`scripts/migrations/2026-11-25_convert_priority_holds.sql`, applied), 3 paid orders
  asked of sales by task (Claude, cd0f3d7).

- **2026-11-25** Snap/Scan receipt: size-only lines ("32" under "CY-35-30") carry the
  product code forward; bare sizes never remembered as a match; a different size is never
  a name match (Antigravity + Claude review, 7301c30).
- **2026-11-25** Customer persona & sales playbook, phase 1: Customer Detail, Live Chat
  (Insert into Chat), Customers CRM filters and +5 builder. Claude tested it and fixed 4
  bugs before release (filters only saw the newest 1,000 customers, default SPX note read
  as a clue, catalog capped at 1,000, stale 24h badge). (Antigravity + Claude, 151d8d9)

- **2026-11-25** Wala sa Supplier: multi-select other variants (`alt_product_ids`) and
  With/No waiting orders tabs on the Out at Supplier list. (Antigravity, 5f8c7c4)

- **2026-11-25** Every staff screen in English (labels, pop-ups, toasts, Telegram recount
  messages, put-back task text): glossary in BUSINESS_WORKFLOW.md "Screens in English".
  Customer-facing text stays Filipino. (Claude, 5296908)
- **2026-11-25** Order notes for a person or team: "Para kanino?" on every note box
  (Inventory / Owners / agent / anyone), Kailangan ng sagot / Pasabi lang po; pop-up until
  answered, answer pops up for the sender, 2-hour unseen alert. (Claude, 440a449)
- **2026-11-25** Owners' Dashboard "Tasks for staff": tap any number (e.g. Not seen
  yet) or a per-staff count to list those tasks right there, with Reply / Cancel. (Claude, 2342a0d)
- **2026-11-25** Ship later: "Ipadala sa petsa" on unpicked orders keeps them off
  picking and Need to Buy until 3 days before; "Hindi pa ipi-pick" on Ready to
  Pick asks sales (pop-up); 21 note-only reserved orders converted. (Claude, 7a39616)
- **2026-11-25** Progress board created (this file) and the update rule added to
  `.agents/AGENTS.md` and `CLAUDE.md`. (Claude)
- **2026-11-24** Reprint area shows in print; confirm before clearing change alerts (2145984).
- **2026-11-24** Structured ship holds: reasons, ship-together groups, check-again
  pop-ups for sales, auto-release trigger (6d484e7).
- **2026-11-24** Priority List and tasks show held orders and the customer's other
  open orders (60e810c).
- **2026-11-23** Staff tasks: assign, pop-up, Ginagawa na / May problema, replies with
  photos, several assignees, owner dashboard summary (ee44092 … 9cb933f).
- **2026-11-23** Cancelling a picked order gives Jas, Al and Edric a put-back task (25d20ec).
- **2026-11-23** Orders changed after printing: shown on dashboards, easy reprint (ea1ccd5).
- **2026-11-23** Ready to Pick page (temporary) with batch reprint and order notes
  (e4320f2, 496f94b, c5a020c, 7f2b108).
- **2026-11-23** Returns: "Hold until" date with auto-resume and bell (545c497).
- **2026-11-23** Products: search by image (pgvector) (9baff64).
- **2026-11-23** Order-linked expenses categorized correctly (afdf65f).
- **2026-11-20** Wala sa Supplier flags: owners/Jas flag variants, sales asked per
  order, New Order warning (9af61cb, 96dfb8f).
- **2026-11-20** Procurement Sheet lists variants of one product together (6656615).
- **2026-11-20** Live Chat: connecting to an existing account fixed (236aaac).
- **2026-11-16** 16 open orders moved off main products; old cash/installment codes
  archived (dc1aaa3).
- **2026-11-14** Unit 1 / Unit 2 renamed 3C / 4A; they show physical shelf pieces (bbfcff5).
- **2026-11-13** Screens show the stored shelf number (trial passed) (4f7c5d7).
- **2026-11-12** Picker counts above the shelf number held for the owners (144221e).
- **2026-11-12** Real-time Messenger sync, photos, replies from the CRM; safe chat
  linking with undo (874ce56, 4bb82cc, 65fd032).
- **2026-11-10** Pay with store credit; Add SPX SF from store credit; COD capped at
  what is owed (0e883e5, 554140d, 1bd62ca).
- **2026-11-09** Count accuracy scoring; variant required on orders; GCash receiver
  checks; Lay-aways page for sales (45cd998, a4cc73f, d357ab0, c9ffc07).
- **2026-11-07** Picker "found some, not enough"; Receiving defaults to Unit 1;
  receive per variant (9baefc6, 77e53d6, 63a42e4).
- **2026-11-05** One GCash for several orders; bus shipping fees and Waiting for bus;
  returns: who sent it back, waive balance, store-credit partial refund (4d75c76,
  93a8ee7, 0d19106, 56fbae4, 7f72324, db14f44).
- **2026-11-04** Courier returns flow; one box came back; Pabilang page; Payment Fix
  page; check the shelf before OS (b7fd2e7, 0b8b71f, 8dc8f08, 4b250a5, 6d43b44).
- **2026-11-03** Reserve stock for a replacement; website Katalogo redesign (not
  deployed) (6d082c3, 9274a1f).
- **2026-11-01** Security lock-down: staff-only API/dashboard, roles from app_metadata,
  public key locked (d8cb1cd, 0cf7d03).
- **2026-10-31** Sticky recount pop-up for Jas + Telegram; Customer Returns phase 2;
  picker counts before Found (816d5e5, 529b9a5, f6553d2).
- **2026-10-30** Stored shelf stock steps 1-2; Supplier Returns phases 1-3; Customer
  Returns phase 1 (cab1623, 80e059a, 0216f79, 9c57dfb).
- **2026-10-29** Receipt-first receiving; Snap receipt (9ad9649, 6dbcf63).
- **2026-10-26** Priority List (272915f and follow-ups).
