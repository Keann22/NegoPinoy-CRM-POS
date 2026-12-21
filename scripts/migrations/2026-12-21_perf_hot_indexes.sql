-- 1. Small-table hot indexes (applied live via perf_hot_small_table_indexes)
-- Fix 53M+ seq scans on order_issue_messages joined by issue_id
CREATE INDEX IF NOT EXISTS idx_order_issue_messages_issue_created
  ON public.order_issue_messages (issue_id, created_at);

-- Fix 872k+ seq scans on order_items joined by order_id / product_id
CREATE INDEX IF NOT EXISTS idx_order_items_order_id
  ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id
  ON public.order_items (product_id);

-- Fix 249k+ seq scans on order_logs filtered by order_id + status
CREATE INDEX IF NOT EXISTS idx_order_logs_order_status_created
  ON public.order_logs (order_id, status, created_at);

-- Fix 6.4M+ seq scans (13.3h DB CPU) on payments.reference_number ILIKE '%...%'
-- (pg_trgm v1.6 is already installed in schema `public`.)
CREATE INDEX IF NOT EXISTS idx_payments_reference_number_trgm
  ON public.payments USING gin (reference_number public.gin_trgm_ops)
  WHERE reference_number IS NOT NULL;

ANALYZE public.order_issue_messages;
ANALYZE public.order_items;
ANALYZE public.order_logs;
ANALYZE public.payments;

-- 2. Fast fb_mid lookup RPC leveraging existing conversation_logs_fb_mid_uniq partial index
-- (applied live via perf_find_conversation_log_by_fb_mid)
CREATE OR REPLACE FUNCTION public.find_conversation_log_by_fb_mid(p_fb_mid text)
RETURNS TABLE(id uuid, metadata jsonb)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT cl.id, cl.metadata
  FROM public.conversation_logs cl
  WHERE (cl.metadata ? 'fb_mid')
    AND (cl.metadata ->> 'fb_mid') = p_fb_mid
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_conversation_log_by_fb_mid(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_conversation_log_by_fb_mid(text) TO service_role;
