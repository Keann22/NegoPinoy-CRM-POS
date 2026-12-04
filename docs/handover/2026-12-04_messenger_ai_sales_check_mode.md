# Handover: Messenger AI Copilot — Sales Check-First Mode & Urgent Pop-up Rollout (2026-12-04)

Written for the next AI agent. The prompt to start is in
`docs/handover/2026-12-04_messenger_ai_sales_check_mode_PROMPT.md`.

> **Public repository — zero PII:** Never commit customer names, customer-linked
> order numbers, agent names, GCash/bank reference numbers, phone numbers, or
> proof URLs. Local dry-run/audit outputs containing customer data belong in
> `scripts/scratch/` (git-ignored), **never** `scripts/reports/`.

---

## 1. Operational Context & Goal

Messenger AI Copilot currently runs mostly in Owner Dry-Run on `/dashboard/approval-queue`, with only `payment_proof` enabled for Sales (`show_sales_popup = true`). Overall AI accuracy is still maturing, Sales already encodes orders, edits, holds, and cancellations in normal CRM screens and Meta Business Suite, and the `Draft Reply` box clutters cards when Sales does not need it.

**Goal:** Roll out Messenger AI Copilot to Sales as a **"Check First" task checklist + AI training loop**:

1. **Catch what Sales might miss** in Messenger (payments, new orders, edits, holds, cancellations, bus shipping, complaints).
2. **Keep Sales safe from bad CRM mutations** while AI accuracy improves:
   - **Payment Proofs (`payment_proof`):** Keep 1-click **`Apply Payment`** and **`Edit`**, alongside **`Done — AI is right`** and **`Done — AI is wrong`**.
   - **All other 8 action types (Sales):** **Check-only mode** — zero CRM mutations from the card. Sales handles the request in normal CRM screens and clears the card with **`Done — AI is right`** or **`Done — AI is wrong`**.
3. **Hide `Draft Reply` for Sales everywhere — with ONE exception:**
   - Hide `Draft Reply` (and `Copy reply` toasts) on all Sales surfaces for 8 of 9 action types.
   - **Exception (`order_cancel` only):** Show a **`Suggested Reply — Try to Save the Sale`** box with a 1-tap **`Copy Reply`** button so Sales has a warm Taglish angle to salvage the cancellation.
   - Keep `Draft Reply` visible on the Owners' `/dashboard/approval-queue` page.
4. **Separate Checklist Visibility from Urgent Pop-ups:**
   - **`Show to Sales`** (`show_in_sales_tasks`): surfaces cards in the Sidebar **`AI Checks`** tab (`/dashboard?tab=ai-checks`) and a new **`Messenger Checks`** section at the top of `/dashboard/tasks`.
   - **`Urgent Pop-up`** (`show_sales_popup`): interrupts Sales with a pop-up (up to **10** cards as a login task list) **only** when the card meets the defined urgency metrics.
   - Include a **"Start fresh from now?"** (`sales_visible_since`) option when Owners toggle a rule ON so older dry-run backlog does not flood Sales on Day 1.
5. **Owner Accountability:** Add a compact **Per-Sales Agent Summary** strip on `/dashboard/approval-queue` (`Pending now`, `Urgent now`, `Checked (7d)`).

---

## 2. Owner-Confirmed Decisions (D1–D10 — ALREADY DECIDED)

All ten design decisions below were confirmed by the owner on **2026-12-04**.
**Do not re-ask them** unless an unexpected schema or business-rule conflict arises:

