# Chatbot soft handover: keep answering while one question waits

Handover from Claude to Antigravity, 2026-12-18. Owner: Keneth. Status: not started.

Read first: `docs/BUSINESS_WORKFLOW.md` → "Sales AI Transition" (the bot-first goal and the
hand-back rules), and "Wais na Nanay Buying Assistant" (persona, escalation, Auto-Send rules).

## The goal (owner, 2026-12-17)

**Bot first.** The sales chatbot carries most conversations; a sales agent steps in only when the
bot can't handle something. The owner's reply rules:

1. The bot answers what it knows. What it doesn't know, it says so and passes to the customer's
   agent / the sales team.
2. If the customer then asks something else the bot knows, it answers, and (when needed) mentions
   that the earlier question is still with the team.
3. When it does something (passes a request on, stages an order or payment for checking), it tells
   the customer what it did, for assurance.

## What is already built (do not rebuild)

- **Hand-back** (`4901ec6`, live 2026-12-17). After an agent replies, the handoff card asks
  **Bot can continue / I'll keep this chat**; with no tap the bot takes the chat back once a customer
  message waits 30 minutes (not on complaint / refund / cancel / payment cards).
  Code: `src/lib/services/chatbot/chatbot-handback.ts`,
  `src/lib/services/messenger-ai/escalation-card-state.ts`,
  `src/components/dashboard/messenger-ai/escalation-handback-buttons.tsx`.
  Tests: `scripts/tests/chatbot-handback.test.ts`.
- **Human pause** anchored to the agent's last reply, expiring after `human_pause_hours`
  (`computeActiveHumanPause` in `meta-thread-state.ts`).
- **Escalation handoff** (`chatbot-escalation-handoff.ts`, `dispatchEscalationHandoff`): when
  Master Auto-Send is ON and the bot escalates, it sends a holding reply, stages one
  `chatbot_escalation` card (deduped for 12 h), records `chat_handover_watch`, optional Telegram.

## The gaps this phase closes

Found by reading the code on 2026-12-18:

1. **One unknown question silences the whole chat for 12 hours.** `dispatchEscalationHandoff`
   writes `chatbot_sessions.paused_until = now + human_pause_hours` on every escalation. Until an
   agent replies, the bot answers nothing else in that chat, not even an easy FAQ two minutes later.
