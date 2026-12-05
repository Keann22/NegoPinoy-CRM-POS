-- Shopee Sync + Direct-to-3C Unbox parity (2026-12-05)
-- Adds `platform` ('Pinduoduo' | 'Shopee') across sync/unbox/dispute tables,
-- `order_placed_at` on `pdd_sync_price_reviews`, updates unique constraints,
-- and updates Unbox RPCs so Shopee packages default to 3C (UNIT1) and never
-- get overwritten by the 4A picker.

ALTER TABLE public.pdd_product_links
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'Pinduoduo'
  CHECK (platform IN ('Pinduoduo', 'Shopee'));

ALTER TABLE public.pdd_product_links
  DROP CONSTRAINT IF EXISTS pdd_product_links_pdd_goods_id_pdd_sku_id_key;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.pdd_product_links'::regclass
      AND conname = 'pdd_product_links_platform_goods_sku_key'
  ) THEN
    ALTER TABLE public.pdd_product_links
      ADD CONSTRAINT pdd_product_links_platform_goods_sku_key
      UNIQUE (platform, pdd_goods_id, pdd_sku_id);
  END IF;
END $$;

ALTER TABLE public.pdd_sync_price_reviews
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'Pinduoduo'
  CHECK (platform IN ('Pinduoduo', 'Shopee')),
  ADD COLUMN IF NOT EXISTS order_placed_at timestamptz;

ALTER TABLE public.pdd_sync_price_reviews
  DROP CONSTRAINT IF EXISTS pdd_sync_price_reviews_platform_order_no_pdd_sku_id_kind_key;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.pdd_sync_price_reviews'::regclass
      AND conname = 'pdd_sync_price_reviews_platform_order_sku_kind_key'
  ) THEN
    ALTER TABLE public.pdd_sync_price_reviews
      ADD CONSTRAINT pdd_sync_price_reviews_platform_order_sku_kind_key
      UNIQUE (platform, platform_order_no, pdd_sku_id, kind);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pdd_sync_price_reviews_platform_status
  ON public.pdd_sync_price_reviews (platform, status, kind, created_at DESC);

ALTER TABLE public.pdd_dispute_claims
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'Pinduoduo'
  CHECK (platform IN ('Pinduoduo', 'Shopee'));

ALTER TABLE public.inbound_packages
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'Pinduoduo'
  CHECK (platform IN ('Pinduoduo', 'Shopee'));

-- Update bind_parcel_to_package to carry PO tracking_route -> platform
CREATE OR REPLACE FUNCTION public.bind_parcel_to_package(
  p_package_id uuid,
  p_tracking_or_order text DEFAULT NULL::text,
  p_po_id uuid DEFAULT NULL::uuid,
  p_label_photo_path text DEFAULT NULL::text,
  p_staff_name text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := NULLIF(trim(coalesce(p_tracking_or_order, '')), '');
  v_parcel public.inbound_parcels%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_supplier_id uuid;
  v_item_count integer := 0;
  v_other_bag text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  IF p_po_id IS NOT NULL THEN
    SELECT ip.* INTO v_parcel
    FROM public.inbound_parcels ip
    WHERE ip.po_id = p_po_id
      AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) < 3
    ORDER BY public.pdd_parcel_bag_priority(ip.package_id, p_package_id), ip.created_at ASC
    LIMIT 1;

    IF v_parcel.id IS NULL THEN
      SELECT * INTO v_po FROM public.purchase_orders WHERE id = p_po_id;
      IF v_po.id IS NULL THEN
        RAISE EXCEPTION 'Purchase order not found';
      END IF;
      SELECT poi.supplier_id INTO v_supplier_id
      FROM public.purchase_order_items poi
      WHERE poi.po_id = p_po_id AND poi.supplier_id IS NOT NULL
      ORDER BY poi.created_at ASC
      LIMIT 1;

      INSERT INTO public.inbound_parcels (
        china_tracking_no, platform, platform_order_no, po_id, supplier_id,
        package_id, status, label_photo_path, scanned_at
      )
      VALUES (
        COALESCE(v_code, NULLIF(trim(v_po.tracking_no), '')),
        CASE WHEN v_po.tracking_route = 'local' THEN 'Shopee' ELSE 'Pinduoduo' END,
        NULLIF(trim(v_po.platform_order_no), ''),
        p_po_id,
        v_supplier_id,
        p_package_id,
        'in_bag',
        p_label_photo_path,
        now()
      )
      RETURNING * INTO v_parcel;
    END IF;
  ELSIF v_code IS NOT NULL THEN
    SELECT ip.* INTO v_parcel
    FROM public.inbound_parcels ip
    WHERE lower(trim(ip.china_tracking_no)) = lower(v_code)
       OR lower(trim(ip.platform_order_no)) = lower(v_code)
    ORDER BY public.pdd_parcel_bag_priority(ip.package_id, p_package_id), ip.created_at DESC
    LIMIT 1;

    IF v_parcel.id IS NOT NULL AND public.pdd_parcel_bag_priority(v_parcel.package_id, p_package_id) = 3 THEN
      SELECT ph_tracking_no INTO v_other_bag FROM public.inbound_packages WHERE id = v_parcel.package_id;
      RAISE EXCEPTION 'This box is already in bag % (opened). Open that bag to count it, or use Receive Product.', v_other_bag;
    END IF;
  END IF;

  IF v_parcel.id IS NULL THEN
    RAISE EXCEPTION 'No matching parcel or PO found for "%"', COALESCE(v_code, p_po_id::text, '');
  END IF;

  UPDATE public.inbound_parcels
  SET package_id = p_package_id,
      china_tracking_no = CASE
        WHEN china_tracking_no IS NULL AND v_code IS NOT NULL AND v_code !~ '^[0-9]{6}-[0-9]{12,18}$'
          THEN v_code
        ELSE china_tracking_no
      END,
      label_photo_path = COALESCE(p_label_photo_path, label_photo_path),
      status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
      scanned_at = COALESCE(scanned_at, now()),
      updated_at = now()
  WHERE id = v_parcel.id
  RETURNING * INTO v_parcel;

  IF v_parcel.po_id IS NOT NULL THEN
    PERFORM public.pdd_add_open_po_lines_to_parcel(v_parcel.id);

    INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
    VALUES (
      v_parcel.po_id,
      'note',
      'Linked to PH bag ' || v_pkg.ph_tracking_no,
      COALESCE(p_staff_name, 'Inventory Staff')
    );
  END IF;

  SELECT count(*)::int INTO v_item_count
  FROM public.inbound_parcel_items
  WHERE parcel_id = v_parcel.id;

  RETURN jsonb_build_object(
    'parcel_id', v_parcel.id,
    'po_id', v_parcel.po_id,
    'item_count', v_item_count
  );
