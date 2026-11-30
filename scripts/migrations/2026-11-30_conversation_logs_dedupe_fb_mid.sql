-- Messenger messages saved 2-3 times (found 2026-11-30).
-- Two chat syncs running at the same time both check "already saved?" before either
-- saves, so the same Facebook message (same metadata.fb_mid) was inserted again:
-- 6,244 extra rows in 5,963 messages (~300 a day, ~10%). That doubled lines in the
-- AI Copilot / chatbot context and inflated chat counts.
--
-- 1. Keep one row per fb_mid: one an AI card points to, else one the AI already read,
--    else one with a photo, else the oldest. Carry the AI flags over to it.
-- 2. Delete the other copies (backup: scripts/reports/2026-11-30-conversation-logs-dupes-backup.json).
-- 3. A unique index on fb_mid stops it for good. The sync ignores a failed insert,
--    and webhook rows have no fb_mid, so nothing else changes.

BEGIN;

CREATE TEMP TABLE dup_ranked ON COMMIT DROP AS
WITH refs AS (
  SELECT unnest(source_log_ids)::text AS id FROM public.messenger_ai_actions
  UNION
  SELECT unnest(source_log_ids)::text FROM public.chatbot_replies
)
SELECT
  l.id,
  l.metadata->>'fb_mid' AS fb_mid,
  row_number() OVER (
    PARTITION BY l.metadata->>'fb_mid'
    ORDER BY (r.id IS NOT NULL) DESC,
             (l.ai_analyzed_at IS NOT NULL) DESC,
             (l.chatbot_processed_at IS NOT NULL) DESC,
             (l.metadata ? 'image_url') DESC,
             l.created_at,
             l.id
  ) AS rn,
  max(l.ai_analyzed_at) OVER (PARTITION BY l.metadata->>'fb_mid') AS g_ai_analyzed_at,
  max(l.chatbot_processed_at) OVER (PARTITION BY l.metadata->>'fb_mid') AS g_chatbot_processed_at,
  max(l.ai_scan_attempts) OVER (PARTITION BY l.metadata->>'fb_mid') AS g_ai_scan_attempts
FROM public.conversation_logs l
LEFT JOIN refs r ON r.id = l.id::text
WHERE l.metadata ? 'fb_mid'
  AND l.metadata->>'fb_mid' IN (
    SELECT metadata->>'fb_mid' FROM public.conversation_logs
    WHERE metadata ? 'fb_mid' GROUP BY 1 HAVING count(*) > 1
  );

UPDATE public.conversation_logs l
SET ai_analyzed_at = d.g_ai_analyzed_at,
    chatbot_processed_at = d.g_chatbot_processed_at,
    ai_scan_attempts = COALESCE(d.g_ai_scan_attempts, l.ai_scan_attempts)
FROM dup_ranked d
WHERE d.id = l.id AND d.rn = 1;

DELETE FROM public.conversation_logs l
USING dup_ranked d
WHERE d.id = l.id AND d.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS conversation_logs_fb_mid_uniq
  ON public.conversation_logs ((metadata->>'fb_mid'))
  WHERE metadata ? 'fb_mid' AND metadata->>'fb_mid' IS NOT NULL;

COMMIT;
