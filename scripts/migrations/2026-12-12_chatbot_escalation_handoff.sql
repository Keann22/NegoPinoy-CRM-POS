-- Chatbot Escalation Handoff (2026-12-12)
alter table public.chatbot_settings
  add column if not exists escalation_handoff_send_enabled boolean not null default true,
  add column if not exists escalation_handoff_message text not null default 'Hello po! Sandali lang po, ipinasa ko na po ang inyong tanong sa aming sales team para masagot kayo nang tama at kumpleto. Salamat po sa pasensya!',
  add column if not exists escalation_telegram_enabled boolean not null default false,
  add column if not exists escalate_draft_only_topics boolean not null default true;

alter table public.chatbot_replies
  add column if not exists handoff_sent_at timestamptz,
  add column if not exists handoff_meta jsonb;

alter table public.chat_handover_watch
  add column if not exists source text not null default 'meta_ai'
    check (source in ('meta_ai', 'crm_chatbot')),
  add column if not exists escalation_reason text;

insert into public.messenger_ai_action_rules (
  action_type, label, phase, mode, enabled, show_in_sales_tasks, show_sales_popup, min_confidence
) values (
  'chatbot_escalation', 'Needs Sales Reply (Chatbot Handoff)', 2, 'stage_confirm', true, true, false, 0.50
)
on conflict (action_type) do nothing;

notify pgrst, 'reload schema';
