alter table public.chatbot_settings
  add column if not exists staff_off_sundays boolean not null default true,
  add column if not exists staff_non_working_days_json jsonb not null default '[]'::jsonb,
  add column if not exists off_day_escalation_message text not null default '';