END;
$function$;

-- Update scan_inner_parcel_in_package to carry PO tracking_route -> platform
CREATE OR REPLACE FUNCTION public.scan_inner_parcel_in_package(
  p_package_id uuid,
  p_china_tracking_no text,
  p_staff_name text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := trim(coalesce(p_china_tracking_no, ''));
  v_parcel public.inbound_parcels%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_supplier_id uuid;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 6 THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan a valid China tracking barcode.', v_code;
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  SELECT * INTO v_parcel
  FROM public.inbound_parcels
  WHERE package_id = p_package_id
    AND (
      lower(trim(coalesce(china_tracking_no, ''))) = lower(v_code)
      OR lower(trim(coalesce(platform_order_no, ''))) = lower(v_code)
    )
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_parcel.id IS NOT NULL THEN
    UPDATE public.inbound_parcels
    SET scanned_at = COALESCE(scanned_at, now()),
        status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
        updated_at = now()
    WHERE id = v_parcel.id
    RETURNING * INTO v_parcel;

    RETURN jsonb_build_object(
      'outcome', 'in_bag',
      'parcel_id', v_parcel.id,
      'po_id', v_parcel.po_id,
      'china_tracking_no', COALESCE(v_parcel.china_tracking_no, v_code)
    );
  END IF;

  SELECT ip.* INTO v_parcel
  FROM public.inbound_parcels ip
  WHERE lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
     OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
  ORDER BY public.pdd_parcel_bag_priority(ip.package_id, p_package_id), ip.created_at DESC
  LIMIT 1;

  IF v_parcel.id IS NOT NULL AND public.pdd_parcel_bag_priority(v_parcel.package_id, p_package_id) = 3 THEN
    RAISE EXCEPTION 'This box is already in bag % (opened). Open that bag to count it.',
      (SELECT ph_tracking_no FROM public.inbound_packages WHERE id = v_parcel.package_id);
  END IF;

  IF v_parcel.id IS NULL THEN
    SELECT * INTO v_po
    FROM public.purchase_orders po
    WHERE po.status NOT IN ('received', 'cancelled', 'staff_draft', 'STAFF_DRAFT')
      AND (
        lower(trim(coalesce(po.tracking_no, ''))) = lower(v_code)
        OR lower(trim(coalesce(po.platform_order_no, ''))) = lower(v_code)
      )
    ORDER BY po.created_at DESC
    LIMIT 1;

    IF v_po.id IS NOT NULL THEN
      SELECT poi.supplier_id INTO v_supplier_id
      FROM public.purchase_order_items poi
      WHERE poi.po_id = v_po.id AND poi.supplier_id IS NOT NULL
      ORDER BY poi.created_at ASC
      LIMIT 1;

      INSERT INTO public.inbound_parcels (
        china_tracking_no, platform, platform_order_no, po_id, supplier_id,
        package_id, status, scanned_at
      )
      VALUES (
        CASE WHEN v_code !~ '^[0-9]{6}-[0-9]{12,18}$' THEN v_code ELSE NULL END,
        CASE WHEN v_po.tracking_route = 'local' THEN 'Shopee' ELSE 'Pinduoduo' END,
        NULLIF(trim(v_po.platform_order_no), ''),
        v_po.id,
        v_supplier_id,
        p_package_id,
        'in_bag',
        now()
      )
      RETURNING * INTO v_parcel;
    END IF;
  END IF;

  IF v_parcel.id IS NOT NULL THEN
    UPDATE public.inbound_parcels
    SET package_id = p_package_id,
        status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
        scanned_at = COALESCE(scanned_at, now()),
        updated_at = now()
    WHERE id = v_parcel.id
    RETURNING * INTO v_parcel;

    IF v_parcel.po_id IS NOT NULL THEN
      PERFORM public.pdd_add_open_po_lines_to_parcel(v_parcel.id);

      INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
      VALUES (
        v_parcel.po_id,
        'note',
        'Linked via inner-box scan to PH bag ' || v_pkg.ph_tracking_no,
        COALESCE(p_staff_name, 'Inventory Staff')
      );
    END IF;

    RETURN jsonb_build_object(
      'outcome', 'auto_bound',
      'parcel_id', v_parcel.id,
      'po_id', v_parcel.po_id,
      'china_tracking_no', COALESCE(v_parcel.china_tracking_no, v_code)
    );
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'not_found',
    'parcel_id', NULL,
    'po_id', NULL,
    'china_tracking_no', v_code
  );
