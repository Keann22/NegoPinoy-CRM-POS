-- Chatbot Soft Handover: pending questions on chatbot_sessions (2026-12-18)
alter table public.chatbot_sessions
  add column if not exists pending_handoff_json jsonb;

notify pgrst, 'reload schema';
