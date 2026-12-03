-- PDD Phase 1.1: 2-stage inner China box scanning, extra/unlinked box logging,
-- and barcode / PO-tracking hydration fixes (2026-12-03)

ALTER TABLE public.inbound_parcels
  ADD COLUMN IF NOT EXISTS is_extra_unlinked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS extra_notes text;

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

  IF v_wh_id IS NULL THEN
    SELECT id INTO v_wh_id FROM public.warehouses WHERE code = 'UNIT1' LIMIT 1;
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
        INSERT INTO public.inbound_packages (
          ph_tracking_no, courier, status, warehouse_id, delivered_at,
          unboxed_by_id, unboxed_by_name, unboxed_at
        )
        VALUES (
          v_code, 'Direct / Single Parcel', 'unboxing', v_wh_id, now(),
          p_staff_id, p_staff_name, now()
        )
        ON CONFLICT (ph_tracking_no) DO UPDATE
          SET status = CASE WHEN inbound_packages.status IN ('in_transit', 'delivered') THEN 'unboxing' ELSE inbound_packages.status END,
              delivered_at = COALESCE(inbound_packages.delivered_at, now()),
              unboxed_at = COALESCE(inbound_packages.unboxed_at, now()),
              unboxed_by_id = COALESCE(inbound_packages.unboxed_by_id, p_staff_id),
              unboxed_by_name = COALESCE(inbound_packages.unboxed_by_name, p_staff_name),
              warehouse_id = COALESCE(p_warehouse_id, inbound_packages.warehouse_id, v_wh_id),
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
    INSERT INTO public.inbound_packages (
      ph_tracking_no,
      courier,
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
      'unboxing',
      v_wh_id,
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
        warehouse_id = COALESCE(p_warehouse_id, warehouse_id, v_wh_id),
        updated_at = now()
    WHERE id = v_pkg.id
    RETURNING * INTO v_pkg;
  END IF;

  -- Hydrate any open purchase orders whose tracking_no matches this PH bag tracking
  FOR v_po IN
    SELECT po.id, po.platform_order_no
    FROM public.purchase_orders po
    WHERE po.status NOT IN ('received', 'cancelled', 'staff_draft', 'STAFF_DRAFT')
      AND lower(trim(coalesce(po.tracking_no, ''))) = lower(v_pkg.ph_tracking_no)
  LOOP
    SELECT id INTO v_po_parcel_id
    FROM public.inbound_parcels
    WHERE po_id = v_po.id
    ORDER BY (package_id = v_pkg.id) DESC, created_at ASC
    LIMIT 1;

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
        'Pinduoduo',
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

    INSERT INTO public.inbound_parcel_items (
      parcel_id, po_item_id, product_id, expected_qty, received_qty, condition
    )
    SELECT
      v_po_parcel_id,
      poi.id,
      poi.product_id,
      GREATEST(0, ROUND(poi.expected_qty - COALESCE(poi.received_qty, 0))::int),
      0,
      'pending'
    FROM public.purchase_order_items poi
    WHERE poi.po_id = v_po.id
      AND poi.status = 'pending_receipt'
      AND poi.expected_qty > COALESCE(poi.received_qty, 0)
      AND poi.product_id IS NOT NULL
    ON CONFLICT (parcel_id, po_item_id) WHERE po_item_id IS NOT NULL DO NOTHING;
  END LOOP;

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

  -- 1. Already inside this bag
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

  -- 2. Exists in another / unlinked parcel or an open PO
  SELECT * INTO v_parcel
  FROM public.inbound_parcels
  WHERE lower(trim(coalesce(china_tracking_no, ''))) = lower(v_code)
     OR lower(trim(coalesce(platform_order_no, ''))) = lower(v_code)
  ORDER BY (package_id IS NULL) DESC, created_at DESC
  LIMIT 1;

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
        'Pinduoduo',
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
      INSERT INTO public.inbound_parcel_items (
        parcel_id, po_item_id, product_id, expected_qty, received_qty, condition
      )
      SELECT
        v_parcel.id,
        poi.id,
        poi.product_id,
        GREATEST(0, ROUND(poi.expected_qty - COALESCE(poi.received_qty, 0))::int),
        0,
        'pending'
      FROM public.purchase_order_items poi
      WHERE poi.po_id = v_parcel.po_id
        AND poi.status = 'pending_receipt'
        AND poi.expected_qty > COALESCE(poi.received_qty, 0)
        AND poi.product_id IS NOT NULL
      ON CONFLICT (parcel_id, po_item_id) WHERE po_item_id IS NOT NULL DO NOTHING;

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

  -- 3. Not found anywhere
  RETURN jsonb_build_object(
    'outcome', 'not_found',
    'parcel_id', NULL,
    'po_id', NULL,
    'china_tracking_no', v_code
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_extra_unlinked_parcel(
  p_package_id uuid,
  p_china_tracking_no text,
  p_label_photo_path text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text,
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
  v_note text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4 THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan or enter a valid tracking number.', v_code;
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  v_note := COALESCE(
    NULLIF(trim(coalesce(p_notes, '')), ''),
    'Extra / unlinked inner box logged by ' || COALESCE(p_staff_name, 'Inventory Staff')
  );

  SELECT * INTO v_parcel
  FROM public.inbound_parcels
  WHERE package_id = p_package_id
    AND lower(trim(coalesce(china_tracking_no, ''))) = lower(v_code)
  LIMIT 1;

  IF v_parcel.id IS NOT NULL THEN
    UPDATE public.inbound_parcels
    SET is_extra_unlinked = true,
        extra_notes = v_note,
        label_photo_path = COALESCE(p_label_photo_path, label_photo_path),
        status = 'discrepancy',
        scanned_at = COALESCE(scanned_at, now()),
        updated_at = now()
    WHERE id = v_parcel.id
    RETURNING * INTO v_parcel;
  ELSE
    INSERT INTO public.inbound_parcels (
      china_tracking_no,
      platform,
      package_id,
      status,
      label_photo_path,
      scanned_at,
      is_extra_unlinked,
      extra_notes
    )
    VALUES (
      v_code,
      'Pinduoduo',
      p_package_id,
      'discrepancy',
      p_label_photo_path,
      now(),
      true,
      v_note
    )
    RETURNING * INTO v_parcel;
  END IF;

  RETURN jsonb_build_object(
    'parcel_id', v_parcel.id,
    'china_tracking_no', v_parcel.china_tracking_no,
    'is_extra_unlinked', v_parcel.is_extra_unlinked
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.lookup_or_start_package_unbox(text, uuid, uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lookup_or_start_package_unbox(text, uuid, uuid, text, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.scan_inner_parcel_in_package(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scan_inner_parcel_in_package(uuid, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.log_extra_unlinked_parcel(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_extra_unlinked_parcel(uuid, text, text, text, text) TO authenticated, service_role;