END;
$function$;

-- Update lookup_or_start_package_unbox: Shopee packages default to 3C (UNIT1) and keep UNIT1
CREATE OR REPLACE FUNCTION public.lookup_or_start_package_unbox(
  p_tracking_no text,
  p_warehouse_id uuid DEFAULT NULL::uuid,
  p_staff_id uuid DEFAULT NULL::uuid,
  p_staff_name text DEFAULT NULL::text,
  p_include_confidential boolean DEFAULT false
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code text := trim(coalesce(p_tracking_no, ''));
  v_wh_id uuid := p_warehouse_id;
  v_u1_id uuid;
  v_is_shopee boolean := false;
  v_pkg public.inbound_packages%ROWTYPE;
  v_is_new_unlinked boolean := false;
  v_matched_parcel_ids uuid[];
  v_po RECORD;
  v_po_parcel_id uuid;
  v_supplier_id uuid;
  v_hydrated_count integer := 0;
  v_parcels jsonb := '[]'::jsonb;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF v_code = '' THEN
    RAISE EXCEPTION 'Tracking number is required';
  END IF;
  IF v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4 THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan the barcode under the tracking number.', v_code;
  END IF;

  SELECT id INTO v_u1_id FROM public.warehouses WHERE code = 'UNIT1' LIMIT 1;
  IF v_wh_id IS NULL THEN
    v_wh_id := v_u1_id;
  END IF;

  SELECT * INTO v_pkg
  FROM public.inbound_packages
  WHERE lower(trim(ph_tracking_no)) = lower(v_code)
  LIMIT 1;

  IF v_pkg.id IS NULL THEN
    SELECT array_agg(id) INTO v_matched_parcel_ids
    FROM public.inbound_parcels
    WHERE lower(trim(china_tracking_no)) = lower(v_code)
       OR lower(trim(platform_order_no)) = lower(v_code);

    IF v_matched_parcel_ids IS NOT NULL AND array_length(v_matched_parcel_ids, 1) > 0 THEN
      SELECT pkg.* INTO v_pkg
      FROM public.inbound_parcels ip
      JOIN public.inbound_packages pkg ON pkg.id = ip.package_id
      WHERE ip.id = ANY(v_matched_parcel_ids)
        AND ip.package_id IS NOT NULL
      LIMIT 1;

      IF v_pkg.id IS NULL THEN
        SELECT EXISTS (
          SELECT 1 FROM public.inbound_parcels
          WHERE id = ANY(v_matched_parcel_ids) AND platform = 'Shopee'
        ) INTO v_is_shopee;

        INSERT INTO public.inbound_packages (
          ph_tracking_no, courier, platform, status, warehouse_id, delivered_at,
          unboxed_by_id, unboxed_by_name, unboxed_at
        )
        VALUES (
          v_code,
          'Direct / Single Parcel',
          CASE WHEN v_is_shopee THEN 'Shopee' ELSE 'Pinduoduo' END,
          'unboxing',
          CASE WHEN v_is_shopee THEN COALESCE(v_u1_id, v_wh_id) ELSE v_wh_id END,
          now(),
          p_staff_id, p_staff_name, now()
        )
        ON CONFLICT (ph_tracking_no) DO UPDATE
          SET status = CASE WHEN inbound_packages.status IN ('in_transit', 'delivered') THEN 'unboxing' ELSE inbound_packages.status END,
              delivered_at = COALESCE(inbound_packages.delivered_at, now()),
              unboxed_at = COALESCE(inbound_packages.unboxed_at, now()),
              unboxed_by_id = COALESCE(inbound_packages.unboxed_by_id, p_staff_id),
              unboxed_by_name = COALESCE(inbound_packages.unboxed_by_name, p_staff_name),
              warehouse_id = CASE
                WHEN inbound_packages.platform = 'Shopee' THEN COALESCE(inbound_packages.warehouse_id, v_u1_id, v_wh_id)
                ELSE COALESCE(p_warehouse_id, inbound_packages.warehouse_id, v_wh_id)
              END,
              updated_at = now()
        RETURNING * INTO v_pkg;

        UPDATE public.inbound_parcels
        SET package_id = v_pkg.id,
            status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
            scanned_at = COALESCE(scanned_at, now()),
            updated_at = now()
        WHERE id = ANY(v_matched_parcel_ids)
          AND package_id IS NULL;
      END IF;
    END IF;
  END IF;

  IF v_pkg.id IS NULL THEN
    v_is_shopee := upper(v_code) ~ '^(SPEPH|PH)'
      OR EXISTS (
        SELECT 1 FROM public.purchase_orders po
        WHERE po.tracking_route = 'local'
          AND po.status NOT IN ('received', 'cancelled', 'staff_draft', 'STAFF_DRAFT')
          AND (
            lower(trim(coalesce(po.tracking_no, ''))) = lower(v_code)
            OR lower(trim(coalesce(po.platform_order_no, ''))) = lower(v_code)
          )
      );

    INSERT INTO public.inbound_packages (
      ph_tracking_no,
      courier,
      platform,
      status,
      warehouse_id,
      delivered_at,
      unboxed_by_id,
      unboxed_by_name,
      unboxed_at
    )
    VALUES (
      v_code,
      CASE WHEN upper(v_code) ~ '^(SPEPH|PH)' THEN 'Shopee Xpress' ELSE 'J&T Express' END,
      CASE WHEN v_is_shopee THEN 'Shopee' ELSE 'Pinduoduo' END,
      'unboxing',
      CASE WHEN v_is_shopee THEN COALESCE(v_u1_id, v_wh_id) ELSE v_wh_id END,
      now(),
      p_staff_id,
      p_staff_name,
      now()
    )
    RETURNING * INTO v_pkg;
    v_is_new_unlinked := true;
  ELSIF v_pkg.status IN ('in_transit', 'delivered') THEN
    UPDATE public.inbound_packages
    SET status = 'unboxing',
        delivered_at = COALESCE(delivered_at, now()),
        unboxed_at = COALESCE(unboxed_at, now()),
        unboxed_by_id = COALESCE(unboxed_by_id, p_staff_id),
        unboxed_by_name = COALESCE(unboxed_by_name, p_staff_name),
        warehouse_id = CASE
          WHEN platform = 'Shopee' THEN COALESCE(warehouse_id, v_u1_id, v_wh_id)
          ELSE COALESCE(p_warehouse_id, warehouse_id, v_wh_id)
        END,
        updated_at = now()
    WHERE id = v_pkg.id
    RETURNING * INTO v_pkg;
  END IF;

  FOR v_po IN
    SELECT po.id, po.platform_order_no, po.tracking_route
    FROM public.purchase_orders po
    WHERE po.status NOT IN ('received', 'cancelled', 'staff_draft', 'STAFF_DRAFT')
      AND (
        lower(trim(coalesce(po.tracking_no, ''))) = lower(v_pkg.ph_tracking_no)
        OR (po.tracking_route = 'local' AND lower(trim(coalesce(po.platform_order_no, ''))) = lower(v_pkg.ph_tracking_no))
      )
      AND EXISTS (
        SELECT 1 FROM public.purchase_order_items poi
        WHERE poi.po_id = po.id
          AND poi.status = 'pending_receipt'
          AND poi.expected_qty > COALESCE(poi.received_qty, 0)
          AND poi.product_id IS NOT NULL
      )
  LOOP
    v_po_parcel_id := NULL;
    SELECT ip.id INTO v_po_parcel_id
    FROM public.inbound_parcels ip
    WHERE ip.po_id = v_po.id
    ORDER BY public.pdd_parcel_bag_priority(ip.package_id, v_pkg.id), ip.created_at ASC
    LIMIT 1;

    IF v_po_parcel_id IS NOT NULL AND public.pdd_parcel_bag_priority(
      (SELECT package_id FROM public.inbound_parcels WHERE id = v_po_parcel_id), v_pkg.id
    ) = 3 THEN
      CONTINUE;
    END IF;

    IF v_po_parcel_id IS NULL THEN
      SELECT poi.supplier_id INTO v_supplier_id
      FROM public.purchase_order_items poi
      WHERE poi.po_id = v_po.id AND poi.supplier_id IS NOT NULL
      ORDER BY poi.created_at ASC
      LIMIT 1;

      INSERT INTO public.inbound_parcels (
        china_tracking_no, platform, platform_order_no, po_id, supplier_id,
        package_id, status, scanned_at
      )
      VALUES (
        NULL,
        CASE WHEN v_po.tracking_route = 'local' THEN 'Shopee' ELSE 'Pinduoduo' END,
        NULLIF(trim(v_po.platform_order_no), ''),
        v_po.id,
        v_supplier_id,
        v_pkg.id,
        'in_bag',
        now()
      )
      RETURNING id INTO v_po_parcel_id;
      v_hydrated_count := v_hydrated_count + 1;
    ELSE
      UPDATE public.inbound_parcels ip
      SET package_id = v_pkg.id,
          status = CASE WHEN ip.status = 'expected' THEN 'in_bag' ELSE ip.status END,
          updated_at = now()
      WHERE ip.id = v_po_parcel_id
        AND (
          ip.package_id IS NULL
          OR (
            ip.package_id <> v_pkg.id
            AND ip.status IN ('expected', 'in_bag')
            AND EXISTS (
              SELECT 1 FROM public.inbound_packages old_pkg
              WHERE old_pkg.id = ip.package_id
                AND old_pkg.status = 'in_transit'
            )
          )
        );
      IF FOUND THEN
        v_hydrated_count := v_hydrated_count + 1;
      END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM public.inbound_parcels WHERE id = v_po_parcel_id AND package_id = v_pkg.id) THEN
      PERFORM public.pdd_add_open_po_lines_to_parcel(v_po_parcel_id);
    END IF;
  END LOOP;

  PERFORM public.pdd_sync_pending_bag_lines(v_pkg.id);

  IF v_hydrated_count > 0 THEN
    v_is_new_unlinked := false;
  END IF;

  SELECT COALESCE(jsonb_agg(parcel_obj ORDER BY parcel_created_at ASC), '[]'::jsonb)
  INTO v_parcels
  FROM (
    SELECT
      ip.created_at AS parcel_created_at,
      jsonb_build_object(
        'id', ip.id,
        'po_id', ip.po_id,
        'china_tracking_no', ip.china_tracking_no,
        'platform', ip.platform,
        'platform_order_no', CASE WHEN p_include_confidential THEN ip.platform_order_no ELSE NULL END,
        'supplier_name', CASE WHEN p_include_confidential THEN s.name ELSE NULL END,
        'status', ip.status,
        'label_photo_path', ip.label_photo_path,
        'scanned_at', ip.scanned_at,
        'is_extra_unlinked', ip.is_extra_unlinked,
        'extra_notes', ip.extra_notes,
        'items', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', ipi.id,
              'parcel_id', ipi.parcel_id,
              'po_item_id', ipi.po_item_id,
              'product_id', ipi.product_id,
              'product_name', p.name,
              'variant_name', p.variant_name,
              'sku', p.sku,
              'image_url', p.images[1],
              'expected_qty', ipi.expected_qty,
              'received_qty', ipi.received_qty,
              'damaged_qty', ipi.damaged_qty,
              'wrong_item_qty', ipi.wrong_item_qty,
              'condition', ipi.condition,
              'is_split_waiting', ipi.is_split_waiting,
              'unbox_photo_paths', ipi.unbox_photo_paths,
              'notes', ipi.notes,
              'verified_by_name', ipi.verified_by_name,
              'verified_at', ipi.verified_at,
              'unit_cost', CASE WHEN p_include_confidential THEN poi.unit_cost ELSE NULL END,
              'has_variants', EXISTS (
                SELECT 1 FROM public.products c
                WHERE c.parent_id = p.id
                  AND COALESCE(c.name, '') NOT LIKE '[DELETED]%'
              )
            )
            ORDER BY p.name ASC
          )
          FROM public.inbound_parcel_items ipi
          JOIN public.products p ON p.id = ipi.product_id
          LEFT JOIN public.purchase_order_items poi ON poi.id = ipi.po_item_id
          WHERE ipi.parcel_id = ip.id
        ), '[]'::jsonb)
      ) AS parcel_obj
    FROM public.inbound_parcels ip
    LEFT JOIN public.suppliers s ON s.id = ip.supplier_id
    WHERE ip.package_id = v_pkg.id
  ) sub;

  RETURN jsonb_build_object(
    'package', to_jsonb(v_pkg),
    'is_new_unlinked', v_is_new_unlinked,
    'parcels', v_parcels
  );
