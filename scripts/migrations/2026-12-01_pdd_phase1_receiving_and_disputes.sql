-- Phase 1: Pinduoduo Scan-to-Unbox Receiving, Split-to-Merge Parcel Tracking & Refund Guard
-- Date: 2026-12-01
-- Notes:
--   - Does NOT alter RLS on existing legacy tables.
--   - All role checks use app_metadata (never user_metadata).
--   - Storage bucket `unboxing-proofs` is private (public = false).

-- 1. Private Storage Bucket for unboxing & waybill proof photos
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'unboxing-proofs',
  'unboxing-proofs',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
ON CONFLICT (id) DO NOTHING;

-- 2. JWT Role Helper Functions (app_metadata ONLY)
CREATE OR REPLACE FUNCTION public.jwt_staff_roles()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT lower(trim(r))
      FROM jsonb_array_elements_text(
        CASE
          WHEN jsonb_typeof(auth.jwt() -> 'app_metadata' -> 'roles') = 'array'
            THEN auth.jwt() -> 'app_metadata' -> 'roles'
          WHEN jsonb_typeof(auth.jwt() -> 'app_metadata' -> 'role') = 'string'
            THEN jsonb_build_array(auth.jwt() -> 'app_metadata' ->> 'role')
          ELSE '[]'::jsonb
        END
      ) AS r
      WHERE trim(r) <> ''
    ),
    ARRAY[]::text[]
  );
$$;

CREATE OR REPLACE FUNCTION public.is_management_jwt()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.jwt_staff_roles() && ARRAY['owner', 'admin'];
$$;

CREATE OR REPLACE FUNCTION public.is_inventory_or_management_jwt()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.jwt_staff_roles() && ARRAY[
    'owner',
    'admin',
    'inventory',
    'inventory staff',
    'inventory_staff',
    'inventory-staff',
    'staff'
  ];
$$;

REVOKE ALL ON FUNCTION public.jwt_staff_roles() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_management_jwt() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_inventory_or_management_jwt() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.jwt_staff_roles() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_management_jwt() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_inventory_or_management_jwt() TO authenticated, service_role;

-- Storage policies for unboxing-proofs
DROP POLICY IF EXISTS "unboxing_proofs_select" ON storage.objects;
CREATE POLICY "unboxing_proofs_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'unboxing-proofs' AND public.is_inventory_or_management_jwt());

DROP POLICY IF EXISTS "unboxing_proofs_insert" ON storage.objects;
CREATE POLICY "unboxing_proofs_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'unboxing-proofs' AND public.is_inventory_or_management_jwt());

-- 3. New Tables

