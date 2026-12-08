-- Prevent newly inserted products that omit stock_level from defaulting to 999 fake units.
ALTER TABLE public.products ALTER COLUMN stock_level SET DEFAULT 0;
