# Chatbot Answer Checker: check each reply before it is sent

Handover from Claude to Antigravity, 2026-12-18. Owner: Keneth. Status: not started.

Read first: `docs/BUSINESS_WORKFLOW.md` → "Wais na Nanay Buying Assistant & Tier-2 Inquiry Chatbot",
"Sales AI Transition" (bot-first goal, soft handover), and "Messenger AI Sales Copilot" → "Card Guard"
(the same two-layer idea, built for Copilot cards on 2026-12-05).

## The goal (owner, 2026-12-18)

Before the sales chatbot sends a reply to a customer, a **second check** decides whether the answer
is correct. A wrong price, a wrong policy, or a promise we can't keep must not reach the customer.
The owner asked about cost: the check must stay small (no doubling of the AI bill).

## What exists today (do not rebuild)

Checked in the code on 2026-12-18:

| Check | Where | What it does |
|---|---|---|
| Self-rated confidence | `chatbot-reply-engine.ts` (`confidence` from the model's JSON) | Below the topic's `min_confidence` (`chatbot_topic_rules`, default 0.85) → escalate. **The same AI that wrote the reply grades itself**, so a confident wrong answer passes. |
| Topic mode | `chatbot_topic_rules.mode` | `draft_only` topics are never sent by the bot. All 6 topics were `draft_only` on 2026-12-12. |
| Photo guard | `chatbot-photo-guard.ts` (`applyUnverifiedPhotoGuard`) | No price quote on a customer photo that wasn't matched to a product. |
| Text guards | `chatbot-text-guards.ts` (`sanitizeCustomerFacingText`) | Removes urgency, markdown, internal words. Wording only, not facts. |
| Human check | `chatbot-auto-dispatch.ts` (`maybeDispatchAutoReply`, `hasHumanInterventionDuringGeneration`) | Doesn't send if an agent replied meanwhile. |
| Master Auto-Send | `chatbot_settings.auto_send_enabled` | Off = shadow mode, nothing is sent. |
| After-the-fact scoring | shadow drafts paired with sales' real reply; `scripts/chatbot-replay-test.ts` | Measures accuracy, but only after the fact. |

**The gap:** nothing compares the draft's facts (prices, policy numbers, stock, promises) with the
catalog and FAQs before sending. Copilot has this (`src/lib/services/messenger-ai/copilot-card-checker.ts`,
`src/lib/messenger-ai/card-guard-rules.ts`); the chatbot doesn't. Reuse that pattern.

## Where replies leave the bot (the send paths)

All in `src/lib/services/chatbot/`:

1. `chatbot-burst-worker.ts` → `generateChatbotReply` (line ~278) → `maybeAppendSignedShopLink` →
   `dispatchBurstReplyAndHandoff` (line ~327, in `chatbot-burst-dispatch.ts`).
2. In `chatbot-burst-dispatch.ts` the draft text can be sent in two places:
   - **Normal answer** (section "3. Normal answer"): `maybeDispatchAutoReply(... text: finalText)`.
   - **Soft escalation that sends the draft**: `pickSoftEscalationMessage` in `chatbot-assurance-lines.ts`
     returns `sentDraft: true` when `canSendDraft` (auto_send topic, confidence ≥ min, not aiFailed); then
     `dispatchEscalationHandoff(... overrideMessage: softMsg.text, sentDraft)` sends the draft + a
     hand-off line.
   - Hard escalations, holding messages, reassurance lines and assurance lines are **fixed text built in
     code**: they don't need checking.
3. Out of scope for this phase (note them, don't change them): 24h follow-ups
   (`chat-followup-sender.ts`), comment replies (`chatbot-comment-dispatch.ts`), web-order messages
   (`chatbot-shop-verifier.ts`, `shop-order-*`). Follow-ups can get the same checker in a later phase.

## Design

### Layer 1: rule checks (no AI, free)

New pure module `src/lib/services/chatbot/chatbot-answer-rules.ts` (no Supabase, no fetch, unit-testable).
Input: the draft text, `ctx.matchedProducts`, `ctx.matchedFaqs`, `ctx.customer`, the customer's new
messages (text). Output: `{ problems: AnswerProblem[] }`, each with `code`, `detail` (English, short),
`severity: 'hold' | 'warn'`.

| Code | Rule | Severity |
|---|---|---|
| `price_not_in_catalog` | Every peso amount in the draft (`₱1,640`, `P1640`, `Php 1,640`, `1,640 pesos`) must match, within ±₱1, an **allowed amount**: each matched product's `effectivePrice`, `sellingPrice`, `installmentPrice`, `newPrice`; those × quantity 2–10; lay-away down payment = 20% of `effectivePrice` (allow ±₱5 for rounding); installment down = 50% of `installmentPrice`; installment monthly = (installmentPrice − down) / 3 (±₱5); amounts in `matchedFaqs` answers; recommended-pick prices that are also catalog prices; amounts the customer wrote themselves (their budget). Anything else = problem. | hold |
| `policy_number` | Lay-away down must be **20%**; installment down **half / 50%**, **3 months**; warranty **7 days replacement**. A draft that says lay-away with another % (e.g. 50%), installment with another month count or down %, or another warranty length = problem. Source of truth: the FAQs in `chatbot-knowledge-service.ts` (lay-away ~line 223, installment ~line 250, warranty ~line 243). Keep the constants in one place and say so in a comment. | hold |
| `promise` | The bot must never say: a payment was received / verified / confirmed ("na-receive na po namin ang bayad", "verified na po", "pasok na po ang bayad"); an order is confirmed, booked or shipped ("confirmed na po ang order", "naka-book na po", "na-ship na po"); a refund or a discount / tawad / free shipping not in a FAQ; a delivery date ("darating po bukas"). The assurance lines in `chatbot-assurance-lines.ts` are worded to avoid these on purpose ("ipapa-check po", never "done"); don't flag them (run the rules on `generated.draftReply`, not on the text after assurance lines are appended). | hold |
| `stopped_item_offered` | A matched product with supplier flag **Stop selling** and shelf 0, or **Out at supplier: wait**, and the draft offers it as available ("available po", "meron po", "may stock po", "pwede po i-order") with its name or price. | hold |
| `overdue_layaway_pitch` | `ctx.customer?.hasOverdueLayaway` and the draft quotes a price or recommends a product (persona rule: payment follow-up only, never a pitch). | hold |
| `no_question_answered` | `generated.customerQuestions` is non-empty and the draft only says the team will check, with nothing else (a pure hand-off where the bot should answer). | warn |

Write unit tests in `scripts/tests/chatbot-answer-rules.test.ts` (same style as
`scripts/tests/chatbot-soft-handover.test.ts`) with real-looking Taglish drafts: correct prices,
rounded lay-away amounts, a wrong price, "50% down sa lay-away", "na-receive na po namin", an overdue
customer, and a plain "Salamat po!" that must pass.

### Layer 2: AI checker (one short Gemini call)

New module `src/lib/services/chatbot/chatbot-answer-checker.ts`, modelled on
`copilot-card-checker.ts`.

- **Model:** `process.env.GEMINI_MODEL || 'gemini-2.5-flash'`, `thinkingBudget: 0`,
  `temperature: 0`, `maxOutputTokens: 300`, `responseMimeType: 'application/json'`, 8 s timeout.
- **Input (keep it small, about 1.5–2k tokens):**
  - the customer's new (unanswered) messages,
  - the last ~10 lines of the thread with speaker tags (reuse the tagging from `meta-thread-state.ts`),
  - the draft (`generated.draftReply`, before assurance lines),
  - a facts block: each matched product (name, variant, price, installment price, shelf, supplier
    flag), the matched FAQ answers, and the store policy constants from Layer 1.
  - **Not** the 29 KB persona prompt, not past answers, not images.
- **Asks:** does every fact in the draft (price, size, color, specs, stock, delivery time, policy)
  appear in the facts block or the chat? Is it the product/variant the customer asked about? Does it
  answer every question in the customer's new messages? Does it promise anything the bot can't?
- **Output JSON:** `{ "verdict": "ok" | "fix" | "hold", "problems": [{ "code": "...", "detail": "..." }] }`.
  Codes: `unsupported_fact`, `wrong_product`, `missed_question`, `promise`, `contradicts_chat`, `other`.
  `fix` = small issue (style, a missed minor question), `hold` = a wrong fact or promise.
- **When it runs (cost control):**
  - Not when Layer 1 already found a `hold` problem (the answer is already blocked).
  - Not when the draft has no facts: no digit, no peso sign, no matched product name, under ~120
    characters (e.g. "Salamat po! Ingat po."). Record `source = 'rules_only'`.
  - Not on fixed-text paths (holding, reassurance, assurance-only).
  - Daily cap `answer_checker_daily_cap` (default 300, same as the shadow draft cap); past it, rules only.
- **Errors:** if Gemini fails or times out, record `verdict = null, source = 'ai_error'` and decide on
  Layer 1 alone. (The reply itself came from Gemini seconds earlier, so long outages already stop replies.)
- **Log tokens:** save `usageMetadata.promptTokenCount` and `candidatesTokenCount` so the owner sees the
  real cost (he asked; the estimate was +15–25% of chatbot AI cost, about ₱0.05 per check).

### Wiring it in

1. In `chatbot-burst-worker.ts`, right after `maybeAppendSignedShopLink` and before
   `dispatchBurstReplyAndHandoff`, call `checkChatbotAnswer(...)` (one function that runs Layer 1, then
   Layer 2 when needed). Skip it when `generated.aiFailed` or `generated.photoDraftReplaced` (fixed text).
2. Add to `GeneratedChatbotReply` (or pass alongside it): `answerCheck: { verdict, problems, source,
   tokensIn, tokensOut } | null` and `checkerBlocked: boolean`.
3. `checkerBlocked = (mode === 'enforce') && (any rule problem with severity 'hold' || AI verdict === 'hold')`.
4. In `chatbot-burst-dispatch.ts`:
   - When `checkerBlocked`, treat the reply as a **soft escalation** (never hard: the customer did
     nothing wrong): add it to `needsEscalation`, use the checker problems as `escalationReason`
     (prefix "Answer checker: "), so the agent's card shows why.
   - `pickSoftEscalationMessage` must **not** send the draft when `checkerBlocked` (add a param; make
     `canSendDraft` false). The customer gets the holding / "ipapasa ko po" line, the agent gets the
     card with the bot's draft and the problems, and the pending question is recorded as today.
   - The normal path's `maybeDispatchAutoReply` must not run when `checkerBlocked`.
5. Save the result on the `chatbot_replies` row (`insertBurstReplyRow` in `chatbot-escalation-card.ts`).
6. Shadow mode: everything runs and is saved, nothing changes what is sent.

### Database (migration `scripts/migrations/2026-12-19_chatbot_answer_checker.sql`)

```sql
alter table public.chatbot_replies
  add column if not exists checker_verdict text,          -- 'ok' | 'fix' | 'hold' | null
  add column if not exists checker_problems jsonb,        -- [{code, detail, severity, layer}]
  add column if not exists checker_source text,           -- 'rules_only' | 'rules+ai' | 'ai_error' | 'skipped'
  add column if not exists checker_blocked boolean not null default false,
  add column if not exists checker_tokens_in integer,
  add column if not exists checker_tokens_out integer;

alter table public.chatbot_settings
  add column if not exists answer_checker_mode text not null default 'shadow'
    check (answer_checker_mode in ('off', 'shadow', 'enforce')),
  add column if not exists answer_checker_daily_cap integer not null default 300;
```

Check the live table definitions first (`chatbot_replies`, `chatbot_settings`) and apply with the
Management API like other migrations. Add the fields to `ChatbotSettings` in `src/types/` and to
`chatbot-settings-service.ts` (read + patch, same as `escalate_draft_only_topics`).

### Screens

- **Settings** (`src/components/dashboard/chatbot/escalation-handoff-settings-card.tsx`, or a small new
  card next to it on `/dashboard/simulator`, Owner only): **Answer Checker: Off / Shadow (label only) /
  On (block wrong answers)**, with one line under it: "On: a reply the checker flags is not sent; the
  customer gets the holding reply and the agent gets the draft with the reason."
- **Shadow Queue** (`ChatbotShadowQueuePanel.tsx`) and the Live Chat draft banner
  (`ChatbotDraftBanner.tsx`): a small label on each draft: **Checker: OK** (green) / **Checker: please
  check** (amber, `fix`) / **Checker: would block** (red, `hold`), with the problems on tap.
- **Accuracy line** on `/dashboard/simulator`: last 7 days: drafts checked, held, fixed, AI calls,
  tokens in/out and estimated cost (₱, at the Flash price; keep the rate in one constant).
- Screens in English (owner rule).

### Measuring it before switching to On

Extend `scripts/chatbot-replay-test.ts` (or add `scripts/chatbot-checker-replay.ts`) to run the checker
on every replayed draft and compare with the grader's "OK to send":

- **Catch rate:** of drafts the grader says are not OK to send because of a wrong fact/price/promise,
  how many the checker holds. Target ≥ 70%.
- **False holds:** of drafts the grader says are OK to send, how many the checker holds. Target ≤ 10%
  (every false hold makes a customer wait for an agent).
- Report token totals (cost).

Reports contain real customer chats: keep them local (`scripts/reports/` is for local only; the repo is
public). Write the numbers only (no chat text) into the handover/PROGRESS when done.

## Owner decisions

Decided by the owner (2026-12-18): build the checker; keep the cost low.

Defaults chosen for him (change only if he says so):
- Starts in **Shadow**: it labels drafts, blocks nothing. The owner switches it to On after the replay
  numbers meet the targets above.
- A held reply becomes a **soft** hand-off (holding reply + agent card), never a silent drop.
- On an AI error the rules alone decide.

Open (ask the owner when reporting results, don't block on them):
- Should `fix` (minor) replies also be held when On, or only `hold`? Default: only `hold`.
- Extend the checker to 24h follow-ups (Touch 1/2/3) next?

## Done means

- Layer 1 + Layer 2 + wiring + migration + settings + labels built, `npm run typecheck` clean, unit
  tests pass, existing chatbot tests still pass (`chatbot-soft-handover`, `chatbot-escalation-handoff`,
  `chatbot-handback`, `chatbot-copilot-handoff`, `chatbot-photo-accuracy`).
- Mode on live = **shadow**. Nothing sent to customers changes.
- Replay numbers (catch rate, false holds, tokens per check) written in PROGRESS.md "Done recently".
- `docs/BUSINESS_WORKFLOW.md`: a short "Answer Checker" bullet under the Wais na Nanay section.