CREATE TABLE IF NOT EXISTS public.inbound_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ph_tracking_no text NOT NULL UNIQUE,
  courier text NOT NULL DEFAULT 'J&T Express',
  status text NOT NULL DEFAULT 'in_transit'
    CHECK (status IN ('in_transit', 'delivered', 'unboxing', 'completed', 'discrepancy')),
  warehouse_id uuid REFERENCES public.warehouses(id),
  outer_photo_path text,
  delivered_at timestamptz,
  unboxed_by_id uuid,
  unboxed_by_name text,
  unboxed_at timestamptz,
  completed_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inbound_parcels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  china_tracking_no text,
  platform text NOT NULL DEFAULT 'Pinduoduo',
  platform_order_no text,
  po_id uuid REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  package_id uuid REFERENCES public.inbound_packages(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'expected'
    CHECK (status IN ('expected', 'in_bag', 'unboxed', 'partial_split', 'missing_from_bag', 'discrepancy')),
  label_photo_path text,
  scanned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inbound_parcels_package_id
  ON public.inbound_parcels (package_id);
CREATE INDEX IF NOT EXISTS idx_inbound_parcels_po_id
  ON public.inbound_parcels (po_id);
CREATE INDEX IF NOT EXISTS idx_inbound_parcels_china_tracking
  ON public.inbound_parcels (lower(trim(china_tracking_no)))
  WHERE china_tracking_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inbound_parcels_platform_order
  ON public.inbound_parcels (lower(trim(platform_order_no)))
  WHERE platform_order_no IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.inbound_parcel_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id uuid NOT NULL REFERENCES public.inbound_parcels(id) ON DELETE CASCADE,
  po_item_id uuid REFERENCES public.purchase_order_items(id) ON DELETE SET NULL,
  product_id uuid NOT NULL REFERENCES public.products(id),
  expected_qty integer NOT NULL DEFAULT 0 CHECK (expected_qty >= 0),
  received_qty integer NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  damaged_qty integer NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  wrong_item_qty integer NOT NULL DEFAULT 0 CHECK (wrong_item_qty >= 0),
  condition text NOT NULL DEFAULT 'pending'
    CHECK (condition IN ('pending', 'exact_match', 'short', 'over', 'damaged', 'wrong_item', 'split_waiting')),
  is_split_waiting boolean NOT NULL DEFAULT false,
  movement_id uuid REFERENCES public.inventory_movements(id) ON DELETE SET NULL,
  unbox_photo_paths text[] NOT NULL DEFAULT '{}',
  notes text,
  verified_by_id uuid,
  verified_by_name text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_inbound_parcel_items_parcel_po_item
  ON public.inbound_parcel_items (parcel_id, po_item_id)
  WHERE po_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inbound_parcel_items_product_id
  ON public.inbound_parcel_items (product_id);

CREATE TABLE IF NOT EXISTS public.pdd_dispute_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_issue_id uuid REFERENCES public.order_issues(id) ON DELETE SET NULL,
  po_id uuid REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
  po_item_id uuid REFERENCES public.purchase_order_items(id) ON DELETE SET NULL,
  parcel_id uuid REFERENCES public.inbound_parcels(id) ON DELETE SET NULL,
  parcel_item_id uuid REFERENCES public.inbound_parcel_items(id) ON DELETE SET NULL,
  package_id uuid REFERENCES public.inbound_packages(id) ON DELETE SET NULL,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  platform_order_no text,
  china_tracking_no text,
  ph_tracking_no text,
  claim_type text NOT NULL
    CHECK (claim_type IN ('shortage', 'wrong_item', 'damaged', 'missing_from_bag', 'never_arrived')),
  fault_party text NOT NULL DEFAULT 'unknown'
    CHECK (fault_party IN ('merchant', 'consolidator_ph', 'unknown')),
  expected_qty integer NOT NULL DEFAULT 0,
  received_qty integer NOT NULL DEFAULT 0,
  shortage_qty integer GENERATED ALWAYS AS (GREATEST(0, expected_qty - received_qty)) STORED,
  affected_qty integer NOT NULL DEFAULT 0,
  estimated_loss_php numeric(12, 2) NOT NULL DEFAULT 0,
  refunded_amount_php numeric(12, 2) NOT NULL DEFAULT 0,
  proof_photo_paths text[] NOT NULL DEFAULT '{}',
  delivered_at timestamptz,
  dispute_deadline_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'submitted_pdd', 'escalated', 'refunded', 'rejected', 'closed')),
  dispute_notes text,
  created_by_name text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pdd_dispute_claims_status
  ON public.pdd_dispute_claims (status);
CREATE INDEX IF NOT EXISTS idx_pdd_dispute_claims_deadline
  ON public.pdd_dispute_claims (dispute_deadline_at);
CREATE INDEX IF NOT EXISTS idx_pdd_dispute_claims_parcel_item
  ON public.pdd_dispute_claims (parcel_item_id);
CREATE INDEX IF NOT EXISTS idx_pdd_dispute_claims_package
  ON public.pdd_dispute_claims (package_id);