- **D1 — Button Model & Check-Only Split:**
  - **`payment_proof` (Sales & Owners):** Keep 1-click **`Apply Payment`** (`verdict: 'correct'`, executes payment) and **`Edit`** (`verdict: 'edited'`, executes edited payment), **plus** **`Done — AI is right`** (`verdict: 'correct'`, `checkOnly: true` — closes without logging a duplicate payment when Sales already logged it manually) and **`Done — AI is wrong`** (opens reason picker → `verdict: 'rejected'`, saves mistake lesson).
  - **All other 8 action types for Sales:** **Check-only mode** — zero CRM mutations from the card. Show only 2 buttons: **`Done — AI is right`** (`verdict: 'correct'`, `checkOnly: true`, `status = 'confirmed'`, `applied_summary = 'Checked & done by staff (AI correct)'`, still runs `recordReviewLearning` for alias learning) and **`Done — AI is wrong`** (`verdict: 'rejected'`, opens reason picker & saves lesson). Replace multi-order radio buttons with compact **clickable read-only order links** (`/dashboard/orders/[id]`) alongside `Open Chat`. Enforce check-only **server-side** in `reviewCopilotAction` so non-management callers cannot execute CRM mutations on non-`payment_proof` cards.
  - **Owners on `/dashboard/approval-queue`:** Keep **`Apply`** & **`Edit`** on all cards **plus** **`Done — AI is right`** and **`Done — AI is wrong`** (replaces the old `Already handled` dropdown and `Mali`). Keep `closeCardAsHandled` / `recentHandled` backend and Checked-tab compatibility for historical `auto_superseded` rows.
  - **Reject dialog (`Done — Why was the AI wrong?`):** Hide `already_done` from selectable options (`REJECT_DIALOG_CATEGORIES`) because "already handled & AI was right" is now **`Done — AI is right`**. Keep `already_done` inside `ERROR_CATEGORY_META` / `copilotMistakeLabel` so historical Checked rows still render readable labels.

- **D2 — Draft Reply Visibility & Cancel Order "Save-the-Sale" Exception:**
  - Hide the `Draft Reply` box and suppress `copyReplyToastAction` on all Sales surfaces (`MessengerAiCheckPopup`, `DashboardAiChecksTab`, `TasksAiChecksSection`) for 8 of 9 action types.
  - **Exception — `order_cancel` ONLY (Sales):** Show a dedicated **`Suggested Reply — Try to Save the Sale`** box with a 1-tap **`Copy Reply`** button. Update `buildAnalyzerPrompt` in `src/lib/services/messenger-ai/messenger-ai-analyzer.ts` so `order_cancel` writes a warm, empathetic, no-pressure Taglish save-the-sale reply tailored to the customer's reason (e.g., offer Ship Hold until payday, Lay-away/Hulugan option, or variant/item swap; obey existing Rule 8 — never claim cancel/refund is done, never guess Ma'am/Sir).
  - **Owners on `/dashboard/approval-queue`:** Keep `Draft Reply` + `Copy Reply` + toast copy action visible on all cards.

- **D3 — Two-Tier Per-Rule Rollout Controls:**
  - Add `show_in_sales_tasks boolean not null default false` to `public.messenger_ai_action_rules`.
  - Keep per-rule toggles controllable in **Accuracy & Rollout Rules**: **`Show to Sales`** (`show_in_sales_tasks`) and **`Urgent Pop-up`** (`show_sales_popup`).
  - Backfill `show_in_sales_tasks = show_sales_popup` in the migration so `payment_proof` stays ON and all other 8 rules stay OFF until the owner flips them on.
  - Turning `Show to Sales` OFF automatically sets `show_sales_popup = false`; turning `Urgent Pop-up` ON automatically sets `show_in_sales_tasks = true`.

- **D4 — Clean Day-1 Backlog ("Start fresh from now?"):**
  - Add `sales_visible_since timestamptz` (nullable) to `public.messenger_ai_action_rules` (default `null` on migration backfill so existing live `payment_proof` cards are unaffected).
  - When an Owner turns `Show to Sales` from `OFF → ON` in **Accuracy & Rollout Rules**, prompt: *"Start fresh from now? (Hide older dry-run checks from Sales so they start clean.)"* — Yes sets `sales_visible_since = now()`; No sets `sales_visible_since = null`.
  - Filter `action.createdAt >= rule.salesVisibleSince` **for Sales only** (`!caller.isManagement`); Owners always see all pending cards on `/dashboard/approval-queue`.

