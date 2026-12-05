-- Copilot Card Guard (2026-12-05): checker label on each card + per-type auto-close switch.
-- Layer 1 (rule checks) stamps guard_checked_at so the queue re-checks a card at most every 5 minutes.
ALTER TABLE public.messenger_ai_actions
  ADD COLUMN IF NOT EXISTS guard_verdict text CHECK (guard_verdict IN ('ok', 'check', 'not_an_action')),
  ADD COLUMN IF NOT EXISTS guard_notes text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS guard_checked_at timestamptz;

-- Owners turn this on per check type once the checker has proven itself (shadow by default).
ALTER TABLE public.messenger_ai_action_rules
  ADD COLUMN IF NOT EXISTS guard_auto_close boolean NOT NULL DEFAULT false;
