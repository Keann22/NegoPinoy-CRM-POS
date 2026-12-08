-- Irregular Count Monitor (owner, 2026-12-09): remember which flags the owners
-- already looked at ("Reviewed") or sent to Recount, so the Owner To-Do line
-- "Review irregular stock counts" clears once handled instead of staying red
-- for 7 days. flag_id is the monitor's stable flag id:
--   rapid:<first count id>, conflict:<first id>:<second id>, single:<count id>.
create table if not exists public.irregular_count_reviews (
  flag_id text primary key,
  flag_kind text not null check (flag_kind in ('rapid', 'conflict', 'single')),
  product_id uuid,
  flagged_at timestamptz not null,
  outcome text not null check (outcome in ('reviewed', 'recount')),
  reviewed_by_id uuid,
  reviewed_by_name text,
  reviewed_at timestamptz not null default now()
);
create index if not exists irregular_count_reviews_flagged_at on public.irregular_count_reviews (flagged_at);
-- Server (service role) only.
alter table public.irregular_count_reviews enable row level security;
