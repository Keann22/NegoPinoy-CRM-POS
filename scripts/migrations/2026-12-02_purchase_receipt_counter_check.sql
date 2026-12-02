-- Add owner counter-check sign-off columns to purchase_receipts and index created_at DESC.
ALTER TABLE public.purchase_receipts
  ADD COLUMN IF NOT EXISTS checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS checked_by_id uuid,
  ADD COLUMN IF NOT EXISTS checked_by_name text,
  ADD COLUMN IF NOT EXISTS check_note text;

CREATE INDEX IF NOT EXISTS purchase_receipts_created_at_idx
  ON public.purchase_receipts (created_at DESC);
