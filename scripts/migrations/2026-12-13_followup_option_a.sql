-- Option A: 100% CRM-owned 3-stage conversational follow-up with tailored product recommendations via Pancake.
-- No product links sent yet; Stage 2 attaches catalog product photo + price.

ALTER TABLE public.chat_followups
  DROP CONSTRAINT IF EXISTS chat_followups_stage_check,
  ADD CONSTRAINT chat_followups_stage_check CHECK (stage = ANY (ARRAY[1, 2, 3]));

ALTER TABLE public.chat_followups
  DROP CONSTRAINT IF EXISTS chat_followups_status_check,
  ADD CONSTRAINT chat_followups_status_check CHECK (
    status = ANY (ARRAY['open'::text, 'sending'::text, 'sent'::text, 'not_needed'::text, 'ordered'::text, 'replied'::text, 'expired'::text, 'skipped'::text])
  );

ALTER TABLE public.chat_followups
  ADD COLUMN IF NOT EXISTS recommended_product_id uuid NULL REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recommended_product_name text NULL,
  ADD COLUMN IF NOT EXISTS recommended_product_price numeric NULL,
  ADD COLUMN IF NOT EXISTS recommended_image_url text NULL,
  ADD COLUMN IF NOT EXISTS recommendation_angle text NULL,
  ADD COLUMN IF NOT EXISTS sent_via text NULL,
  ADD COLUMN IF NOT EXISTS sent_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS pancake_message_id text NULL,
  ADD COLUMN IF NOT EXISTS photo_sent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS replied_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS delivery_error text NULL;

CREATE INDEX IF NOT EXISTS idx_chat_followups_sent_attribution
  ON public.chat_followups (status, stage, sent_at DESC)
  WHERE status = 'sent';

ALTER TABLE public.chatbot_settings
  ADD COLUMN IF NOT EXISTS followup_auto_send_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS followup_stage3_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS followup_include_product_photo boolean NOT NULL DEFAULT true;

-- Drop old 2-arg signature if identical or replace directly with updated default min_age = 2 hours
CREATE OR REPLACE FUNCTION public.chat_followup_candidates(
  min_age interval DEFAULT '02:00:00'::interval,
  max_age interval DEFAULT '24:00:00'::interval
)
RETURNS TABLE(
  customer_psid text,
  customer_name text,
  last_customer_at timestamp with time zone,
  last_page_at timestamp with time zone
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  with c as (
    select l.customer_psid, max(l.created_at) as last_customer_at, max(l.customer_name) as customer_name
    from conversation_logs l
    where l.sender_type = 'customer'
      and l.created_at > now() - max_age
      and l.message_text !~* '^\s*\[system\]'
      and l.message_text !~* '^\s*(your ai agent|you took over)'
    group by l.customer_psid
  ), p as (
    select l.customer_psid, max(l.created_at) as last_page_at
    from conversation_logs l
    join c on c.customer_psid = l.customer_psid
    where l.sender_type <> 'customer'
      and l.created_at > c.last_customer_at
      and coalesce(l.metadata->>'source', '') <> 'crm_followup'
      and l.message_text !~* '^\s*(your ai agent|you took over|this chat was assigned|lead stage|you are responding|messenger automatically|\[system\])'
      and l.message_text !~* 'replied to your automated welcome message'
      and l.message_text !~* '^hi [^!,]{0,80}[!,]\s*(please let us know|we wanted to follow up|meron po ba kayong additional)'
      and l.message_text !~* 'click "get updates"'
    group by l.customer_psid
  )
  select c.customer_psid, c.customer_name, c.last_customer_at, p.last_page_at
  from c join p on p.customer_psid = c.customer_psid
  where c.last_customer_at < now() - min_age;
$function$;
