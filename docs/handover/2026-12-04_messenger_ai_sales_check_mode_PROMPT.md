# Prompt: build "Messenger AI Copilot — Sales Check-First Mode & Urgent Pop-up Rollout"

Copy everything inside the box into Claude Code (or another AI coding agent), started in this repo
(`NegoPinoy CRM POS`, branch `main`).

---

```text
You are working on NegoPinoy CRM POS, a Next.js 15 + Supabase app used every day
by a Philippine home-goods business (sales agents on Facebook/Messenger,
warehouse staff, two owners). The database is the LIVE production Supabase
project. The GitHub repo is PUBLIC.

## Read first (in this order, fully)
1. docs/handover/2026-12-04_messenger_ai_sales_check_mode.md  <- full technical spec & owner decisions
2. docs/BUSINESS_WORKFLOW.md  ("Messenger AI Sales Copilot", "Screens in English")
3. docs/PROGRESS.md  (check "In progress" before touching any file)
4. .agents/AGENTS.md  (400-line limit, typecheck, hooks/types rules, security rules)
5. ARCHITECTURE.md
6. CLAUDE.md
Then read every file named in the handover before editing it.

## Important: Owner decisions D1-D10 are ALREADY confirmed
Do NOT re-ask D1-D10 from Section 2 of the handover. Register your task under
"In progress" in docs/PROGRESS.md and proceed directly through Phases 1-5
(only stop and ask if you discover a real schema or business-rule conflict):

- Phase 1: DB migration `scripts/migrations/2026-12-04_messenger_ai_sales_tasks_and_urgency.sql`
  (apply live & verify `messenger_ai_action_rules`), new pure urgency engine
  `src/lib/messenger-ai/urgency.ts`, `src/types/messenger-ai.types.ts` updates,
  and `scripts/tests/messenger-ai-urgency.test.ts`.
- Phase 2: `TaskCaller.isSales` (`app_metadata` only), `messenger-copilot-queries.ts`
  (D3/D4/D5/D6/D8 filtering + `agentStats`), `messenger-copilot-service.ts`
  (`checkOnly` path + server-side non-payment guardrail), `messenger-learning-service.ts`,
  `messenger-ai-analyzer.ts` (`order_cancel` Save-the-Sale reply prompt),
  `messenger-card-helpers.ts`, and `/api/messenger-ai/{review,rules}/route.ts`.
- Phase 3: `useMessengerAiActions.ts`, new `messenger-ai-card-actions.tsx`,
  `messenger-ai-action-card.tsx`, `messenger-ai-reject-dialog.tsx`,
  `messenger-ai-edit-dialog.tsx`, and `messenger-ai-queue-panel.tsx`.
- Phase 4: new `tasks-ai-checks-section.tsx` + `/dashboard/tasks/page.tsx`,
  `dashboard-ai-checks-tab.tsx`, `messenger-ai-check-popup.tsx` (`MAX_POPUP_CARDS = 10`,
  role-gated), `ai-checks-nav-badge.tsx`, new `messenger-ai-agent-stats-strip.tsx`,
  `/dashboard/approval-queue/page.tsx`, and `messenger-ai-accuracy-panel.tsx`.
- Phase 5: Update `docs/BUSINESS_WORKFLOW.md` and move the entry to "Done recently"
  in `docs/PROGRESS.md` with the commit hash.

## Strict Rules
- Public repo: NEVER commit customer names, customer-linked order numbers, agent
  names, GCash/bank reference numbers, phone numbers, or proof URLs. Local dumps
  go in scripts/scratch/ (git-ignored), never scripts/reports/.
- Never leave test data in the live database.
- Roles come ONLY from `app_metadata` (`staffRoleNames`, `isManagementUser`), never
  `user_metadata`.
- Staff UI screens must be in clear English (keep customer-facing `draft_reply` /
  Save-the-Sale suggestions in warm Taglish).
- Every source file must stay under 400 code lines (`npm run check:lines`).
- Mobile-first: must work cleanly on iPhone and Huawei phones (`max-h-[85dvh]
  overflow-y-auto overflow-x-hidden`, `grid-cols-1`, `min-w-0`, `break-words`).
- Before finishing, run and verify: `npx tsx scripts/tests/messenger-ai-urgency.test.ts`,
  `npm run check:lines`, `npm run typecheck`, and `npm run build`.
- Commit to `main` and push (no PRs). Check `git diff --cached --stat` so you
  commit only your own files.
```