-- 4. RLS & Grants
ALTER TABLE public.inbound_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbound_parcels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbound_parcel_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pdd_dispute_claims ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.inbound_packages FROM PUBLIC, anon;
REVOKE ALL ON public.inbound_parcels FROM PUBLIC, anon;
REVOKE ALL ON public.inbound_parcel_items FROM PUBLIC, anon;
REVOKE ALL ON public.pdd_dispute_claims FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.inbound_packages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inbound_parcels TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inbound_parcel_items TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pdd_dispute_claims TO authenticated;

DROP POLICY IF EXISTS "inbound_packages_staff_rw" ON public.inbound_packages;
CREATE POLICY "inbound_packages_staff_rw"
  ON public.inbound_packages FOR ALL TO authenticated
  USING (public.is_inventory_or_management_jwt())
  WITH CHECK (public.is_inventory_or_management_jwt());

DROP POLICY IF EXISTS "inbound_packages_mgmt_del" ON public.inbound_packages;
CREATE POLICY "inbound_packages_mgmt_del"
  ON public.inbound_packages FOR DELETE TO authenticated
  USING (public.is_management_jwt());

DROP POLICY IF EXISTS "inbound_parcels_staff_rw" ON public.inbound_parcels;
CREATE POLICY "inbound_parcels_staff_rw"
  ON public.inbound_parcels FOR ALL TO authenticated
  USING (public.is_inventory_or_management_jwt())
  WITH CHECK (public.is_inventory_or_management_jwt());

DROP POLICY IF EXISTS "inbound_parcels_mgmt_del" ON public.inbound_parcels;
CREATE POLICY "inbound_parcels_mgmt_del"
  ON public.inbound_parcels FOR DELETE TO authenticated
  USING (public.is_management_jwt());

DROP POLICY IF EXISTS "inbound_parcel_items_staff_rw" ON public.inbound_parcel_items;
CREATE POLICY "inbound_parcel_items_staff_rw"
  ON public.inbound_parcel_items FOR ALL TO authenticated
  USING (public.is_inventory_or_management_jwt())
  WITH CHECK (public.is_inventory_or_management_jwt());

DROP POLICY IF EXISTS "inbound_parcel_items_mgmt_del" ON public.inbound_parcel_items;
CREATE POLICY "inbound_parcel_items_mgmt_del"
  ON public.inbound_parcel_items FOR DELETE TO authenticated
  USING (public.is_management_jwt());

DROP POLICY IF EXISTS "pdd_dispute_claims_mgmt_only" ON public.pdd_dispute_claims;
CREATE POLICY "pdd_dispute_claims_mgmt_only"
  ON public.pdd_dispute_claims FOR ALL TO authenticated
  USING (public.is_management_jwt())
  WITH CHECK (public.is_management_jwt());

-- 5. Idempotent Backfill of Open china_import POs (with actual open purchase_order_items)
DO $$
DECLARE
  v_unit1_id uuid;
