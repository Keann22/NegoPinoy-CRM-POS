-- Messenger AI Sales Copilot: allow owners to run 90s auto-scan in dry-run/learning
-- mode independently of `show_sales_popup` (so sales aren't interrupted yet).

ALTER TABLE public.messenger_ai_action_rules
  ADD COLUMN IF NOT EXISTS auto_scan_enabled BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.messenger_ai_action_rules
SET auto_scan_enabled = TRUE,
    updated_at = NOW();

CREATE OR REPLACE FUNCTION public.claim_messenger_ai_autoscan(
  min_interval_seconds INT DEFAULT 90
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_scan_enabled BOOLEAN;
  v_last_scan TIMESTAMPTZ;
  v_interval INT := GREATEST(30, COALESCE(min_interval_seconds, 90));
BEGIN
  -- Serialize concurrent polls across serverless instances.
  PERFORM pg_advisory_xact_lock(728194620);

  SELECT EXISTS (
    SELECT 1
    FROM public.messenger_ai_action_rules
    WHERE enabled = TRUE
      AND (auto_scan_enabled = TRUE OR show_sales_popup = TRUE)
  ) INTO v_scan_enabled;

  IF NOT COALESCE(v_scan_enabled, FALSE) THEN
    RETURN FALSE;
  END IF;

  SELECT MAX(last_auto_scan_at)
  FROM public.messenger_ai_action_rules
  INTO v_last_scan;

  IF v_last_scan IS NOT NULL AND v_last_scan > NOW() - make_interval(secs => v_interval) THEN
    RETURN FALSE;
  END IF;

  UPDATE public.messenger_ai_action_rules
  SET last_auto_scan_at = NOW();

  RETURN TRUE;
END;
$$;
