alter table public.chatbot_replies
  add column if not exists checker_verdict text,          -- 'ok' | 'fix' | 'hold' | null
  add column if not exists checker_problems jsonb,        -- [{code, detail, severity, layer}]
  add column if not exists checker_source text,           -- 'rules_only' | 'rules+ai' | 'ai_error' | 'skipped'
  add column if not exists checker_blocked boolean not null default false,
  add column if not exists checker_tokens_in integer,
  add column if not exists checker_tokens_out integer;

alter table public.chatbot_settings
  add column if not exists answer_checker_mode text not null default 'shadow'
    check (answer_checker_mode in ('off', 'shadow', 'enforce')),
  add column if not exists answer_checker_daily_cap integer not null default 300;
