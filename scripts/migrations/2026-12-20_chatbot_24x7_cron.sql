-- 24/7 Chatbot & Copilot cron trigger via Supabase pg_cron + pg_net + Vault.
-- Reads `app_base_url` and `cron_secret` from `vault.decrypted_secrets` (never stored in code).

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE OR REPLACE FUNCTION public.get_cron_trigger_config()
RETURNS TABLE(base_url text, cron_secret text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault
AS $$
  SELECT
    (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'app_base_url' LIMIT 1) AS base_url,
    (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret' LIMIT 1) AS cron_secret;
$$;

REVOKE ALL ON FUNCTION public.get_cron_trigger_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_cron_trigger_config() TO service_role;

CREATE OR REPLACE FUNCTION public.trigger_chatbot_scan_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, extensions, net
AS $$
DECLARE
  v_enabled boolean := false;
  v_lease_until timestamptz;
  v_base_url text;
  v_secret text;
  v_request_id bigint;
BEGIN
  SELECT
    (COALESCE(shadow_scan_enabled, false) OR COALESCE(auto_send_enabled, false)),
    scan_lease_until
  INTO v_enabled, v_lease_until
  FROM public.chatbot_settings
  WHERE id = 1;

  IF NOT COALESCE(v_enabled, false) THEN
    RETURN NULL;
  END IF;

  IF v_lease_until IS NOT NULL AND v_lease_until > now() THEN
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

DO $$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'chatbot-scan-24x7' LIMIT 1;
  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;
  PERFORM cron.schedule('chatbot-scan-24x7', '*/3 * * * *', 'SELECT public.trigger_chatbot_scan_cron();');
END;
$$;
