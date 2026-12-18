-- Chatbot Issue Reports & Private Screenshot Bucket (2026-12-18)
create table if not exists public.chatbot_issue_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'in_progress', 'fixed', 'dismissed')),
  category text not null check (category in (
    'wrong_price',
    'wrong_product',
    'wrong_policy',
    'missed_question',
    'should_have_handed_off',
    'handed_off_too_early',
    'awkward_tone',
    'missing_spec',
    'meta_ai_issue',
    'other'
  )),
  note text,
  psid text,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text,
  chatbot_reply_id uuid references public.chatbot_replies(id) on delete set null,
  source text not null default 'header',
  reporter_id uuid,
  reporter_name text not null,
  chat_snapshot_json jsonb not null default '[]'::jsonb,
  bot_reply_snapshot_json jsonb,
  screenshot_path text,
  resolution_note text,
  resolved_by_name text,
  resolved_at timestamptz
);

create index if not exists idx_chatbot_issue_reports_status_created
  on public.chatbot_issue_reports (status, created_at desc);

create index if not exists idx_chatbot_issue_reports_psid
  on public.chatbot_issue_reports (psid)
  where psid is not null;

alter table public.chatbot_issue_reports enable row level security;

revoke all on public.chatbot_issue_reports from anon, authenticated;
grant all on public.chatbot_issue_reports to service_role;

insert into storage.buckets (id, name, public)
values ('chatbot-report-screenshots', 'chatbot-report-screenshots', false)
on conflict (id) do nothing;

notify pgrst, 'reload schema';
