ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS fee_type text
    CHECK (fee_type IN ('shipping_fee', 'late_penalty', 'tip')),
  ADD COLUMN IF NOT EXISTS fee_amount numeric(12,2) NOT NULL DEFAULT 0
    CHECK (fee_amount >= 0);

COMMENT ON COLUMN public.payments.fee_type IS
  'Optional non-item fee bundled in this payment: shipping_fee, late_penalty, or tip.';
COMMENT ON COLUMN public.payments.fee_amount IS
  'Portion of payments.amount allocated to fee_type (never exceeds amount; never creates store credit).';
