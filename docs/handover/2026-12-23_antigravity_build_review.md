# Review of Antigravity builds, Dec 13-23 (Claude, 2026-12-23)

Builds Claude had not reviewed (last Claude review: Dec 18). Checked: code (committed and
uncommitted), the SQL migrations, and live data (read-only, PostgREST). Not checked: live
database function code (the Supabase Management API token is expired, 401), Vercel env values.
Nothing was changed. Times are PHT.

## Fix first (all three fixed 2026-12-23, see the end)

1. **The bot's follow-ups go out late, and many never go out** (live, Auto-Send on).
   Touch 1 is due ~2-3 h after the customer's last message, but rows are created 15-20 h
   after they are due, so customers get it 18-23 h after their last message, just before
   Facebook's 24 h window closes. Dec 21: 44 Touch 1 sent, 31 Touch 1 + 20 Touch 2 expired
   unsent; only 6 of 72 customers got a 2nd touch, none a 3rd. Cause: the scan works through
   candidates oldest-first with a small per-run budget (`chat-followup-scan.ts`), so new
   chats wait behind ones that are almost expired.
2. **Lalamove / Grab pick-up marked "rider collected COD" becomes Completed while still
   owing** (`customer-pickup-service.ts`, release). No payment is logged and `shipped_at` is
   not set, so the Payment & Remittance Audit (needs `shipped_at`) never lists it. Not live
   yet (code uncommitted, 0 orders use Customer Pick-up).
3. **The bot says Ma'am / Sir**: 101 of 678 replies sent by the bot on Dec 21-22 (15%), e.g.
   "Ma'am/Sir <name>", against the owner rule of 2026-12-03 (only when the customer uses it).
   The system prompt itself says `default honorific: "Ma'am/Sir"`
   (`chatbot-persona-prompt.ts:162`, setting `default_honorific`), and nothing strips it
   before sending. The auto follow-ups do the same.

## Already fixed, impact not reported

- **No follow-ups, comment replies, customer personas or cancel-save replies for ~15 hours on
  Dec 22.** `2c0f0cd2` (Dec 22, 9:13 AM) moved them to `gemini-2.5-flash-lite`, which Google
  now refuses ("no longer available to new users", 404). No follow-up was created from
  9:12 AM. Fixed by `8990c3c7` (Dec 23, 12:35 AM; redeployed 1:06 AM): `gemini-3.1-flash-lite`
  answers (checked). A failed draft is silent: nothing told the owners.

## Smaller findings

- **Comment PMs ignore quiet hours:** after the model fix, PMs for Dec 22 morning comments went
  out at 12:58-1:02 AM. One PM says "paki-message lang po kami dito" (it is the message).
  A public-reply draft says "Nag-PM na rin po kami" when no PM was sent.
- **Wrong claim in a bot reply:** one reply said the installment form, ID and references were
  received (the bot can't know); the Answer Checker passed it.
- **Jan Marie's Meta name:** `chat-followup-rules.ts:181` still maps "Jhey EM" / "제이엠" to
  "jan marie sabado"; after the Dec 18 rename she is "Jan Marie Madrigal", so follow-ups of
  customers with no agent that Meta gave to "Jhey EM" go to all sales and aren't assigned to
  her. (Customer assignment by the database uses `meta_agent_aliases` and is fine.)
- **Customer Pick-up:** release logs "Customer Picked Up", not "Completed", so the shelf
  logic never sees the order leave (a later cancel would put the pieces back on the shelf);
  a cancel's put-back task says "still in the tray" (the order is packed); status updates
  don't check the status they started from (a double tap can run twice).
- **Store credit:** `unlink_chat_psid_from_customer` floors the account at ₱0 but gives the
  restored chat record its full credit, so a Disconnect after the credit was spent creates
  credit. The new store-credit functions accept any Sales login (the "own customer" check is
  only in the API route).
- **GCash statement:** confirming a split transfer verifies every leg, including a leg
  flagged "not sent to our GCash" / "reference already used" in its notes.
- **Procurement:** the single-product Need to Buy (`getSingleProductProcurementDemand`) is a
  second copy of the main demand rules; same result today, can drift.

## Checked and fine

- Store credit audit: unchanged function signatures, new functions additive (the deployed code
  still works); the `split_order` change only stops double store credit on overpaid orders.
- Customer Pick-up: shelf stock counts it as picked, cancel puts pieces back, Priority / merge /
  split leave it out, Picked (with issue) can't enter.
- Procurement: receipt scan drafts moved to the private bucket with signed URLs, owners only.
- GCash statement matching (`3c11770`): flagged legs dropped instead of skipping the group;
  the server re-checks amount and statement-line owner.
- Staff name sync: Meta names kept, historical logs untouched.
- SMS hub: still dry-run (`live_sending_enabled = false`); webhook HMAC + replay window OK;
  `/api/webhooks/sms` opened in middleware as intended.
- Gemini cost bundle: embedding-dimension guards and tests in place.
- Messages still arrive (webhook change), main is pushed, both Vercel deploys green, and no
  committed file imports an uncommitted module.

## Live state that differs from BUSINESS_WORKFLOW.md

`chatbot_settings` (changed Dec 22, "Owner (via Antigravity)"): Master Auto-Send ON,
"Only after Meta transfer" OFF, follow-up Auto-Send ON (Touch 3 and photos on), Answer Checker
**enforce**, comment PM auto-send ON, daily AI cap 1,200. BUSINESS_WORKFLOW still says the bot
switch-over is "not switched yet" and the checker is in Shadow. Is Meta's AI agent off?

## Not deployed (uncommitted) with database changes already live

Store credit RPCs, Customer Pick-up, Procurement audit, SMS hub, Social / FB Live Clips, staff
name sync UI, payment-method auto-align, Help assistant (in progress). Production still runs the
old code for these. ~150 changed and ~140 new files sit uncommitted in the shared checkout.

## Fixed (2026-12-23)

1. Follow-ups: `/api/cron/chatbot-scan` starts the follow-up scan at the beginning, alongside the
   chatbot scan, with its own 25 s budget (`FOLLOWUP_PARALLEL_BUDGET_MS`); still at most one run
   every 3 minutes (up to 5 drafts each, ~100 an hour). It used to get only the time left after
   the chatbot scan and comments: usually 0, else 12 s every 10 minutes. At the fix there were
   104 Touch 1s due (8-20 h old, Dec 22 outage + night); the 8 AM run starts on them.
2. Ma'am/Sir: the prompt no longer names a default honorific, rule 6 says never Ma'am/Sir
   (customers' "ma'am/sir" is addressed to us), and `withoutHonorific` removes them from all
   bot-written text (chat replies, follow-ups, comment replies, cancel-save). On the 678 replies
   sent Dec 21-22 it changes exactly the 109 with one and leaves none. Staff-typed text is not
   filtered. Not done: the rule's exception "customer used it about themself" (can't be told
   apart; the filter removes it then too).
3. Rider COD / walk-in: the Payment & Remittance Audit lists a Completed order with no ship date
   that still owes (not installment / lay-away), dated by completion, after 3 days. That covers a
   Customer Pick-up released on "rider collected COD" and the old walk-in / Lalamove orders:
   40 orders owed ₱129k that no list showed. Owner To-Do adds "walk-in / Lalamove / bus released
   but unpaid (60d)" (4 now). The Customer Pick-up code itself is unchanged (Antigravity's,
   uncommitted).
