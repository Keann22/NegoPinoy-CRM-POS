-- Messenger Product-Link Ordering & Hybrid Verification (Option A)
-- Staging table for customer web cart orders + chatbot settings columns.

create table if not exists public.messenger_shop_orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null unique,
  idempotency_key text unique,
  psid text,
  customer_id uuid references public.customers(id) on delete set null,
  assigned_agent_id uuid,
  assigned_agent_name text,
  source_channel text not null default 'messenger_link'
    check (source_channel in ('sales_link', 'chatbot_link', 'direct_shop', 'messenger_link')),
  link_sent_by_id uuid,
  link_sent_by_name text,
  status text not null default 'pending_confirmation'
    check (status in ('pending_confirmation', 'customer_confirmed', 'needs_attention', 'converted', 'cancelled')),
  items_json jsonb not null default '[]'::jsonb,
  payment_type text not null
    check (payment_type in ('COD', 'Lay-away', 'Installment', 'Full Payment')),
  include_insurance boolean not null default true,
  subtotal numeric(12,2) not null default 0,
  insurance_fee numeric(12,2) not null default 0,
  estimated_total numeric(12,2) not null default 0,
  receiver_name text not null,
  receiver_phone text not null,
  delivery_address text not null,
  customer_note text,
  used_saved_details boolean not null default false,
  verification_checks_json jsonb not null default '{}'::jsonb,
  messenger_confirm_status text not null default 'pending'
    check (messenger_confirm_status in ('pending', 'sent', 'blocked_24h', 'no_psid', 'failed')),
  messenger_confirm_sent_at timestamptz,
  messenger_confirm_mid text,
  messenger_confirm_error text,
  customer_confirmed_at timestamptz,
  customer_confirmed_via text
    check (customer_confirmed_via is null or customer_confirmed_via in ('chatbot', 'staff', 'direct_reply')),
  customer_reply_excerpt text,
  converted_order_id uuid references public.orders(id) on delete set null,
  conversion_mode text
    check (conversion_mode is null or conversion_mode in ('new_order', 'added_to_existing')),
  reviewed_by_id uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_messenger_shop_orders_psid_status
  on public.messenger_shop_orders (psid, status, created_at desc);

create index if not exists idx_messenger_shop_orders_customer
  on public.messenger_shop_orders (customer_id, created_at desc);

create index if not exists idx_messenger_shop_orders_status_created
  on public.messenger_shop_orders (status, created_at desc);

alter table public.messenger_shop_orders enable row level security;
revoke all on public.messenger_shop_orders from anon, authenticated;

alter table public.chatbot_settings
  add column if not exists shop_links_enabled boolean not null default true,
  add column if not exists shop_auto_create_suki_cod boolean not null default false,
  add column if not exists shop_base_url text;
