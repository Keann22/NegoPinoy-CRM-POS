-- Build-audit fixes for Option A 3-stage follow-ups:
-- Track when a row entered `sending` so crashed/timed-out sends can be recovered cleanly.
ALTER TABLE public.chat_followups
  ADD COLUMN IF NOT EXISTS sending_started_at timestamptz NULL;
