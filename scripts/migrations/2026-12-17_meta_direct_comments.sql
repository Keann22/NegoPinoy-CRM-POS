-- Meta Direct Post Comments source tracking (2026-12-17)
alter table public.pancake_post_comments
  add column if not exists source text not null default 'pancake'
  check (source in ('pancake', 'meta'));

create index if not exists pancake_post_comments_source_idx
  on public.pancake_post_comments (source, commented_at desc);
