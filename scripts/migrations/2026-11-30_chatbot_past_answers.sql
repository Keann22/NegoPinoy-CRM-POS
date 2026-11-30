-- Library of past answers for the Wais na Nanay chatbot (2026-11-30).
-- Customer question -> the reply a human sales agent sent, from Messenger chats since 2026-08.
-- Built by scripts/build-chatbot-answer-library.ts; searched by chatbot-past-answers-service.ts.
-- Personal and order details are dropped and names replaced with [name] before saving.

create table if not exists public.chatbot_past_answers (
  id uuid primary key default gen_random_uuid(),
  customer_psid text not null,
  question text not null,
  answer text not null,
  asked_at timestamptz not null,
  answered_at timestamptz not null,
  reply_minutes integer,
  answer_uses integer not null default 1,
  answer_hash text not null,
  pair_hash text not null unique,
  embedding halfvec(768),
  created_at timestamptz not null default now()
);

-- No vector index on purpose: an HNSW index was 28 MB with ~15k rows and the database is near
-- 500 MB; an exact scan takes 30-60 ms warm. Add one only if the table grows past ~100k rows.
create index if not exists chatbot_past_answers_answered_at_idx on public.chatbot_past_answers (answered_at);
create index if not exists chatbot_past_answers_answer_hash_idx on public.chatbot_past_answers (answer_hash);

-- Server-only: no policies, so only the service role reads it directly. Staff screens go
-- through the function below.
alter table public.chatbot_past_answers enable row level security;
revoke all on public.chatbot_past_answers from anon, authenticated;

create or replace function public.match_chatbot_past_answers(
  query_embedding halfvec(768),
  match_count integer default 16,
  exclude_psid text default null
)
returns table (
  id uuid,
  question text,
  answer text,
  answered_at timestamptz,
  answer_uses integer,
  answer_hash text,
  similarity double precision
)
language plpgsql
security definer
set search_path = public
as $$
begin
  set local hnsw.ef_search = 100;
  return query
  select a.id, a.question, a.answer, a.answered_at, a.answer_uses, a.answer_hash,
    1 - (a.embedding <=> query_embedding) as similarity
  from chatbot_past_answers a
  where a.embedding is not null
    and (exclude_psid is null or a.customer_psid <> exclude_psid)
  order by a.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 50);
end;
$$;

revoke all on function public.match_chatbot_past_answers(halfvec, integer, text) from public, anon;
grant execute on function public.match_chatbot_past_answers(halfvec, integer, text) to authenticated, service_role;
