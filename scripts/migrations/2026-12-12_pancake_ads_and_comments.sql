-- Pancake Ad Attribution & Post Comments Integration (Level 1 + Level 2) (2026-12-12)
-- Caches Pancake ad/post metadata (never storing comment_paging / tokens), tracks post comments
-- with AI public+PM drafts, and extends chatbot_settings & messenger_ad_referrals.

create table if not exists public.pancake_ad_post_cache (
  cache_key text primary key,
  kind text not null check (kind in ('ad', 'post')),
  external_id text not null,
  title text,
  campaign_name text,
  caption text,
  image_url text,
  permalink_url text,
  updated_at timestamptz not null default now()
);

alter table public.pancake_ad_post_cache enable row level security;
revoke all on public.pancake_ad_post_cache from anon, authenticated;

create table if not exists public.pancake_post_comments (
  id uuid primary key default gen_random_uuid(),
  pancake_conversation_id text not null,
  pancake_message_id text not null unique,
  post_id text not null,
  customer_psid text not null,
  customer_name text,
  comment_text text not null,
  attachment_url text,
  commented_at timestamptz not null,
  is_hidden boolean not null default false,
  can_reply_privately boolean not null default true,
  post_caption text,
  post_image_url text,
  post_permalink_url text,
  ad_id text,
  ad_campaign_name text,
  ai_intent text,
  ai_confidence numeric(4,3),
  ai_reasoning text,
  ai_should_escalate boolean not null default false,
  ai_should_send_pm boolean not null default false,
  ai_public_reply_draft text,
  ai_pm_reply_draft text,
  ai_generated_at timestamptz,
  public_reply_text text,
  public_reply_sent_at timestamptz,
  public_reply_mid text,
  public_reply_sent_by text,
  pm_reply_text text,
  pm_reply_sent_at timestamptz,
  pm_reply_mid text,
  pm_reply_sent_by text,
  pm_channel text,
  status text not null default 'new' check (
    status in ('new', 'drafted', 'replied_public', 'replied_pm', 'replied_both', 'dismissed', 'escalated')
  ),
  delivery_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pancake_post_comments_psid_idx
  on public.pancake_post_comments (customer_psid, commented_at desc);

create index if not exists pancake_post_comments_status_idx
  on public.pancake_post_comments (status, commented_at desc);

create index if not exists pancake_post_comments_post_idx
  on public.pancake_post_comments (post_id, commented_at desc);

alter table public.pancake_post_comments enable row level security;
revoke all on public.pancake_post_comments from anon, authenticated;

alter table public.chatbot_settings
  add column if not exists comment_ai_enabled boolean not null default true,
  add column if not exists comment_auto_reply_public boolean not null default false,
  add column if not exists comment_auto_send_pm boolean not null default false,
  add column if not exists comment_min_confidence numeric(4,3) not null default 0.80;

alter table public.messenger_ad_referrals
  add column if not exists campaign_name text,
  add column if not exists post_caption text,
  add column if not exists clicked_at timestamptz;
