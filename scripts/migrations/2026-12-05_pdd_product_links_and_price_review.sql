-- PDD Sync v2: FX rate settings, permanent goods_id/sku_id -> product links,
-- and RMB->PHP price diff / unmatched product review queue (2026-12-05)

CREATE TABLE IF NOT EXISTS public.pdd_sync_settings (
  key text PRIMARY KEY,
  value_num numeric(10,4) NOT NULL DEFAULT 8.20,
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pdd_sync_settings (key, value_num, updated_by_name)
VALUES ('cny_to_php_rate', 8.20, 'System')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.pdd_product_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pdd_goods_id text NOT NULL,
  pdd_sku_id text NOT NULL DEFAULT '',
  pdd_goods_name text,
  pdd_spec text,
  pdd_thumb_url text,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  last_unit_price_cny numeric(12,2),
  last_unit_price_php numeric(12,2),
  last_fx_rate numeric(10,4),
  source text NOT NULL DEFAULT 'auto_from_po' CHECK (source IN ('auto_from_po', 'manual_match')),
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pdd_goods_id, pdd_sku_id)
);

CREATE TABLE IF NOT EXISTS public.pdd_sync_price_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_order_no text NOT NULL,
  pdd_goods_id text,
  pdd_sku_id text NOT NULL DEFAULT '',
  pdd_goods_name text,
  pdd_spec text,
  pdd_thumb_url text,
  qty integer NOT NULL DEFAULT 1,
  unit_price_cny numeric(12,2),
  total_amount_cny numeric(12,2),
  fx_rate numeric(10,4) NOT NULL DEFAULT 8.20,
  unit_price_php numeric(12,2),
  po_id uuid REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
  po_item_id uuid REFERENCES public.purchase_order_items(id) ON DELETE SET NULL,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  current_crm_price_php numeric(12,2),
  kind text NOT NULL CHECK (kind IN ('price_diff', 'unmatched_product')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'matched', 'dismissed')),
  resolved_by_name text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform_order_no, pdd_sku_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_pdd_product_links_product_id
  ON public.pdd_product_links (product_id);

CREATE INDEX IF NOT EXISTS idx_pdd_sync_price_reviews_status_kind
  ON public.pdd_sync_price_reviews (status, kind, created_at DESC);

ALTER TABLE public.pdd_sync_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pdd_product_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pdd_sync_price_reviews ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pdd_sync_settings' AND policyname = 'pdd_sync_settings_mgmt_all'
  ) THEN
    CREATE POLICY pdd_sync_settings_mgmt_all ON public.pdd_sync_settings
      FOR ALL TO authenticated
      USING (public.is_management_jwt())
      WITH CHECK (public.is_management_jwt());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pdd_product_links' AND policyname = 'pdd_product_links_mgmt_all'
  ) THEN
    CREATE POLICY pdd_product_links_mgmt_all ON public.pdd_product_links
      FOR ALL TO authenticated
      USING (public.is_management_jwt())
      WITH CHECK (public.is_management_jwt());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pdd_sync_price_reviews' AND policyname = 'pdd_sync_price_reviews_mgmt_all'
  ) THEN
    CREATE POLICY pdd_sync_price_reviews_mgmt_all ON public.pdd_sync_price_reviews
      FOR ALL TO authenticated
      USING (public.is_management_jwt())
      WITH CHECK (public.is_management_jwt());
  END IF;
END $$;

REVOKE ALL ON public.pdd_sync_settings FROM anon;
REVOKE ALL ON public.pdd_product_links FROM anon;
REVOKE ALL ON public.pdd_sync_price_reviews FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pdd_sync_settings TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pdd_product_links TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pdd_sync_price_reviews TO authenticated, service_role;
