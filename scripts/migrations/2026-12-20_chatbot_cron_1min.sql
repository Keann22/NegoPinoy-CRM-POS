-- Tighten chatbot-scan-24x7 backstop from every 3 minutes to every 1 minute so
-- messages Meta withholds under Handover Protocol are synced & answered within ~35-90s.
DO $$
DECLARE
  v_jobid bigint;
BEGIN
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'chatbot-scan-24x7' LIMIT 1;
  IF v_jobid IS NOT NULL THEN
    PERFORM cron.unschedule(v_jobid);
  END IF;
  PERFORM cron.schedule('chatbot-scan-24x7', '* * * * *', 'SELECT public.trigger_chatbot_scan_cron();');
END $$;
