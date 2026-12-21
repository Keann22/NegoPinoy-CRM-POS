-- Sync chat_followup_candidates holding-message filter with TS BOT_HOLDING_OR_REASSURANCE_RE
-- (also ignoring "sandali lang po, ipapasa ko lang sa aming sales team").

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
      and coalesce(l.metadata->>'delivery', '') <> 'failed'
      and l.message_text !~* '^\s*(your ai agent|you took over|this chat was assigned|lead stage|you are responding|messenger automatically|\[system\])'
      and l.message_text !~* 'replied to your automated welcome message'
      and l.message_text !~* '^hi [^!,]{0,80}[!,]\s*(please let us know|we wanted to follow up|meron po ba kayong additional)'
      and l.message_text !~* '^hi(\s+[^,!\n]{1,80})?[,!]\s+(magandang buhay!\s+salamat po sa pag[- ]?message|mabuhay!\s+thank you for your interest)'
      and l.message_text !~* '(sandali lang po,\s*(ipinasa|ipapasa) ko (na|lang) (po|sa aming sales team)|hinihintay pa po namin ang sagot ng aming sales team|naipasa ko na po sa aming sales team)'
      and l.message_text !~* 'click "get updates"'
    group by l.customer_psid
  )
  select c.customer_psid, c.customer_name, c.last_customer_at, p.last_page_at
  from c join p on p.customer_psid = c.customer_psid
  where c.last_customer_at < now() - min_age;
$function$;

REVOKE ALL ON FUNCTION public.chat_followup_candidates(interval, interval) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_followup_candidates(interval, interval) TO service_role;