BEGIN
  SELECT id INTO v_unit1_id FROM public.warehouses WHERE code = 'UNIT1' LIMIT 1;

  -- Upsert PH consolidated packages for open china_import POs whose tracking_no is a PH waybill
  INSERT INTO public.inbound_packages (ph_tracking_no, courier, status, warehouse_id, delivered_at)
  SELECT DISTINCT ON (upper(trim(po.tracking_no)))
    trim(po.tracking_no) AS ph_tracking_no,
    CASE
      WHEN upper(trim(po.tracking_no)) ~ '^(SPEPH|PH)' THEN 'Shopee Xpress'
      ELSE 'J&T Express'
    END AS courier,
    CASE
      WHEN bool_or(po.tracking_stage = 'delivered') THEN 'delivered'
      ELSE 'in_transit'
    END AS status,
    v_unit1_id AS warehouse_id,
    MAX(CASE WHEN po.tracking_stage = 'delivered' THEN COALESCE(po.tracking_stage_at, now()) ELSE NULL END) AS delivered_at
  FROM public.purchase_orders po
  WHERE po.tracking_route = 'china_import'
    AND COALESCE(po.notes, '') <> 'STAFF_DRAFT'
    AND po.tracking_no IS NOT NULL
    AND trim(po.tracking_no) <> ''
    AND (
      trim(po.tracking_no) ~ '^91[0-9]{10}$'
      OR trim(po.tracking_no) ~ '^(11|75|78|82|98)[0-9]{9,11}$'
      OR upper(trim(po.tracking_no)) ~ '^(SPEPH|PH)[A-Z0-9]{8,}$'
    )
    AND EXISTS (
      SELECT 1 FROM public.purchase_order_items poi
      WHERE poi.po_id = po.id
        AND poi.status = 'pending_receipt'
        AND poi.expected_qty > COALESCE(poi.received_qty, 0)
    )
  GROUP BY upper(trim(po.tracking_no)), trim(po.tracking_no)
  ON CONFLICT (ph_tracking_no) DO NOTHING;

  -- Insert 1 inbound_parcels row per open china_import PO (skipping already-backfilled POs)
  INSERT INTO public.inbound_parcels (
    china_tracking_no,
    platform,
    platform_order_no,
    po_id,
    supplier_id,
    package_id,
    status
  )
  SELECT
    CASE
      WHEN po.tracking_no IS NOT NULL
        AND trim(po.tracking_no) <> ''
        AND NOT (
          trim(po.tracking_no) ~ '^91[0-9]{10}$'
          OR trim(po.tracking_no) ~ '^(11|75|78|82|98)[0-9]{9,11}$'
          OR upper(trim(po.tracking_no)) ~ '^(SPEPH|PH)[A-Z0-9]{8,}$'
        )
        THEN trim(po.tracking_no)
      ELSE NULL
    END AS china_tracking_no,
    'Pinduoduo' AS platform,
    NULLIF(trim(po.platform_order_no), '') AS platform_order_no,
    po.id AS po_id,
    (
      SELECT poi.supplier_id
      FROM public.purchase_order_items poi
      WHERE poi.po_id = po.id AND poi.supplier_id IS NOT NULL
      ORDER BY poi.created_at ASC
      LIMIT 1
    ) AS supplier_id,
    pkg.id AS package_id,
    CASE WHEN pkg.id IS NOT NULL THEN 'in_bag' ELSE 'expected' END AS status
  FROM public.purchase_orders po
  LEFT JOIN public.inbound_packages pkg
    ON lower(trim(pkg.ph_tracking_no)) = lower(trim(po.tracking_no))
  WHERE po.tracking_route = 'china_import'
    AND COALESCE(po.notes, '') <> 'STAFF_DRAFT'
    AND EXISTS (
      SELECT 1 FROM public.purchase_order_items poi
      WHERE poi.po_id = po.id
        AND poi.status = 'pending_receipt'
        AND poi.expected_qty > COALESCE(poi.received_qty, 0)
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.inbound_parcels ip WHERE ip.po_id = po.id
    );

  -- Insert 1 inbound_parcel_items row per open purchase_order_items line
  INSERT INTO public.inbound_parcel_items (
    parcel_id,
    po_item_id,
    product_id,
    expected_qty,
    received_qty,
    condition
  )
  SELECT
    ip.id AS parcel_id,
    poi.id AS po_item_id,
    poi.product_id,
    GREATEST(0, ROUND(poi.expected_qty - COALESCE(poi.received_qty, 0))::int) AS expected_qty,
    0 AS received_qty,
    'pending' AS condition
  FROM public.inbound_parcels ip
  JOIN public.purchase_order_items poi ON poi.po_id = ip.po_id
  WHERE poi.status = 'pending_receipt'
    AND poi.expected_qty > COALESCE(poi.received_qty, 0)
    AND poi.product_id IS NOT NULL
  ON CONFLICT (parcel_id, po_item_id) WHERE po_item_id IS NOT NULL DO NOTHING;
END $$;