END;
$function$;

-- Update reconcile_parcel_item to tag platform on movements, issues & dispute claims
CREATE OR REPLACE FUNCTION public.reconcile_parcel_item(
  p_parcel_item_id uuid,
  p_received_qty integer,
  p_damaged_qty integer DEFAULT 0,
  p_wrong_item_qty integer DEFAULT 0,
  p_is_split_waiting boolean DEFAULT false,
  p_photo_paths text[] DEFAULT NULL::text[],
  p_notes text DEFAULT NULL::text,
  p_warehouse_id uuid DEFAULT NULL::uuid,
  p_staff_id uuid DEFAULT NULL::uuid,
  p_staff_name text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item public.inbound_parcel_items%ROWTYPE;
  v_parcel public.inbound_parcels%ROWTYPE;
  v_pkg public.inbound_packages%ROWTYPE;
  v_po_item public.purchase_order_items%ROWTYPE;
  v_platform text := 'Pinduoduo';
  v_wh_id uuid := p_warehouse_id;
  v_delta integer := 0;
  v_unit_cost numeric := 0;
  v_mv_id uuid;
  v_condition text;
  v_has_variants boolean := false;
  v_new_po_received numeric;
  v_new_po_status text;
  v_claim_id uuid;
  v_claim_type text;
  v_affected integer := 0;
  v_loss numeric(12, 2) := 0;
  v_delivered timestamptz;
  v_deadline timestamptz;
  v_issue_id uuid;
  v_photos text[];
  v_po_all_received boolean := false;
  v_parcel_status text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_received_qty < 0 OR p_damaged_qty < 0 OR p_wrong_item_qty < 0 THEN
    RAISE EXCEPTION 'Quantities cannot be negative';
  END IF;

  SELECT * INTO v_item
  FROM public.inbound_parcel_items
  WHERE id = p_parcel_item_id
  FOR UPDATE;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Parcel item not found';
  END IF;

  SELECT * INTO v_parcel FROM public.inbound_parcels WHERE id = v_item.parcel_id;
  IF v_parcel.package_id IS NOT NULL THEN
    SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = v_parcel.package_id;
  END IF;

  v_platform := COALESCE(NULLIF(trim(v_parcel.platform), ''), NULLIF(trim(v_pkg.platform), ''), 'Pinduoduo');

  IF v_pkg.warehouse_id IS NOT NULL THEN
    v_wh_id := v_pkg.warehouse_id;
  END IF;
  IF v_wh_id IS NULL THEN
    SELECT id INTO v_wh_id FROM public.warehouses WHERE code = 'UNIT1' LIMIT 1;
  END IF;

  IF p_received_qty > 0 THEN
    SELECT EXISTS (
      SELECT 1 FROM public.products c
      WHERE c.parent_id = v_item.product_id
        AND COALESCE(c.name, '') NOT LIKE '[DELETED]%'
    ) INTO v_has_variants;

    IF v_has_variants THEN
      RAISE EXCEPTION 'Product has variants — split onto variants before receiving';
    END IF;
  END IF;

  IF v_item.po_item_id IS NOT NULL THEN
    SELECT * INTO v_po_item FROM public.purchase_order_items WHERE id = v_item.po_item_id;
    v_unit_cost := COALESCE(v_po_item.unit_cost, 0);
  END IF;

  v_delta := p_received_qty - v_item.received_qty;
  v_mv_id := v_item.movement_id;

  IF v_delta <> 0 THEN
    PERFORM public.increment_warehouse_stock(
      v_item.product_id,
      v_wh_id,
      v_delta,
      CASE WHEN v_mv_id IS NULL AND v_unit_cost > 0 THEN v_unit_cost ELSE NULL END
    );

    IF v_mv_id IS NULL AND p_received_qty > 0 THEN
      INSERT INTO public.inventory_movements (
        product_id, quantity_change, movement_type, unit_cost, reason,
        po_item_id, warehouse_id, performed_by_id, performed_by_name
      )
      VALUES (
        v_item.product_id,
        p_received_qty,
        'RESTOCK',
        v_unit_cost,
        (CASE WHEN v_platform = 'Shopee' THEN 'Shopee Unbox (' ELSE 'PDD Unbox (' END)
          || COALESCE(v_pkg.ph_tracking_no, 'Direct') || ')',
        v_item.po_item_id,
        v_wh_id,
        p_staff_id,
        p_staff_name
      )
      RETURNING id INTO v_mv_id;
    ELSIF v_mv_id IS NOT NULL THEN
      IF p_received_qty = 0 THEN
        DELETE FROM public.inventory_movements WHERE id = v_mv_id;
        v_mv_id := NULL;
      ELSE
        UPDATE public.inventory_movements
        SET quantity_change = p_received_qty
        WHERE id = v_mv_id;
      END IF;

      INSERT INTO public.inventory_movements (
        product_id, quantity_change, movement_type, unit_cost, reason,
        po_item_id, warehouse_id, performed_by_id, performed_by_name, corrects_movement_id
      )
      VALUES (
        v_item.product_id,
        0,
        'receipt_correction',
        0,
        (CASE WHEN v_platform = 'Shopee' THEN 'Shopee Unbox edited: ' ELSE 'PDD Unbox edited: ' END)
          || v_item.received_qty || ' -> ' || p_received_qty || ' pcs',
        v_item.po_item_id,
        v_wh_id,
        p_staff_id,
        p_staff_name,
        v_mv_id
      );
    END IF;

    IF v_item.po_item_id IS NOT NULL AND v_po_item.id IS NOT NULL THEN
      v_new_po_received := GREATEST(0, COALESCE(v_po_item.received_qty, 0) + v_delta);
      v_new_po_status := CASE WHEN v_new_po_received >= v_po_item.expected_qty THEN 'received' ELSE 'pending_receipt' END;
      UPDATE public.purchase_order_items
      SET received_qty = v_new_po_received,
          status = v_new_po_status
      WHERE id = v_po_item.id;
    END IF;
  END IF;

  v_condition := CASE
    WHEN p_is_split_waiting THEN 'split_waiting'
    WHEN p_wrong_item_qty > 0 THEN 'wrong_item'
    WHEN p_damaged_qty > 0 THEN 'damaged'
    WHEN p_received_qty < v_item.expected_qty THEN 'short'
    WHEN p_received_qty > v_item.expected_qty THEN 'over'
    ELSE 'exact_match'
  END;

  v_photos := COALESCE(p_photo_paths, v_item.unbox_photo_paths, '{}'::text[]);

  UPDATE public.inbound_parcel_items
  SET received_qty = p_received_qty,
      damaged_qty = p_damaged_qty,
      wrong_item_qty = p_wrong_item_qty,
      condition = v_condition,
      is_split_waiting = p_is_split_waiting,
      movement_id = v_mv_id,
      unbox_photo_paths = v_photos,
      notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
      verified_by_id = COALESCE(p_staff_id, verified_by_id),
      verified_by_name = COALESCE(p_staff_name, verified_by_name),
      verified_at = now(),
      updated_at = now()
  WHERE id = v_item.id;

  SELECT CASE
    WHEN bool_or(condition = 'split_waiting') THEN 'partial_split'
    WHEN bool_or(condition IN ('short', 'damaged', 'wrong_item')) THEN 'discrepancy'
    WHEN bool_and(condition IN ('exact_match', 'over')) THEN 'unboxed'
    ELSE 'in_bag'
  END INTO v_parcel_status
  FROM public.inbound_parcel_items
  WHERE parcel_id = v_parcel.id;

  UPDATE public.inbound_parcels
  SET status = COALESCE(v_parcel_status, status),
      scanned_at = COALESCE(scanned_at, now()),
      updated_at = now()
  WHERE id = v_parcel.id;

  IF NOT p_is_split_waiting AND (
    p_received_qty < v_item.expected_qty OR p_damaged_qty > 0 OR p_wrong_item_qty > 0
  ) THEN
    v_claim_type := CASE
      WHEN p_wrong_item_qty > 0 THEN 'wrong_item'
      WHEN p_damaged_qty > 0 THEN 'damaged'
      ELSE 'shortage'
    END;
    v_affected := GREATEST(GREATEST(0, v_item.expected_qty - p_received_qty), p_damaged_qty + p_wrong_item_qty);
    v_loss := ROUND(v_unit_cost * v_affected, 2);
    v_delivered := COALESCE(v_pkg.delivered_at, now());
    v_deadline := v_delivered + interval '7 days';

    SELECT id, order_issue_id INTO v_claim_id, v_issue_id
    FROM public.pdd_dispute_claims
    WHERE parcel_item_id = v_item.id
      AND status IN ('open', 'submitted_pdd', 'escalated')
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_issue_id IS NULL AND v_parcel.po_id IS NOT NULL THEN
      INSERT INTO public.order_issues (issue_type, po_id, product_id, status, reported_by_name)
      VALUES ('purchase_discrepancy', v_parcel.po_id, v_item.product_id, 'open', COALESCE(p_staff_name, 'Inventory Staff'))
      RETURNING id INTO v_issue_id;

      INSERT INTO public.order_issue_messages (issue_id, sender_role, sender_name, message, requires_attention)
      VALUES (
        v_issue_id,
        'inventory',
        COALESCE(p_staff_name, 'Inventory Staff'),
        format('%s Unbox %s: expected %s, good %s, damaged %s, wrong %s.%s',
          CASE WHEN v_platform = 'Shopee' THEN 'Shopee' ELSE 'PDD' END,
          v_claim_type, v_item.expected_qty, p_received_qty, p_damaged_qty, p_wrong_item_qty,
          CASE WHEN NULLIF(trim(p_notes), '') IS NOT NULL THEN ' Note: ' || trim(p_notes) ELSE '' END),
        true
      );
    END IF;

    IF v_claim_id IS NULL THEN
      INSERT INTO public.pdd_dispute_claims (
        order_issue_id, po_id, po_item_id, parcel_id, parcel_item_id, package_id, product_id,
        platform, platform_order_no, china_tracking_no, ph_tracking_no,
        claim_type, fault_party, expected_qty, received_qty, affected_qty,
        estimated_loss_php, proof_photo_paths, delivered_at, dispute_deadline_at,
        status, dispute_notes, created_by_name
      )
      VALUES (
        v_issue_id, v_parcel.po_id, v_item.po_item_id, v_parcel.id, v_item.id, v_parcel.package_id, v_item.product_id,
        v_platform, v_parcel.platform_order_no, v_parcel.china_tracking_no, v_pkg.ph_tracking_no,
        v_claim_type, 'merchant', v_item.expected_qty, p_received_qty, v_affected,
        v_loss, v_photos, v_delivered, v_deadline,
        'open', NULLIF(trim(p_notes), ''), COALESCE(p_staff_name, 'Inventory Staff')
      )
      RETURNING id INTO v_claim_id;
    ELSE
      UPDATE public.pdd_dispute_claims
      SET claim_type = v_claim_type,
          expected_qty = v_item.expected_qty,
          received_qty = p_received_qty,
          affected_qty = v_affected,
          estimated_loss_php = v_loss,
          proof_photo_paths = CASE WHEN array_length(v_photos, 1) > 0 THEN v_photos ELSE proof_photo_paths END,
          dispute_notes = COALESCE(NULLIF(trim(p_notes), ''), dispute_notes),
          updated_at = now()
      WHERE id = v_claim_id;
    END IF;
  ELSE
    UPDATE public.pdd_dispute_claims
    SET status = 'closed',
        resolved_at = now(),
        updated_at = now()
    WHERE parcel_item_id = v_item.id
      AND status IN ('open', 'submitted_pdd', 'escalated');

    IF v_parcel.po_id IS NOT NULL AND v_new_po_status = 'received' THEN
      UPDATE public.order_issues
      SET status = 'resolved'
      WHERE issue_type = 'purchase_discrepancy'
        AND po_id = v_parcel.po_id
        AND product_id = v_item.product_id
        AND status = 'open';
    END IF;
  END IF;

  IF v_parcel.po_id IS NOT NULL THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM public.purchase_order_items
      WHERE po_id = v_parcel.po_id AND status = 'pending_receipt'
    ) INTO v_po_all_received;

    INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
    VALUES (
      v_parcel.po_id,
      CASE WHEN v_po_all_received THEN 'delivered' ELSE 'note' END,
      format('Unboxed (%s): good %s/%s%s',
        v_condition, p_received_qty, v_item.expected_qty,
        CASE WHEN v_pkg.ph_tracking_no IS NOT NULL THEN ' in bag ' || v_pkg.ph_tracking_no ELSE '' END),
      COALESCE(p_staff_name, 'Inventory Staff')
    );
  END IF;

  RETURN jsonb_build_object(
    'parcel_item_id', v_item.id,
    'condition', v_condition,
    'expected_qty', v_item.expected_qty,
    'received_qty', p_received_qty,
    'damaged_qty', p_damaged_qty,
    'wrong_item_qty', p_wrong_item_qty,
    'shortage_qty', GREATEST(0, v_item.expected_qty - p_received_qty),
    'is_split_waiting', p_is_split_waiting,
    'claim_id', v_claim_id
  );
