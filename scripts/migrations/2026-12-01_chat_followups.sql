-- Follow-ups inside Facebook's 24-hour window (owner, 2026-12-01).
-- When an interested Messenger customer goes quiet after our page replied, the sales agent
-- gets a pop-up with a Wais na Nanay draft: ~3 h after the customer's last message, and a
-- last nudge ~21 h after (before the 24 h window closes). Never 9 PM - 8 AM.
-- Built by chat-followup-scan.ts; answered from the pop-up (Sent / Not needed / Ordered).

create table if not exists public.chat_followups (
  id uuid primary key default gen_random_uuid(),
  customer_psid text not null,
  customer_name text,
  stage smallint not null check (stage in (1, 2)),
  customer_last_at timestamptz not null,       -- the customer's last message (window start)
  window_closes_at timestamptz not null,       -- customer_last_at + 24 h
  due_at timestamptz not null,
  meta_agent_name text,                        -- "This chat was assigned to X" (Meta)
  assigned_user_ids uuid[] not null default '{}',  -- empty = any sales agent
  reason text,                                 -- deciding | budget | thinking | ready | asked (null when skipped)
  customer_said text not null default '',      -- the customer's last messages (short)
  draft text not null default '',
  status text not null default 'open'
    check (status in ('open', 'sent', 'not_needed', 'ordered', 'replied', 'expired', 'skipped')),  -- skipped = not a follow-up (checked once)
  answered_by uuid,
  answered_by_name text,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (customer_psid, customer_last_at, stage)
);

create index if not exists chat_followups_open_idx on public.chat_followups (status, due_at);

alter table public.chat_followups enable row level security;

-- (applied after the first version) skipped rows: not a follow-up, checked once
alter table public.chat_followups alter column reason drop not null;
alter table public.chat_followups alter column draft set default '';
alter table public.chat_followups alter column customer_said set default '';
alter table public.chat_followups drop constraint if exists chat_followups_status_check;
alter table public.chat_followups add constraint chat_followups_status_check
  check (status in ('open', 'sent', 'not_needed', 'ordered', 'replied', 'expired', 'skipped'));
revoke all on public.chat_followups from anon, authenticated;

alter table public.chatbot_settings add column if not exists last_followup_scan_at timestamptz;

-- Chats where the customer's last message is 3-24 h old and our page (sales or Meta's AI)
-- replied after it. Meta notices and the page's automated messages don't count as replies.
create or replace function public.chat_followup_candidates(
  min_age interval default '3 hours',
  max_age interval default '24 hours'
)
returns table (customer_psid text, customer_name text, last_customer_at timestamptz, last_page_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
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
      and l.message_text !~* '^\s*(your ai agent|you took over|this chat was assigned|lead stage|you are responding|messenger automatically|\[system\])'
      and l.message_text !~* 'replied to your automated welcome message'
      and l.message_text !~* '^hi [^!,]{0,80}[!,]\s*(please let us know|we wanted to follow up|meron po ba kayong additional)'
      and l.message_text !~* 'click "get updates"'
    group by l.customer_psid
  )
  select c.customer_psid, c.customer_name, c.last_customer_at, p.last_page_at
  from c join p on p.customer_psid = c.customer_psid
  where c.last_customer_at < now() - min_age;
$$;

revoke all on function public.chat_followup_candidates(interval, interval) from public, anon, authenticated;
grant execute on function public.chat_followup_candidates(interval, interval) to service_role;

-- conversation_logs had no index on time: the candidate query scanned the whole table
-- (4.9 s, over the API statement limit). Run these one at a time (CONCURRENTLY can't be in
-- a transaction). After: 50 ms.
create index concurrently if not exists conversation_logs_created_at_idx on public.conversation_logs (created_at);
create index concurrently if not exists conversation_logs_psid_created_idx on public.conversation_logs (customer_psid, created_at);
