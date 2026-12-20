-- Live Test Sample (No PO) tracking for Pinduoduo & Shopee orders

ALTER TABLE public.pdd_sync_price_reviews
  DROP CONSTRAINT IF EXISTS pdd_sync_price_reviews_status_check;

ALTER TABLE public.pdd_sync_price_reviews
  ADD CONSTRAINT pdd_sync_price_reviews_status_check
  CHECK (status IN ('pending', 'applied', 'matched', 'dismissed', 'sample'));

ALTER TABLE public.inbound_parcels
  ADD COLUMN IF NOT EXISTS sample_review_id uuid NULL
  REFERENCES public.pdd_sync_price_reviews(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_inbound_parcels_sample_review
  ON public.inbound_parcels (sample_review_id)
  WHERE sample_review_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_inbound_parcels_sample_tracking
  ON public.inbound_parcels (sample_review_id, lower(trim(china_tracking_no)))
  WHERE sample_review_id IS NOT NULL AND china_tracking_no IS NOT NULL;
