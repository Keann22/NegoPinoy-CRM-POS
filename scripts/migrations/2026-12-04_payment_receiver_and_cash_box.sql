-- Migration: Multi-account payment receiver verification + Office Cash Box (Czary & backup Jas)
-- Date: 2026-12-04

-- 1. Extend payments with receiver verification & cashier tracking columns
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS receiver_check_status TEXT,
  ADD COLUMN IF NOT EXISTS receiver_matched_account TEXT,
  ADD COLUMN IF NOT EXISTS receiver_detected_value TEXT,
  ADD COLUMN IF NOT EXISTS cashier_status TEXT,
  ADD COLUMN IF NOT EXISTS cashier_confirmed_by UUID,
  ADD COLUMN IF NOT EXISTS cashier_confirmed_by_name TEXT,
  ADD COLUMN IF NOT EXISTS cashier_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cash_turnover_id UUID;

CREATE INDEX IF NOT EXISTS idx_payments_receiver_check_status
  ON public.payments (receiver_check_status)
  WHERE receiver_check_status IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_cashier_status
  ON public.payments (cashier_status)
  WHERE cashier_status IS NOT NULL;

-- 2. Cash turnovers (Czary / Jas -> Owner or Bank deposit)
CREATE TABLE IF NOT EXISTS public.office_cash_turnovers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  destination TEXT NOT NULL,
  proof_url TEXT,
  notes TEXT,
  covered_payment_ids UUID[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending_owner' CHECK (status IN ('pending_owner', 'confirmed', 'rejected')),
  submitted_by UUID,
  submitted_by_name TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_by UUID,
  confirmed_by_name TEXT,
  confirmed_at TIMESTAMPTZ,
  rejection_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_office_cash_turnovers_status
  ON public.office_cash_turnovers (status, submitted_at DESC);

-- 3. Immutable office cash ledger
CREATE TABLE IF NOT EXISTS public.office_cash_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  entry_type TEXT NOT NULL CHECK (
    entry_type IN ('opening_balance', 'walkin_cash_in', 'cash_topup', 'cash_expense', 'owner_turnover', 'count_adjustment')
  ),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  category TEXT,
  description TEXT,
  proof_url TEXT,
  payment_id UUID REFERENCES public.payments(id) ON DELETE SET NULL,
  order_id UUID,
  turnover_id UUID REFERENCES public.office_cash_turnovers(id) ON DELETE SET NULL,
  expense_id UUID,
  owner_expense_status TEXT CHECK (owner_expense_status IS NULL OR owner_expense_status IN ('pending', 'posted', 'cash_box_only')),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'voided')),
  recorded_by UUID,
  recorded_by_name TEXT NOT NULL,
  verified_by UUID,
  verified_by_name TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_office_cash_ledger_entry_date
  ON public.office_cash_ledger (entry_date DESC, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS ux_office_cash_ledger_walkin_payment
  ON public.office_cash_ledger (payment_id)
  WHERE entry_type = 'walkin_cash_in' AND status = 'confirmed';

CREATE UNIQUE INDEX IF NOT EXISTS ux_office_cash_ledger_turnover
  ON public.office_cash_ledger (turnover_id)
  WHERE entry_type = 'owner_turnover' AND status = 'confirmed';

-- 4. End-of-day drawer counts
CREATE TABLE IF NOT EXISTS public.office_cash_counts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  counted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expected_balance NUMERIC(12,2) NOT NULL,
  actual_balance NUMERIC(12,2) NOT NULL,
  variance NUMERIC(12,2) NOT NULL,
  notes TEXT,
  counted_by UUID,
  counted_by_name TEXT NOT NULL,
  owner_acknowledged_by UUID,
  owner_acknowledged_by_name TEXT,
  owner_acknowledged_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_office_cash_counts_counted_at
  ON public.office_cash_counts (counted_at DESC);

-- 5. Lock down RLS (no public/anon access; all access via service-role API routes after app_metadata checks)
ALTER TABLE public.office_cash_turnovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.office_cash_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.office_cash_counts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.office_cash_turnovers FROM anon, public;
REVOKE ALL ON public.office_cash_ledger FROM anon, public;
REVOKE ALL ON public.office_cash_counts FROM anon, public;