- **D5 — Urgent Pop-up Metrics (Exact Rules — NO Artificial Freshness Cap):**
  - **No time-based auto-expiry:** Urgent cards stay in the Urgent Pop-up until Sales clears them (backlog hygiene is handled by D4's `sales_visible_since`).
  - A card is urgent (`evaluateCopilotUrgency(action)`) if and only if:
    - **`payment_proof`:** `payload.receiverVerified === false` (`"Receiver check warning"`) **OR** (`payload.totalAmount > 0 && action.confidence >= 0.75`) (`"Payment proof waiting"`).
    - **`order_cancel`:** target order status in `['Picked', 'Photo', 'Packed', 'For Shipping']` or `isPrinted === true` (`"Cancel on picked/packed order"`) **OR** `action.confidence >= 0.85` (`"Customer asked to cancel"`).
    - **`order_edit_items` with `createNewOrder === true` (New Order):** `action.confidence >= 0.80 && payload.items.length > 0` (`"Hot new order to encode"`).
    - **`order_edit_items` with `createNewOrder === false` (Order Edit):** target order status in `['Photo', 'Packed', 'For Shipping']` or `isPrinted === true` (`"Order change before shipping"`). **Not urgent** for `Processing` or `Picked`.
    - **`order_hold_or_reschedule`:** target order status in `['Photo', 'Packed', 'For Shipping']` or `isPrinted === true` (`"Stop shipment before booking"`). **Not urgent** for `Processing` or `Picked`.
    - **`damage_or_complaint`:** `action.confidence >= 0.80` (`"Customer reported damage/issue"`).
    - **`bus_shipping_request`, `waiting_prompt_reply`, `payment_promise`, `delivery_or_order_note`:** **NOT urgent** (always checklist-only; `Urgent Pop-up` toggle disabled and labeled `"Checklist only"` on Rules tab).
  - Every urgent card renders a red/amber **`Urgent · <reason>`** pill in its header.

- **D6 — Pop-up Capacity, Priority Sort & Suppression:**
  - `MAX_POPUP_CARDS = 10` (acts as a focused login task list of urgent items).
  - Priority sort order: (1) Receiver warning / Cancel on picked-packed, (2) Payment Proof, (3) New Order, (4) Photo/Packed Hold & Edit, (5) Damage/Complaint, (6) non-urgent payments, (7) newest `createdAt` first.
  - Snooze (`Later`) stays 30 min via `usePopupSnooze`, collapsing to corner pill (`N urgent Messenger checks`).
  - Suppress pop-up on `/dashboard/tasks`, `/dashboard?tab=ai-checks`, and `/dashboard/approval-queue`.

- **D7 — Sales Surfaces (Sidebar + Tasks Page + Dashboard Tab):**
  - Sidebar **`AI Checks`** (`AiChecksNavBadge`): rose (`bg-rose-600`) when any urgent item is waiting, emerald for payment proof, blue otherwise.
  - **`/dashboard/tasks` top section:** New compact collapsible **`Messenger Checks (N)`** card (`TasksAiChecksSection`) shown for Sales (`isSales && !isManagement`) above `"For you"`, displaying up to **3** highest-priority cards inline + `"Open all N in AI Checks →"` link (`/dashboard?tab=ai-checks`). Reuses `useMessengerAiQueue(true)` with zero extra polling.
  - **`/dashboard?tab=ai-checks`:** Full 2-column grid with `Urgent` filter chip + existing category chips, `audience="sales"`.

- **D8 — Role Scoping Fix (`app_metadata` only):**
  - Add `isSales?: boolean` to `TaskCaller` in `src/lib/services/staff-tasks/task-caller.ts` via `staffRoleNames(user).includes('Sales')`.
  - In `fetchVisibleOpenActions`, return `[]` immediately when `!caller.isManagement && !caller.isSales`.
  - In `MessengerAiCheckPopup`, read `useUserProfile()` and pass `enabled = Boolean(isSales || isManagement)` to `useMessengerAiPopup(enabled)` so Inventory-only staff never poll or see Messenger pop-ups.

- **D9 — Per-Sales Agent Accountability Strip (Owners' `/dashboard/approval-queue`):**
  - Extend `MessengerAiDashboardData` with `agentStats: MessengerAiAgentStat[]` (`assigneeName`, `pendingCount`, `urgentCount`, `checkedLast7dCount`) computed server-side in `getCopilotDashboardData` from `pendingRows` + `messenger_ai_actions` reviewed in the last 7 days (grouping unassigned pending cards under `"Unassigned"`).
  - Render a compact **Per-Sales Agent Summary** strip (`MessengerAiAgentStatsStrip`) on `/dashboard/approval-queue` so Owners can see who is clearing their checks and who has pending/urgent backlog.

- **D10 — English Staff Screens Rule (`docs/BUSINESS_WORKFLOW.md`):**
  - Replace remaining Tagalog staff UI labels (`Tama — Apply`, `Mali`, `+ Gawing Bagong Order`, `Bakit mali?`) with clear English (`Apply Payment` / `Apply`, `Done — AI is right`, `Done — AI is wrong`, `+ Create New Order instead`, `Done — Why was the AI wrong?`). Keep customer-facing `draft_reply` / Save-the-Sale suggestions in warm Taglish.

---

## 3. Exact Database Migration

Create `scripts/migrations/2026-12-04_messenger_ai_sales_tasks_and_urgency.sql`:

```sql
-- Messenger AI Copilot: Sales Check-First Mode & Urgent Pop-up Rollout (2026-12-04)
-- Separates checklist visibility (`show_in_sales_tasks`) from interrupting pop-ups (`show_sales_popup`),
-- and adds `sales_visible_since` so newly enabled categories can start fresh for Sales without dry-run backlog.

alter table public.messenger_ai_action_rules
  add column if not exists show_in_sales_tasks boolean not null default false,
  add column if not exists sales_visible_since timestamptz;

-- Preserve currently live Sales rules (e.g. payment_proof); keep all other rules OFF until owners toggle them.
update public.messenger_ai_action_rules
set show_in_sales_tasks = show_sales_popup
where show_in_sales_tasks = false and show_sales_popup = true;

notify pgrst, 'reload schema';
```

> `messenger_ai_actions` requires **no** schema changes (`status = 'confirmed'` and `verdict = 'correct'` are already allowed by existing check constraints).

---

## 4. Phased File-by-File Implementation Plan

Every source file must stay **under 400 code lines** (`npm run check:lines`).

### Phase 1 — Migration, Types & Urgency Engine

1. **`[NEW]` `scripts/migrations/2026-12-04_messenger_ai_sales_tasks_and_urgency.sql`**
   - Apply live to Supabase and verify `messenger_ai_action_rules` columns and backfill.
2. **`[NEW]` `src/lib/messenger-ai/urgency.ts`** (~110 lines)
   - Export `URGENT_ELIGIBLE_TYPES`, `PHOTO_PACKED_STATUSES` (`['Photo', 'Packed', 'For Shipping']`), `CANCEL_RISK_STATUSES` (`['Picked', 'Photo', 'Packed', 'For Shipping']`), `isActionUrgentEligibleType(actionType)`, `URGENCY_RULE_HINTS`, and `evaluateCopilotUrgency(action: MessengerAiAction): { isUrgent: boolean; priority: number; reason: string | null }`.
   - Implement exact D5 & D6 rules.
   - Helper for target order lookup in `action.openOrdersSnapshot`: match `payload.orderId` (or sole open order if `payload.orderId` is null and `openOrdersSnapshot.length === 1`; for `order_hold_or_reschedule`, also check `withOrderIds`).
3. **`[MODIFY]` `src/types/messenger-ai.types.ts`** (currently 383 raw lines — keep concise and under 400 code lines)
   - Add `showInSalesTasks: boolean;` and `salesVisibleSince: string | null;` to `MessengerAiRule`.
   - Add `export type CopilotCardAudience = 'sales' | 'owner';`.
   - Add `export interface MessengerAiAgentStat { assigneeName: string; pendingCount: number; urgentCount: number; checkedLast7dCount: number; }`.
   - Add `agentStats: MessengerAiAgentStat[];` to `MessengerAiDashboardData`.
   - Export `REJECT_DIALOG_CATEGORIES` filtering out `'already_done'` from `ERROR_CATEGORY_META` (keep `'already_done'` inside `ERROR_CATEGORY_META` for historical Checked labels).
4. **`[NEW]` `scripts/tests/messenger-ai-urgency.test.ts`**
   - Zero-DB, zero-LLM unit tests covering every row of D5 (receiver warning, payment >= 75%, ₱0 payment, cancel picked/packed vs high-conf vs low-conf, new order >= 80% vs < 80%, order edit Photo/Packed/Printed vs Processing/Picked, hold Photo/Packed/Printed vs Processing/Picked, damage >= 80% vs < 80%, and non-urgent types).

### Phase 2 — Backend Services, Prompt & API Routes

5. **`[MODIFY]` `src/lib/services/staff-tasks/task-caller.ts` & `src/lib/services/staff-tasks/staff-task-service.ts`**
   - Add `isSales?: boolean;` to `TaskCaller`.
   - Populate `isSales: staffRoleNames(user).includes('Sales')` in `getTaskCaller()`.
6. **`[MODIFY]` `src/lib/services/messenger-ai/messenger-copilot-queries.ts`**
   - Map `showInSalesTasks: Boolean(r.show_in_sales_tasks)` and `salesVisibleSince: r.sales_visible_since ? String(r.sales_visible_since) : null` in `toRule`.
   - In `getCopilotDashboardData`: query `messenger_ai_actions` reviewed in the last 7 days (`not('verdict', 'is', null)` and `gte('reviewed_at', sevenDaysAgoIso)`) and compute `agentStats` (extract a small pure helper if needed to stay well below 400 lines).
   - Update `fetchVisibleOpenActions(supabase, caller, mode: 'popup' | 'queue')`:
     - Return `[]` immediately if `!caller.isManagement && !caller.isSales`.
     - Select `action_type, show_in_sales_tasks, show_sales_popup, sales_visible_since` from `messenger_ai_action_rules`.
     - Filter candidates **before** the `isActionSuperseded` batch loop:
       - Management in `'queue'` mode sees all pending actions.
       - Sales in `'queue'` mode sees rules where `show_in_sales_tasks === true` and `isMine` (`assigneeIds.length === 0 || assigneeIds.includes(caller.id)`) and (`!rule.salesVisibleSince || a.createdAt >= rule.salesVisibleSince`).
       - In `'popup'` mode: requires `show_in_sales_tasks === true && show_sales_popup === true`, `(!rule.salesVisibleSince || a.createdAt >= rule.salesVisibleSince)` for non-management, `(caller.isManagement || isMine)`, **and** `evaluateCopilotUrgency(a).isUrgent === true`.
     - Sort output using `evaluateCopilotUrgency(a).priority` descending, then `createdAt` descending.
7. **`[MODIFY]` `src/lib/services/messenger-ai/messenger-copilot-service.ts`**
   - Add `checkOnly?: boolean;` to `reviewCopilotAction` input.
   - Server-side guardrail: if `!input.caller.isManagement && action.actionType !== 'payment_proof' && (input.verdict === 'correct' || input.verdict === 'edited') && !input.checkOnly`, throw `CopilotError('Non-payment checks are check-only for Sales. Handle in CRM and tap Done — AI is right or Done — AI is wrong.', 400)`.
   - When `input.verdict === 'correct' && input.checkOnly`:
     - Skip `executeCopilotAction` completely (zero CRM side effects).
     - Set `nextStatus = 'confirmed'`, `finalPayload = null`, `appliedSummary = 'Checked & done by staff (AI correct)'`.
     - Keep the 2-minute atomic claim lock and `recordReviewLearning(..., verdict: 'correct')`.
8. **`[MODIFY]` `src/lib/services/messenger-ai/messenger-learning-service.ts`**
   - Update `updateCopilotRule` to accept `showInSalesTasks?: boolean` and `salesVisibleSince?: string | null`:
     - If `typeof input.showInSalesTasks === 'boolean'`, set `patch.show_in_sales_tasks = input.showInSalesTasks`; if `false`, also set `patch.show_sales_popup = false`.
     - If `input.showSalesPopup === true`, also set `patch.show_in_sales_tasks = true`.
     - If `'salesVisibleSince' in input`, set `patch.sales_visible_since = input.salesVisibleSince ?? null`.
9. **`[MODIFY]` `src/lib/services/messenger-ai/messenger-ai-analyzer.ts`**
   - In `buildAnalyzerPrompt` (Rules 7 & 8), add specific instruction for `order_cancel`: write a warm, empathetic, no-pressure Taglish **save-the-sale** `draft_reply` tailored to the customer's reason (e.g., offer Ship Hold until payday, Lay-away/Hulugan option, or variant/item swap), while keeping Rule 8's promise/honorific guardrails.
10. **`[MODIFY]` `src/lib/services/messenger-ai/messenger-card-helpers.ts`**
    - Update `assertCanShipTo` hint wording from `Already handled` to `Done — AI is right / Done — AI is wrong`.
11. **`[MODIFY]` `src/app/api/messenger-ai/review/route.ts` & `src/app/api/messenger-ai/rules/route.ts`**
    - Pass `checkOnly: Boolean(body.checkOnly)` into `reviewCopilotAction`.
    - Pass `showInSalesTasks` and `salesVisibleSince` into `updateCopilotRule`.

### Phase 3 — Hooks & Card / Dialog Components

12. **`[MODIFY]` `src/hooks/useMessengerAiActions.ts`** (currently 363 raw lines — keep under 400 code lines)
    - Add `checkOnly?: boolean;` to `ReviewActionInput`.
    - Add `enabled = true` parameter to `useMessengerAiPopup(enabled = true)` so Inventory-only users never poll `/api/messenger-ai?view=popup`.
13. **`[NEW]` `src/components/dashboard/messenger-ai/messenger-ai-card-actions.tsx`**
    - Extract helper subcomponents so `messenger-ai-action-card.tsx` stays well under 400 lines:
      - `CheckOnlyOrderLinks`: read-only list of `openOrdersSnapshot` linking each order to `/dashboard/orders/${o.id}` (`#SHORTID • paymentMethod • status • Bal ₱X` + items).
      - `CancelSalvageReplyBox`: shown for `audience === 'sales' && action.actionType === 'order_cancel' && action.draftReply`, titled **`Suggested Reply — Try to Save the Sale`** with a 1-tap **`Copy Reply`** button.
      - `MessengerAiCardButtons`:
        - Check-only mode (`audience === 'sales' && action.actionType !== 'payment_proof'`): 2 buttons — **`Done — AI is right`** and **`Done — AI is wrong`**.
        - Payment proof / Owner mode: **`Apply Payment`** (or **`Apply`**), **`Edit`**, **`Done — AI is right`**, and **`Done — AI is wrong`** (or **`Undo / Wrong`** if `auto_applied_pending_check`).
14. **`[MODIFY]` `src/components/dashboard/messenger-ai/messenger-ai-action-card.tsx`**
    - Add `audience?: CopilotCardAudience` (default `'sales'`) and `onMarkDoneRight: () => void`.
    - Render `Urgent · <reason>` badge in header when `evaluateCopilotUrgency(action).isUrgent`.
    - In check-only mode: show `Check Only` chip and `AI Spotted — Please Check` section header; render `<CheckOnlyOrderLinks />` instead of radio buttons; keep radio switcher for `payment_proof` and `audience === 'owner'`.
    - Replace `+ Gawing Bagong Order (Create New Order instead)` with `+ Create New Order instead`.
    - Hide `Draft Reply` when `audience === 'sales'` (rendering `<CancelSalvageReplyBox />` instead when `action.actionType === 'order_cancel'`). Keep full `Draft Reply` for `audience === 'owner'`.
    - Replace inline button row + `MessengerAiHandledButton` with `<MessengerAiCardButtons />`.
15. **`[MODIFY]` `src/components/dashboard/messenger-ai/messenger-ai-reject-dialog.tsx` & `messenger-ai-edit-dialog.tsx`**
    - English copy: Title **`Done — Why was the AI wrong?`**, Description **`Pick one reason so the AI learns and stops repeating this mistake.`**, Button **`Mark Wrong & Save Lesson`**.
    - Render `REJECT_DIALOG_CATEGORIES` (excluding `already_done`).
    - Update `messenger-ai-edit-dialog.tsx` ₱0-balance hint to reference **`Done — AI is right`**.
16. **`[MODIFY]` `src/components/dashboard/messenger-ai/messenger-ai-queue-panel.tsx`**
    - Accept `audience?: CopilotCardAudience` (default `'sales'`).
    - Add **`Urgent`** filter chip (`counts.urgent`, highlighted when > 0) and sort using `evaluateCopilotUrgency(a).priority`.
    - Add `handleMarkDoneRight(action)` calling `onReview({ actionId: action.id, verdict: 'correct', checkOnly: true })` with toast `"Marked done — AI graded correct"`.
    - Only attach `copyReplyToastAction` and Business Suite description when `audience === 'owner'`.

### Phase 4 — Sales & Owner Pages, Pop-up & Accountability Strip

17. **`[NEW]` `src/components/dashboard/messenger-ai/tasks-ai-checks-section.tsx`**
    - Compact, collapsible **`Messenger Checks (N)`** card for `/dashboard/tasks` (Sales only), reading `useMessengerAiQueue(true)`.
    - Shows urgent & payment count pills, up to **3** top-priority `MessengerAiActionCard`s (`audience="sales"`) inline with `MessengerAiEditDialog` & `MessengerAiRejectDialog`, plus **`Open all N in AI Checks →`** (`/dashboard?tab=ai-checks`).
18. **`[MODIFY]` `src/app/dashboard/tasks/page.tsx`**
    - Derive `isSales` from `userProfile?.roles` (`Sales`, not `Owner`/`Admin`).
    - Render `<TasksAiChecksSection />` above `"For you"` when `isSales && !isManagement`.
19. **`[MODIFY]` `src/components/dashboard/messenger-ai/dashboard-ai-checks-tab.tsx`**
    - Pass `audience="sales"` to `MessengerAiQueuePanel`.
    - Update subtitle to clean English without `Copy Reply` mention.
20. **`[MODIFY]` `src/components/dashboard/messenger-ai/messenger-ai-check-popup.tsx`**
    - Set `MAX_POPUP_CARDS = 10`.
    - Gate polling via `useUserProfile()`: `useMessengerAiPopup(Boolean(isSales || isManagement))`.
    - Suppress pop-up on `/dashboard/tasks`, `/dashboard?tab=ai-checks`, and `/dashboard/approval-queue`.
    - Update title to **`Urgent Messenger Check (N)`** and description to clean English (no `Copy reply` toast).
    - Pass `audience="sales"` and `onMarkDoneRight`.
21. **`[MODIFY]` `src/components/dashboard/messenger-ai/ai-checks-nav-badge.tsx`**
    - Show `bg-rose-600` when any queued check has `evaluateCopilotUrgency(a).isUrgent`, `bg-emerald-600` for payment proof, `bg-blue-600` otherwise.
22. **`[NEW]` `src/components/dashboard/messenger-ai/messenger-ai-agent-stats-strip.tsx`**
    - Compact responsive strip for Owners on `/dashboard/approval-queue` displaying each Sales agent's `Pending now`, `Urgent now`, and `Checked (7d)` counts.
23. **`[MODIFY]` `src/app/dashboard/approval-queue/page.tsx` & `src/components/dashboard/messenger-ai/messenger-ai-accuracy-panel.tsx`**
    - Pass `audience="owner"` to `MessengerAiQueuePanel` (keeps `Draft Reply` visible for Owners).
    - Mount `<MessengerAiAgentStatsStrip stats={data.agentStats} />` on `/dashboard/approval-queue`.
    - On `messenger-ai-accuracy-panel.tsx`, render separate **`Show to Sales`** and **`Urgent Pop-up`** toggles per rule:
      - When toggling `Show to Sales` from `OFF → ON`, prompt with `window.confirm("Start fresh from now? Click OK to hide older dry-run checks from Sales (recommended), or Cancel to show existing pending checks too.")` and pass `salesVisibleSince: startFresh ? new Date().toISOString() : null`.
      - Disable `Urgent Pop-up` (labeled `"Checklist only"`) for non-urgent-eligible rules (`bus_shipping_request`, `waiting_prompt_reply`, `payment_promise`, `delivery_or_order_note`).
      - Display `URGENCY_RULE_HINTS[rule.actionType]` under each rule.

### Phase 5 — Documentation

24. **`[MODIFY]` `docs/BUSINESS_WORKFLOW.md` & `docs/PROGRESS.md`**
    - Document the Sales Check-First mode (`Done — AI is right` / `Done — AI is wrong`, Payment-only Apply/Edit, Draft Reply hidden except `order_cancel` Save-the-Sale, `Show to Sales` vs `Urgent Pop-up`, and urgency rules) in `docs/BUSINESS_WORKFLOW.md`.
    - Move the task to `"Done recently"` in `docs/PROGRESS.md` with date and commit hash.

---

## 5. Edge Cases & Pitfalls to Watch

1. **Batch superseder performance:** In `fetchVisibleOpenActions`, apply the role, `show_in_sales_tasks`, `show_sales_popup`, `sales_visible_since`, and `evaluateCopilotUrgency` filters **before** running the `isActionSuperseded` batch loop so hidden backlog rows do not waste DB queries.
2. **Shared `order_edit_items` rule:** Both New Orders (`createNewOrder: true`) and Order Edits (`createNewOrder: false`) share `action_type = 'order_edit_items'`. `evaluateCopilotUrgency` must branch on `payload.createNewOrder` and inspect `action.openOrdersSnapshot` for edits.
3. **Null `orderId` on single-order customers:** If `payload.orderId` is null on `order_cancel` or `order_hold_or_reschedule` and `openOrdersSnapshot` has 1 order, inspect that order's status; for `order_hold_or_reschedule`, also inspect any orders in `withOrderIds`.
4. **Historical `auto_superseded` compatibility:** Removing `MessengerAiHandledButton` from live cards must **not** remove `closeCardAsHandled` (`messenger-card-helpers.ts`), `handledReason` handling in `/api/messenger-ai/review/route.ts`, or `recentHandled` in `MessengerAiCheckedPanel`.
5. **Check-only safety:** `checkOnly: true` must **never** call `executeCopilotAction`, yet **must** keep the 2-minute atomic claim lock and call `recordReviewLearning` so accuracy & product aliases still update.
6. **400-line ceiling (`npm run check:lines`):** `src/types/messenger-ai.types.ts` (383 raw lines) and `src/hooks/useMessengerAiActions.ts` (363 raw lines) are close to 400 lines. Keep edits lean and extract new UI/helpers (`urgency.ts`, `messenger-ai-card-actions.tsx`, `tasks-ai-checks-section.tsx`, `messenger-ai-agent-stats-strip.tsx`) into dedicated files.
7. **Mobile-first layout (iPhone & Huawei):** With `MAX_POPUP_CARDS = 10`, keep `w-[calc(100vw-1.5rem)]`, `max-h-[85dvh]`, `overflow-y-auto overflow-x-hidden`, `grid-cols-1`, `min-w-0`, and `break-words` on dialogs and cards.

---

## 6. Verification Plan

1. **Unit Tests (0 DB / 0 LLM):**
   - `npx tsx scripts/tests/messenger-ai-urgency.test.ts` — all urgency assertions pass.
2. **Build & Code Quality Gates:**
   - `npm run check:lines` — **0** files over 400 code lines.
   - `npm run typecheck` — **0** TypeScript errors.
   - `npm run build` — Next.js production build exits **0**.
3. **Live DB Verification:**
   - Verify `select action_type, enabled, show_in_sales_tasks, show_sales_popup, sales_visible_since from messenger_ai_action_rules order by phase, action_type;` shows `payment_proof` with `show_in_sales_tasks = true` and the other 8 rules with `false`.
4. **Manual End-to-End Verification:**
   - **Owner (`/dashboard/approval-queue`):** `Draft Reply` visible; Per-Sales Agent strip renders; `Show to Sales` ("Start fresh from now?" prompt) & `Urgent Pop-up` toggles work; `Done — AI is right` grades `correct` with zero CRM mutation; `Done — AI is wrong` saves lesson without `I already did it`.
   - **Sales (`/dashboard/tasks`, `/dashboard?tab=ai-checks`, Urgent Pop-up):** `Draft Reply` hidden on non-cancel cards; `order_cancel` shows **`Suggested Reply — Try to Save the Sale`**; non-payment cards are check-only with clickable order links; `payment_proof` keeps `Apply Payment` + `Edit` + `Done — AI is right` + `Done — AI is wrong`; Urgent Pop-up shows up to 10 urgent cards and stays hidden on `/dashboard/tasks` and `/dashboard?tab=ai-checks`.
   - **Inventory-only role:** Receives zero Messenger AI pop-ups and polls zero Messenger AI endpoints.