END;
$function$;

-- Update complete_package_unbox to carry platform onto missing-from-bag claims
CREATE OR REPLACE FUNCTION public.complete_package_unbox(
  p_package_id uuid,
  p_staff_name text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_missing_parcel record;
  v_missing_item record;
  v_missing_count integer := 0;
  v_has_discrepancy boolean := false;
  v_claim_ids uuid[] := '{}';
  v_claim_id uuid;
  v_issue_id uuid;
  v_unit_cost numeric := 0;
  v_delivered timestamptz;
  v_deadline timestamptz;
  v_pkg_status text;
  v_u2_id uuid;
  v_good_pieces integer := 0;
  v_handoff_status text := 'none';
  v_pending_item record;
  v_rec jsonb;
  v_short_lines integer := 0;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id FOR UPDATE;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  v_delivered := COALESCE(v_pkg.delivered_at, now());
  v_deadline := v_delivered + interval '7 days';

  PERFORM public.pdd_sync_pending_bag_lines(p_package_id);

  FOR v_pending_item IN
    SELECT ipi.id
    FROM public.inbound_parcel_items ipi
    JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
    WHERE ip.package_id = p_package_id
      AND ipi.condition = 'pending'
      AND NOT ipi.is_split_waiting
      AND ipi.expected_qty > 0
      AND EXISTS (
        SELECT 1 FROM public.inbound_parcel_items o
        WHERE o.parcel_id = ip.id
          AND (o.condition <> 'pending' OR o.received_qty > 0 OR o.damaged_qty > 0 OR o.wrong_item_qty > 0 OR o.is_split_waiting)
      )
  LOOP
    v_rec := public.reconcile_parcel_item(
      v_pending_item.id, 0, 0, 0, false, NULL,
      'Not counted when the bag was completed: none found',
      NULL, NULL, COALESCE(p_staff_name, 'Inventory Staff')
    );
    v_short_lines := v_short_lines + 1;
    IF v_rec->>'claim_id' IS NOT NULL THEN
      v_claim_ids := array_append(v_claim_ids, (v_rec->>'claim_id')::uuid);
    END IF;
  END LOOP;

  FOR v_missing_parcel IN
    SELECT ip.*
    FROM public.inbound_parcels ip
    WHERE ip.package_id = p_package_id
      AND ip.status <> 'missing_from_bag'
      AND EXISTS (SELECT 1 FROM public.inbound_parcel_items ipi WHERE ipi.parcel_id = ip.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.inbound_parcel_items ipi
        WHERE ipi.parcel_id = ip.id
          AND (ipi.condition <> 'pending' OR ipi.received_qty > 0 OR ipi.damaged_qty > 0 OR ipi.wrong_item_qty > 0 OR ipi.is_split_waiting)
      )
  LOOP
    v_missing_count := v_missing_count + 1;

    UPDATE public.inbound_parcels
    SET status = 'missing_from_bag',
        updated_at = now()
    WHERE id = v_missing_parcel.id;

    FOR v_missing_item IN
      SELECT ipi.*, poi.unit_cost
      FROM public.inbound_parcel_items ipi
      LEFT JOIN public.purchase_order_items poi ON poi.id = ipi.po_item_id
      WHERE ipi.parcel_id = v_missing_parcel.id
    LOOP
      v_unit_cost := COALESCE(v_missing_item.unit_cost, 0);
      v_issue_id := NULL;

      IF v_missing_parcel.po_id IS NOT NULL THEN
        INSERT INTO public.order_issues (issue_type, po_id, product_id, status, reported_by_name)
        VALUES ('purchase_discrepancy', v_missing_parcel.po_id, v_missing_item.product_id, 'open', COALESCE(p_staff_name, 'Inventory Staff'))
        RETURNING id INTO v_issue_id;

        INSERT INTO public.order_issue_messages (issue_id, sender_role, sender_name, message, requires_attention)
        VALUES (
          v_issue_id,
          'inventory',
          COALESCE(p_staff_name, 'Inventory Staff'),
          format('Missing from PH bag %s: expected %s pcs never found in bag.', v_pkg.ph_tracking_no, v_missing_item.expected_qty),
          true
        );
      END IF;

      INSERT INTO public.pdd_dispute_claims (
        order_issue_id, po_id, po_item_id, parcel_id, parcel_item_id, package_id, product_id,
        platform, platform_order_no, china_tracking_no, ph_tracking_no,
        claim_type, fault_party, expected_qty, received_qty, affected_qty,
        estimated_loss_php, proof_photo_paths, delivered_at, dispute_deadline_at,
        status, dispute_notes, created_by_name
      )
      VALUES (
        v_issue_id, v_missing_parcel.po_id, v_missing_item.po_item_id, v_missing_parcel.id, v_missing_item.id, p_package_id, v_missing_item.product_id,
        COALESCE(NULLIF(trim(v_missing_parcel.platform), ''), NULLIF(trim(v_pkg.platform), ''), 'Pinduoduo'),
        v_missing_parcel.platform_order_no, v_missing_parcel.china_tracking_no, v_pkg.ph_tracking_no,
        'missing_from_bag', 'consolidator_ph', v_missing_item.expected_qty, 0, v_missing_item.expected_qty,
        ROUND(v_unit_cost * v_missing_item.expected_qty, 2),
        CASE WHEN v_pkg.outer_photo_path IS NOT NULL THEN ARRAY[v_pkg.outer_photo_path] ELSE '{}'::text[] END,
        v_delivered, v_deadline,
        'open', COALESCE(NULLIF(trim(p_notes), ''), 'Parcel expected in PH bag but missing on unbox'),
        COALESCE(p_staff_name, 'Inventory Staff')
      )
      RETURNING id INTO v_claim_id;

      v_claim_ids := array_append(v_claim_ids, v_claim_id);
    END LOOP;

    IF v_missing_parcel.po_id IS NOT NULL THEN
      INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
      VALUES (
        v_missing_parcel.po_id,
        'note',
        'Flagged missing from PH bag ' || v_pkg.ph_tracking_no,
        COALESCE(p_staff_name, 'Inventory Staff')
      );
    END IF;
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.inbound_parcels
    WHERE package_id = p_package_id
      AND status IN ('discrepancy', 'missing_from_bag', 'partial_split')
  ) INTO v_has_discrepancy;

  v_pkg_status := CASE WHEN v_missing_count > 0 OR v_has_discrepancy THEN 'discrepancy' ELSE 'completed' END;

  SELECT id INTO v_u2_id FROM public.warehouses WHERE code = 'UNIT2' LIMIT 1;
  SELECT COALESCE(SUM(ipi.received_qty), 0)::int INTO v_good_pieces
  FROM public.inbound_parcel_items ipi
  JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
  WHERE ip.package_id = p_package_id;

  IF v_pkg.handoff_status = 'transferred_to_3c' THEN
    v_handoff_status := 'transferred_to_3c';
  ELSIF v_u2_id IS NOT NULL AND v_pkg.warehouse_id = v_u2_id AND v_good_pieces > 0 THEN
    v_handoff_status := 'ready_for_3c';
  ELSE
    v_handoff_status := 'none';
  END IF;

  UPDATE public.inbound_packages
  SET status = v_pkg_status,
      handoff_status = v_handoff_status,
      completed_at = now(),
      notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
      updated_at = now()
  WHERE id = p_package_id;

  RETURN jsonb_build_object(
    'package_id', p_package_id,
    'status', v_pkg_status,
    'handoff_status', v_handoff_status,
    'missing_parcels_count', v_missing_count,
    'short_lines_count', v_short_lines,
    'created_claim_ids', to_jsonb(v_claim_ids)
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
