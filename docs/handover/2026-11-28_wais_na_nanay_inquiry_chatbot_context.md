# Wais na Nanay Buying Assistant & Tier-2 Inquiry Chatbot — AI Coder Context & Handover

- **Date:** 2026-11-28
- **Status:** Phases 1–3 Built & Deployed to DB (`Draft & Copy` mode only; **₱0 background API usage**; Meta Send permission still pending)
- **For All AI Coders (Claude, Antigravity, etc.):** Read this alongside `docs/BUSINESS_WORKFLOW.md` and `docs/PROGRESS.md` before modifying any chatbot, Live Chat, or Simulator code.
- **Repo Note:** Public repository — examples below use generic placeholder phrasing only (zero real customer PII).

---

## 1. Owner-Confirmed Goals & Locked Decisions (2026-11-28)

### A. Purpose & Rollout Mode
- **Goal:** Minimize the volume of repetitive Messenger inquiry replies handled manually by sales staff.
- **Rollout:** Start in **Shadow / Draft-first mode** on Messenger (1-tap **Copy for Business Suite** + side-by-side Shadow Comparison against real staff replies), then graduate to **Auto-Send per topic** once accuracy is ≥ 95% and Facebook approves sending.
- **Meta Send Permission Status (CRITICAL):** Facebook `pages_messaging` send permission is **still pending approval**.
  - `chatbot_settings.auto_send_enabled` **MUST stay `false`**.
  - All 6 `chatbot_topic_rules.mode` rows **MUST stay `'draft_only'`**.
  - Never call `facebook-webhook` `send_reply` during scans, simulations, or reviews while `auto_send_enabled` is `false`.

### B. Tier-2 Behind Meta's Built-In AI Agent (CRITICAL)
- NegoPinoy already has **Meta's built-in Business Suite AI Agent** running as Tier-1 to answer basic questions.
- **Our chatbot MUST ONLY fire after Meta's AI Agent transfers the chat** (`chatbot_settings.only_after_meta_transfer = true` by default). While Meta AI owns the thread, our bot stays 100% silent (saves ~95% of Gemini API calls and prevents double-replying or fighting Meta's thread ownership).
- **Exact Meta Control & Noise Strings Observed in `conversation_logs`** (handled deterministically in `src/lib/services/chatbot/meta-thread-state.ts`):
  - **Meta AI owns thread (stay silent):** `"Your AI agent will respond."`
  - **Meta transferred to us (ACTIVATE bot, reading pre-transfer context too):**
    - `"Your AI agent transferred this chat to you."` → `general`
    - `"Your AI agent transferred this chat to you. Teach your AI so it can respond next time."` → `teach_ai`
    - `"Your AI agent transferred this chat to you because your customer is ready to buy."` → `ready_to_buy` (fast-track `OrderIntakeDraft` using details Meta AI already collected!)
    - `"Your AI agent transferred this chat to you because your customer completed a payment."` → `payment_completed` (hard escalate to payment verification / Sales Copilot)
    - `"Your AI Agent transferred this chat to you because this contact went against our Community Standards."` → `community_standards` (hard escalate to human)
  - **Human takeover (pause bot + pair Shadow Reply):** `"You took over this chat from your AI agent."` OR any real `agent` message where `metadata?.sent_by_bot !== true`.
  - **Admin/system noise (NEVER treat as human reply; strip from LLM prompt):**
    - `"This chat was assigned to <Agent Name> through an automation."` (extracts `assignedAgentName`)
    - `"Lead stage set to ..."`
    - `"You are responding to a user comment..."`
    - `"Negosyanteng Pinoy PH would like to send you messages..."`
    - `"Messenger automatically created a transfer request."`
    - `"[System] ..."` / `"[Sent an attachment: template]"`

