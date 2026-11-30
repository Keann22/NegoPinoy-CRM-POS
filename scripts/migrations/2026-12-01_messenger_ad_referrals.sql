-- Which ad (or m.me link) a Messenger customer came from (2026-12-01).
-- Saved by the facebook-webhook function from Meta's `referral` data (on a message, the
-- Get Started postback, or a messaging_referral event). The chatbot uses the latest one so
-- "Hm po" / "How much is it?" means the product in the ad.

create table if not exists public.messenger_ad_referrals (
  id uuid primary key default gen_random_uuid(),
  customer_psid text not null,
  event_kind text not null,           -- message | postback | referral
  source text,                        -- ADS, SHORTLINK, CUSTOMER_CHAT_PLUGIN ...
  referral_type text,                 -- OPEN_THREAD ...
  ref text,
  ad_id text,
  ad_title text,
  photo_url text,
  video_url text,
  post_id text,
  ads_product_id text,
  raw jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists messenger_ad_referrals_psid_idx
  on public.messenger_ad_referrals (customer_psid, created_at desc);

-- Server-only (webhook and chatbot use the service role).
alter table public.messenger_ad_referrals enable row level security;
revoke all on public.messenger_ad_referrals from anon, authenticated;
