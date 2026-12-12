-- Add an in-flight scan lease column to chatbot_settings so webhook, cron,
-- and dashboard scans cannot overlap while a scan is actively running,
-- without resetting last_auto_scan_at on every webhook trigger.
ALTER TABLE public.chatbot_settings
  ADD COLUMN IF NOT EXISTS scan_lease_until timestamptz;
