-- Messenger AI checks: "Is this your customer?" (owner, 2026-12-04)
-- Cards on customers with no sales agent go to the whole Sales Team. A sales agent can claim
-- the customer (link the chat, then the customer is assigned to them like a first order) or tap
-- "No, not mine", which hides the card for that agent only. not_mine_ids holds every account id
-- of the agents who said it isn't theirs (one person can have several accounts).
ALTER TABLE public.messenger_ai_actions
  ADD COLUMN IF NOT EXISTS not_mine_ids uuid[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.messenger_ai_actions.not_mine_ids IS
  'Account ids of sales agents who tapped "No, not mine" on an unassigned card; the card is hidden for them.';