### C. Full Scope ("Let's do everything")
The bot handles all 4 inquiry domains (plus buying consultation & greetings):
1. **Product Price, Specs & Photo Search (`product_inquiry`):** Text + `messenger_product_aliases` + visual search across **3,024 indexed product images** (`product_image_embeddings` + `match_products_by_image_embedding`).
2. **Store FAQs & Policies (`faq_policy`):** Native 3072-dim vector search + keyword fallback on `gold_standard_knowledge` + triage queue for `pending_faqs` (official GCash `0917 186 9554` / `0923 290 2128`, COD, Lay-away 20% DP, Installment, SPX Express & Bus Shipping).
3. **Order Status & Tracking (`order_status`):** Looks up linked customer `orders` (status, balance due, tracking #), stripping internal SPX rider notes; for unlinked PSIDs, never guesses and politely asks for full name + mobile number used when ordering.
4. **Guided New-Order Intake (`order_intake`):** Multi-turn slot collection (`items`, `paymentMethod`, `receiverName`, `receiverPhone`, `deliveryAddress`) into `OrderIntakeDraft` → **1-click Draft Order** creation (`createPosOrderFromChatbotReply`), enforcing **variants only** (never parent products).

### D. "Wais na Nanay" Buying Assistant Persona
- **Identity:** Brand-only (**Negosyanteng Pinoy**) — warm, practical, trustworthy *wais na nanay* voice without a fake human name.
- **Default Honorific:** **"Ma'am / Sir"** (adapts if `customers.preferred_honorific` or chat clues indicate `Ate` / `Kuya` / `Mommy`).
- **Core Philosophy:** *"Sulit, matibay, at sakto sa kailangan — hindi sayang ang pera."* Honest advisor: recommends the right size/option even if cheaper, and honestly tells the buyer if we don't carry the best fit.
- **Smart Hybrid Probing:**
  - Specific item price ask → **answer price/range FIRST**, then ask **1 helpful probing question** to narrow down the best size/variant.
  - Open/vague ask (*"ano magandang kaldero?"*) → ask **1–2 short probing questions FIRST** (using editable Category Probing Playbooks for Cookware, Food Storage/Rice Barrels, Appliances/Bakeware, and OFW/Gift Buyers), then give **2–3 curated picks** (`best_fit`, `wais_budget`, `upgrade`) with honest pros/cons.
  - **Memory & CRM Enrichment:** Reads `customers` + `customer_profiles` (2,730+ profiled buyers) so she **never re-asks** known facts (`stove_type`, `family_size`, `specialty_cuisine`, `preferred_payment`), and safely fills **only empty** `customers` fields when new clues emerge.

### E. Lean Inventory, Confidentiality & Safety Walls
- **Lean-Inventory Rule:** `shelf_stock = 0` (via `shelfNumberOf()`) with NO active `supplier_stock_flags` row = **available / pre-order** (never say "out of stock"). Only treat as restricted/unavailable/alternative when flagged in `supplier_stock_flags` (`stop_selling`, `waiting_restock`, `other_variant`, `price_up`).
- **Induction/Specs Note:** `products.is_induction_ready` is currently `false` on all rows — check product `name` and `description` for induction/gas/size/wattage details.
- **Confidentiality Hard Wall:** NEVER select or expose `initial_unit_cost`, `supplier_id`, `supplier_pricing`, Divisoria/Shopee/Pinduoduo sourcing, or internal staff/SPX rider notes in retrieval/LLM prompts (`initial_unit_cost` is read strictly server-side inside `createPosOrderFromChatbotReply`).
- **Overdue Lay-Away Guard:** If `customer_profiles.next_action_type = 'payment_followup'` or an open unshipped Lay-away has `balance_due > 0 && next_due_date < today`, **strictly block product pitching** (`recommended_picks = []`) and assist politely with their existing order/payment first.
- **Hard Escalations (never auto-sent):** Damage/broken items, refunds, payment disputes, GCash receipts (routed to Sales Copilot), angry buyers, `community_standards`, `payment_completed`, or missing catalog prices.

---

## 2. Paid API & Background Usage Status

- **Current background spend: ₱0 / zero automatic calls.**
- `chatbot_settings.shadow_scan_enabled = false`, `auto_send_enabled = false`, and `/api/cron/chatbot-scan` is **not** scheduled in `vercel.json`.
- Gemini (`GEMINI_API_KEY`) is **only** called when someone explicitly triggers:
  1. **Live Simulator** (`/dashboard/simulator`) — per test turn (plus 1 image embedding if a photo is attached).
  2. **Scan Transferred Chats** button (`/dashboard/simulator`) — only scans Meta-transferred threads (`max_daily_ai_calls` cap defaults to `300`/day).
  3. **Generate AI Draft** button in **Live Chat** (`/dashboard/chat`) — single thread on demand.
  4. **Seed Core Store Policies** / **Approve & Embed FAQ** — 1 embedding call per FAQ saved (`gold_standard_knowledge.embedding` is `vector(3072)`).

---

## 3. Code & Database Map (Isolated from Sales Copilot)

Do **not** mix chatbot inquiry logic into `src/lib/services/messenger-ai/*` (Sales Copilot handles back-office CRM mutations and uses `conversation_logs.ai_analyzed_at`). The chatbot is isolated in its own namespace and uses `conversation_logs.chatbot_processed_at`:

| Layer | Files / Tables | Notes |
|---|---|---|
| **DB Migration** | `scripts/migrations/2026-11-28_inquiry_chatbot.sql` | Applied live (`chatbot_settings`, `chatbot_topic_rules`, `chatbot_sessions`, `chatbot_replies`, `conversation_logs.chatbot_processed_at`). RLS enabled, zero `anon` access. |
| **Shared Types** | `src/types/chatbot.types.ts`, `src/types/index.ts` | Centralized types (`ChatbotSettings`, `ChatbotReply`, `OrderIntakeDraft`, etc.). |
| **Core Services** | `src/lib/services/chatbot/meta-thread-state.ts`<br>`chatbot-knowledge-service.ts`<br>`chatbot-retrieval-service.ts`<br>`chatbot-persona-prompt.ts`<br>`chatbot-order-intake.ts`<br>`chatbot-reply-engine.ts`<br>`chatbot-settings-service.ts`<br>`chatbot-burst-worker.ts`<br>`chatbot-dashboard-service.ts` | Every file < 360 lines (`npm run check:lines` compliant). `maybeDispatchAutoReply` in `chatbot-burst-worker.ts` has 5 safety gates before calling `facebook-webhook`. |
| **API & Cron** | `src/app/api/chatbot/{simulate,replies,replies/[id]/review,knowledge,settings,session}/route.ts`<br>`src/app/api/cron/chatbot-scan/route.ts` | Staff-authenticated via `getTaskCaller()` (`isManagement` required for settings, persona, FAQ management, simulator, and scans). |
| **Hooks & UI** | `src/hooks/useChatbotHub.ts`, `src/hooks/useChatDraft.ts`<br>`src/components/dashboard/chatbot/*.tsx`<br>`src/app/dashboard/simulator/page.tsx`<br>`src/components/dashboard/chat/ChatbotDraftBanner.tsx`<br>`src/app/dashboard/chat/page.tsx`<br>`src/components/dashboard/dashboard-nav-links.ts` | `/dashboard/simulator` is **AI Chatbot & Persona Studio** (5 tabs); Live Chat (`/dashboard/chat`) is visible to `Sales` & `Management` with `ChatbotDraftBanner`. |

---

## 4. Next Steps When Ready to Test & Roll Out

1. **Seed & Curate FAQs:** Top up AI Studio credits if needed, open **AI Chatbot** → **Knowledge & FAQs**, click **Seed Core Store Policies**, and triage the existing `pending_faqs` queue.
2. **Dry-Run & Tune Persona:** Test specific vs. vague inquiries, customer photos, and overdue lay-away guards in **Live Simulator**; refine playbooks/examples under **Wais na Nanay Persona**.
3. **Shadow Mode on Real Transfers:** Click **Scan Transferred Chats** to review Meta-transferred drafts side by side with real staff replies in **Shadow Queue & Accuracy**; let sales copy drafts from **Live Chat**.
4. **Enable Auto-Send (Only After Meta Approves `pages_messaging`):**
   - Run **Test Send** on the owner's PSID in **Settings & Auto-Send**.
   - Once topics reach ≥ 95% Good accuracy, flip **Master Auto-Send = ON** and switch topics from `draft_only` → `auto_send` one by one (`faq_policy` → `buying_consultation` & `product_inquiry` → `order_status` → `order_intake`).

---

## 5. Future Build: Send Through Pancake (owner, 2026-11-30; not started)

- **Why:** Meta has not approved `pages_messaging`, so `facebook-webhook` `send_reply` fails. The owner's Pancake account can send to the same page, so Pancake's API is the only working send path for now.
- **Today:** no Pancake code, API calls or keys exist. Live Chat (`/dashboard/chat`) only has a "Pancake Mode" badge and a Pancake-style 3-column layout.
- **Plan:**
  1. Read Pancake's current public API docs (send-message endpoint, how a conversation id maps to our `customer_psid`, rate limits). Do not guess the endpoint.
  2. Add a server-only Pancake sender (token from env, e.g. `PANCAKE_PAGE_ACCESS_TOKEN`; never exposed to the browser) and use it from `maybeDispatchAutoReply` in `chatbot-burst-worker.ts` and from Live Chat Send (`useChat.ts`), keeping every existing gate: master Auto-Send switch, per-topic `auto_send` mode, confidence, escalation, human takeover / bot pause, and Facebook's 24-hour window.
  3. Save the sent message in `conversation_logs` with `sent_by_bot` + the message id (the unique `fb_mid` index handles the echo the sync saves; see the 23505 handling already in `chatbot-burst-worker.ts`).
  4. Run **Test Send** on the owner's own PSID before any customer.
- **Owners decide:** create the Pancake page token and add it to `.env.local` and Vercel themselves; choose whether the bot sends on its own or only when staff tap Send (drafts have not been reviewed on real chats yet; `scripts/chatbot-backtest.ts` shows quality).
- **Check first:** do sales answer customers inside Pancake? If yes, showing drafts where they already work may matter more than auto-send.
