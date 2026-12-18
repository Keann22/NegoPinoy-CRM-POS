# Prompt: build the "Chatbot Answer Checker"

Copy everything inside the box into Antigravity, started in this repo
(`NegoPinoy CRM POS`, branch `main`).

---

```text
You are working on NegoPinoy CRM POS, a Next.js 15 + Supabase app used every day
by a Philippine home-goods business (sales agents on Facebook/Messenger,
warehouse staff, two owners). The database is the LIVE production Supabase
project. The GitHub repo is PUBLIC.

## Task
Build the Chatbot Answer Checker: before the Wais na Nanay sales chatbot sends a
reply to a customer, check that the answer is correct (prices, policy numbers,
stock, promises) with (1) free rule checks and (2) one short Gemini call. It starts
in SHADOW mode (labels drafts only, blocks nothing).

## Read first (in this order, fully)
1. docs/handover/2026-12-18_chatbot_answer_checker_plan.md  <- full spec, files, design, done-means
2. docs/BUSINESS_WORKFLOW.md: "Wais na Nanay Buying Assistant", "Sales AI Transition"
   (soft handover), "Messenger AI Sales Copilot" -> "Card Guard"
3. docs/PROGRESS.md (check "In progress" before touching any file)
4. .agents/AGENTS.md (400-line limit, typecheck, hooks/types rules, security rules)
5. CLAUDE.md
Then read every file the handover names before editing it, especially:
src/lib/services/chatbot/chatbot-burst-worker.ts, chatbot-burst-dispatch.ts,
chatbot-assurance-lines.ts, chatbot-reply-engine.ts, chatbot-escalation-card.ts,
chatbot-auto-dispatch.ts, chatbot-settings-service.ts, chatbot-knowledge-service.ts,
and the pattern to copy: src/lib/services/messenger-ai/copilot-card-checker.ts +
src/lib/messenger-ai/card-guard-rules.ts.

## The owner already decided
Build it, keep the AI cost small (no doubling). Do NOT re-ask. Register your task
under "In progress" in docs/PROGRESS.md and go through the phases. Stop and ask
only on a real schema or business-rule conflict.

## Phases
1. Rules (no AI): src/lib/services/chatbot/chatbot-answer-rules.ts (pure functions)
   + scripts/tests/chatbot-answer-rules.test.ts. Rules: price_not_in_catalog,
   policy_number, promise, stopped_item_offered, overdue_layaway_pitch,
   no_question_answered (details and allowed amounts in the handover).
2. AI checker: src/lib/services/chatbot/chatbot-answer-checker.ts. Gemini 2.5
   Flash, thinkingBudget 0, temperature 0, maxOutputTokens 300, JSON out, 8 s
   timeout, small input (no persona prompt, no images). Skip the AI when the rules
   already hold the reply, when the draft has no facts, on fixed-text paths, and
   past the daily cap. Save token counts.
3. Database: scripts/migrations/2026-12-19_chatbot_answer_checker.sql (columns on
   chatbot_replies and chatbot_settings, SQL in the handover). Check the live table
   definitions first; apply via the Supabase Management API. Update the types and
   chatbot-settings-service.ts.
4. Wiring: call the checker in chatbot-burst-worker.ts after maybeAppendSignedShopLink,
   before dispatchBurstReplyAndHandoff. In "enforce" mode a held reply becomes a
   SOFT escalation: pickSoftEscalationMessage must not send the draft (add a
   param so canSendDraft is false), maybeDispatchAutoReply must not run, and the
   escalation reason starts with "Answer checker: ". In "shadow" mode nothing that
   is sent changes. Save the result on the chatbot_replies row.
5. Screens (English): Off / Shadow / On switch on /dashboard/simulator (owner only),
   checker label on drafts in ChatbotShadowQueuePanel.tsx and ChatbotDraftBanner.tsx,
   a 7-day accuracy + cost line on /dashboard/simulator.
6. Measure: run the checker over the replay set (extend scripts/chatbot-replay-test.ts
   or add scripts/chatbot-checker-replay.ts). Report catch rate (target >= 70%),
   false holds (target <= 10%), and tokens / cost per check. Reports stay LOCAL.
7. Docs: short "Answer Checker" bullet in docs/BUSINESS_WORKFLOW.md under Wais na
   Nanay; move the task to "Done recently" in docs/PROGRESS.md with the commit hash
   and the replay numbers (numbers only, no chat text).

## Strict rules
- Leave answer_checker_mode = 'shadow' on live. Never switch it to 'enforce' and
  never turn on Master Auto-Send or change topic modes; that is the owner's call.
- Never send a test message to a real customer. Never leave test rows in the live
  database (rollback-only SQL tests; the soft-handover tests show how to test pure
  functions without the DB).
- Public repo: NEVER commit customer names, chat text, phone numbers, order numbers
  tied to customers, or replay reports. Local dumps go in scripts/scratch/ (git-ignored).
- Times in the DB are UTC; show them in Philippine time (UTC+8).
- Keep files under 400 lines (split helpers out). npm run typecheck must be clean,
  and the existing chatbot tests must still pass: chatbot-soft-handover,
  chatbot-escalation-handoff, chatbot-handback, chatbot-copilot-handoff,
  chatbot-photo-accuracy.
- Commit only your own files (git diff --cached --stat first; another agent may
  have uncommitted work in this checkout). Commit and push to main (no PRs).

## When done, report to the owner
What was built, the replay numbers (catch rate, false holds, tokens and ₱ per check),
the 2 open questions from the handover (hold "fix" replies too? extend to 24h
follow-ups?), and that it is in Shadow until he switches it On.
```
