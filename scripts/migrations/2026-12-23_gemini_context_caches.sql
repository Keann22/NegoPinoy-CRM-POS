-- Explicit Gemini context cache metadata shared across Vercel serverless instances.
-- Server-side service_role access only (no anon/authenticated grants).

CREATE TABLE IF NOT EXISTS public.gemini_context_caches (
  cache_key text NOT NULL,
  model text NOT NULL,
  content_hash text NOT NULL,
  cache_name text NOT NULL,
  token_count integer,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cache_key, model, content_hash)
);

CREATE INDEX IF NOT EXISTS gemini_context_caches_expires_at_idx
  ON public.gemini_context_caches (expires_at);

ALTER TABLE public.gemini_context_caches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.gemini_context_caches FROM anon, authenticated;
