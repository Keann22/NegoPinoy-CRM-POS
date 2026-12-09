-- Phase 3: Unanswered Handover Watch (2026-12-09)
-- Tracks Meta AI handovers to sales, first real human reply, and order creation.
-- Starts in dry-run mode (handover_watch_popups_enabled = false) for 2 days.

create table if not exists public.chat_handover_watch (
  id uuid primary key default gen_random_uuid(),
  psid text not null,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text,
  transfer_at timestamptz not null,
  transfer_reason text,
  assigned_agent_id uuid,
  assigned_agent_name text,
  first_human_reply_at timestamptz,
  order_id uuid references public.orders(id) on delete set null,
  owner_alerted_at timestamptz,
  agent_alerted_at timestamptz,
  status text not null default 'watching'
    check (status in ('watching', 'replied_no_order', 'ordered', 'dismissed')),
  dry_run boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists chat_handover_watch_psid_transfer_uidx
  on public.chat_handover_watch (psid, transfer_at);

create index if not exists chat_handover_watch_status_idx
  on public.chat_handover_watch (status, transfer_at desc);

alter table public.chat_handover_watch enable row level security;

alter table public.chatbot_settings
  add column if not exists last_handover_watch_scan_at timestamptz,
  add column if not exists handover_watch_popups_enabled boolean not null default false;

notify pgrst, 'reload schema';
