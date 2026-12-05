-- PDD Sync v2.1: Unencoded / missed PDD order alerts & 1-click PO encoding (2026-12-05)

ALTER TABLE public.pdd_sync_price_reviews
  ADD COLUMN IF NOT EXISTS china_tracking_nos text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS ph_tracking_nos text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS status_text text;

ALTER TABLE public.pdd_sync_price_reviews
  DROP CONSTRAINT IF EXISTS pdd_sync_price_reviews_kind_check;

ALTER TABLE public.pdd_sync_price_reviews
  ADD CONSTRAINT pdd_sync_price_reviews_kind_check
  CHECK (kind IN ('price_diff', 'unmatched_product', 'missing_order'));
