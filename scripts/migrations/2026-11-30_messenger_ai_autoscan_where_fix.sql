-- Messenger AI Copilot auto-scan never ran (found 2026-11-30).
-- claim_messenger_ai_autoscan() ended with an UPDATE without WHERE. Supabase loads
-- `safeupdate` for API calls, so every call failed with "UPDATE requires a WHERE
-- clause"; the app swallowed the error and last_auto_scan_at stayed NULL forever.
-- Same function, with a WHERE on the UPDATE.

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
  SET last_auto_scan_at = NOW()
  WHERE action_type IS NOT NULL;

  RETURN TRUE;
END;
$$;
