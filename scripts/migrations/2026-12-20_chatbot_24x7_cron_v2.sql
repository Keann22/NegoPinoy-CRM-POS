-- Upgrade trigger_chatbot_scan_cron() so Sales Copilot, Handover Watch, and 24h Follow-ups
-- continue running 24/7 even when the inquiry chatbot is disabled or holds an active scan lease.

CREATE OR REPLACE FUNCTION public.trigger_chatbot_scan_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, extensions, net
AS $$
DECLARE
  v_chatbot_enabled boolean := false;
  v_copilot_enabled boolean := false;
  v_base_url text;
  v_secret text;
  v_request_id bigint;
BEGIN
  SELECT (COALESCE(shadow_scan_enabled, false) OR COALESCE(auto_send_enabled, false))
  INTO v_chatbot_enabled
  FROM public.chatbot_settings
  WHERE id = 1;

  SELECT EXISTS (
    SELECT 1
    FROM public.messenger_ai_action_rules
    WHERE enabled = TRUE
      AND (auto_scan_enabled = TRUE OR show_sales_popup = TRUE)
  )
  INTO v_copilot_enabled;

  IF NOT COALESCE(v_chatbot_enabled, false) AND NOT COALESCE(v_copilot_enabled, false) THEN
    RETURN NULL;
  END IF;

  SELECT cfg.base_url, cfg.cron_secret
  INTO v_base_url, v_secret
  FROM public.get_cron_trigger_config() AS cfg
  LIMIT 1;

  IF COALESCE(btrim(v_base_url), '') = '' OR COALESCE(btrim(v_secret), '') = '' THEN
    RETURN NULL;
  END IF;

  SELECT net.http_get(
    url := rtrim(btrim(v_base_url), '/') || '/api/cron/chatbot-scan',
    headers := jsonb_build_object('Authorization', 'Bearer ' || btrim(v_secret)),
    timeout_milliseconds := 55000
  ) INTO v_request_id;

  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.trigger_chatbot_scan_cron() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_chatbot_scan_cron() TO service_role;