2. **The partial answer is thrown away.** The persona prompt (rule "Escalating does NOT mean an
   empty reply") makes the draft answer every part it can and say the team will confirm the rest.
   But on escalation the bot sends the fixed `escalationHandoffMessage` ("Sandali lang po,
   ipinasa ko na po…") instead of that draft (only the photo guard sends the draft). So the customer
   gets nothing they asked for.
3. **Nothing remembers what is waiting.** There is no record of which question went to the team,
   so the bot can't avoid answering it, can't avoid repeating the holding reply on "update po?",
   and can't mention it later.
4. **The bot never says what it did.** When `handleChatbotCopilotHandoff`
   (`messenger-chatbot-bridge.ts`) stages a Copilot card (`staged_direct` / `staged_via_analyzer`
   with `stagedActionType`), the customer isn't told.
5. `customer_questions` is already in the reply JSON the prompt asks for (persona prompt rule about
   answering every question), but the reply engine never parses it. It is the natural place to get
   "which question can't be answered".

## Design

### A. Hard vs soft escalation (deterministic, no AI)

- **Hard**: complaints, damage, refunds, payment disputes / receipts, cancellations, angry
  customers, Community Standards transfers. Use the existing `isSensitiveEscalationReason()` and the
  sensitive card types in `chatbot-handback.ts` (extend them there, one list), plus: the Copilot
  handoff staged `damage_or_complaint`, `order_cancel` or `payment_proof` in the same scan.
  **Behaviour: unchanged** (pause, holding reply, card). An agent must handle these.
- **Soft**: everything else (unknown spec, product not found, unclear photo, a draft-only topic).
  **Behaviour: do not pause the session.** Record the pending question (B) and keep answering.

### B. Pending questions on the session

New column `chatbot_sessions.pending_handoff_json jsonb` (migration
`scripts/migrations/2026-12-18_chatbot_pending_handoff.sql`; run it live before deploying code
that reads it). Shape (put the type in `src/types/chatbot.types.ts`):

```ts
interface PendingHandoff {
  items: Array<{ question: string; reason: string; passedAt: string }>; // short, customer's words
  cardId: string | null;          // the open chatbot_escalation card
  holdingSentAt: string | null;   // when the customer was told it went to the team
  reassuredAt: string | null;     // last "still with the team" mention (at most once per item set)
}
```

- **Set / extend** when a soft escalation happens: add the unanswerable question(s) (from
  `customer_questions` plus `escalation_reason`), keep the existing card (dedupe already returns
  it) and add the new question to the card's excerpt / reasoning so the agent sees all of them.
- **Clear** when any real agent reply arrives after `passedAt` (same detection as
  `latestAgentReplyAt` in `escalation-card-state.ts`), when the agent taps Bot can continue /
  Keep (`applyAgentHandBackChoice`), or after 24 h.
- Keep the rules (set, extend, clear, "is this a nudge") as **pure functions** in a new small file
  (e.g. `chatbot-pending-handoff.ts`) so they are unit-tested without a DB.

### C. What the bot sends on a soft escalation

- If the topic's rule is `auto_send` and confidence ≥ its minimum: send the **draft** (it already
  answers what it can) and make sure it ends with one hand-off line for the open part. Add the line
  in code if the draft lacks one; never let the LLM decide whether the customer is told.
- Otherwise (draft-only topic or low confidence): the fixed holding message, as today.
- Only one holding message per pending set (`holdingSentAt`). A second unknown question while one
  is pending gets a short "Ipapasa ko rin po ito sa team" line, not the full holding message again.
- All existing guards stay on the sent text: photo guard, `withoutUrgency`, no promises
  (persona rule 8), no internal words (Copilot, inventory, system, AI agent).

### D. While questions are pending

- Pass a `PENDING WITH THE SALES TEAM` block to the prompt (questions + time passed). Rules for
  the model: don't answer those, don't ask again, answer everything else as usual.
- Add `about_pending: boolean` to the reply JSON: the new message only nudges about a pending item
  ("update po?", "nandyan na ba si sales?", "hello??").
- **Nudge**: first time → one short, warm reassurance (code template, Taglish) and set
  `reassuredAt`; after that → send nothing (the card and the existing 2-shift-hour handover
  alert already chase the agent). Never re-escalate the same item, never send the holding message
  again.
- **Other question the bot can answer**: answer it. Add "Yung tungkol po sa <item> ay hinihintay
  pa namin sa sales team" only if `reassuredAt` is empty or older than ~2 hours (owner: "if
  needed"), then set `reassuredAt`.
- **Angry / sensitive follow-up** (classifier says hard): switch to the hard path (pause).

### E. Saying what it did (assurance lines)

Built **only from code results**, never written freely by the model. One map from result to a
Taglish line, appended to the message actually sent:

| Result in code | Line (draft wording, owner to approve) |
| --- | --- |
| soft escalation recorded / card staged | "Naipasa ko na po sa aming sales team ang tanong ninyo tungkol sa {item}." |
| Copilot staged `payment_proof` | "Natanggap ko po ang screenshot. Iche-check po ito ng team bago ma-confirm." |
| Copilot staged `order_create` / `order_edit_items` | "Naipasa ko na po sa team ang order ninyo; sila po ang magko-confirm." |
| Copilot staged `order_hold_or_reschedule` | "Naipasa ko na po sa team ang request ninyo sa delivery date." |
| Copilot staged `order_cancel` | hard path: no assurance beyond the holding message |

- Never say done / processed / confirmed / cancelled / payment received (owners still verify
  payments against the GCash statement; Sales still approve cards).
- No staff names (the agent may be off shift): "sales team" / "team".
- If nothing is sent (Shadow Mode / draft-only), save the line with the draft in `chatbot_replies`
  so it shows in the simulator and Live Chat drafts.

## Files (expected)

- `src/lib/services/chatbot/chatbot-escalation-handoff.ts` (355 lines): soft vs hard split,
  no pause on soft, which text to send. Put new logic in new helper files.
- `src/lib/services/chatbot/chatbot-burst-worker.ts`: **at the 400-line limit**
  (`npm run check:lines`). Any change there must move code out first.
- `src/lib/services/chatbot/chatbot-reply-engine.ts` (403 raw lines): parse `customer_questions`
  and `about_pending`; same size warning.
- `src/lib/services/chatbot/chatbot-persona-prompt.ts`: pending block and rules.
- `src/lib/services/chatbot/chatbot-handback.ts`: reuse / extend the sensitive lists; clear pending
  on hand-back.
- `src/lib/services/messenger-ai/messenger-chatbot-bridge.ts`: already returns `stagedActionType`;
  use it for assurance lines.
- New: `chatbot-pending-handoff.ts`, `chatbot-assurance-lines.ts`, migration, tests.

## Tests

- New `scripts/tests/chatbot-soft-handover.test.ts` (no DB, no network, no LLM): hard vs soft
  classification; pending set / extend / clear; nudge → one reassurance then silence; second unknown
  doesn't resend the holding message; assurance line per staged type; no "done/confirmed" wording;
  hard follow-up switches to pause.
- Keep passing: `chatbot-handback.test.ts`, `chatbot-escalation-handoff.test.ts`,
  `pancake-integration.test.ts`, `chatbot-photo-accuracy.test.ts`, `npm run typecheck`,
  `npm run check:lines`.
- Replay: at most 10-20 real chats while iterating (AGENTS.md cost rules: Colab for bigger runs).
  Pick chats where a customer asked something the bot can't answer and then asked something else.

## Safety and rollout

- Master Auto-Send is **off** today, so customers see nothing new until the owner turns it on.
  Build it so Shadow Mode shows exactly what would have been sent (draft + assurance line +
  pending block) for owner review in `/dashboard/simulator`.
- Prerequisite the owner still has to decide (not part of this build): which topics may auto-send.
  All 6 topics are draft-only; with Auto-Send on, every handed-over chat would get only holding
  messages (see BUSINESS_WORKFLOW "Draft-only topics + Auto-Send").
- Deploy order: run the migration live, then push code.
- Update `docs/PROGRESS.md` (In progress → Done with hash) and the "Handing the chat back to the bot"
  bullet in BUSINESS_WORKFLOW.md ("Still not built: …") when done.

## Open questions for the owner

1. Wording of the hand-off, reassurance and assurance lines (drafts above).
2. How often to remind about a pending question (draft: once, again only after ~2 hours).
3. Is 24 hours right for forgetting a pending question nobody answered?
