-- Allow scanning one inner China tracking # to bind & hydrate ALL matching
-- open POs/parcels (e.g. two PDD orders sharing JT5544090236124) instead of
-- stopping at LIMIT 1 on an already-received parcel (2026-12-07).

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
  v_parcel RECORD;
  v_po RECORD;
  v_supplier_id uuid;
  v_new_parcel_id uuid;
  v_opened_bag text;
  v_any_matched boolean := false;
  v_any_bound boolean := false;
  v_best_parcel_id uuid;
  v_best_po_id uuid;
  v_best_tracking text;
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

  -- Check if all matching parcels are locked inside another already-opened bag
  SELECT pkg.ph_tracking_no INTO v_opened_bag
  FROM public.inbound_parcels ip
  JOIN public.inbound_packages pkg ON pkg.id = ip.package_id
  WHERE (
      lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
      OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
    )
    AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) = 3
  LIMIT 1;

  -- 1. Bind & hydrate all matching parcels not locked in another opened bag
  FOR v_parcel IN
    SELECT ip.*
    FROM public.inbound_parcels ip
    WHERE (
        lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
        OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
      )
      AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) < 3
    ORDER BY
      EXISTS (
        SELECT 1 FROM public.purchase_order_items poi
        WHERE poi.po_id = ip.po_id
          AND poi.status = 'pending_receipt'
          AND poi.expected_qty > COALESCE(poi.received_qty, 0)
      ) DESC,
      public.pdd_parcel_bag_priority(ip.package_id, p_package_id),
      ip.created_at ASC
  LOOP
    v_any_matched := true;

    IF v_parcel.package_id IS DISTINCT FROM p_package_id THEN
      v_any_bound := true;
      UPDATE public.inbound_parcels
      SET package_id = p_package_id,
          status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
          scanned_at = COALESCE(scanned_at, now()),
          updated_at = now()
      WHERE id = v_parcel.id;

      IF v_parcel.po_id IS NOT NULL THEN
        INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
        VALUES (
          v_parcel.po_id,
          'note',
          'Linked via inner-box scan to PH bag ' || v_pkg.ph_tracking_no,
          COALESCE(p_staff_name, 'Inventory Staff')
        );
      END IF;
    ELSE
      UPDATE public.inbound_parcels
      SET scanned_at = COALESCE(scanned_at, now()),
          status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
          updated_at = now()
      WHERE id = v_parcel.id;
    END IF;

    IF v_parcel.po_id IS NOT NULL THEN
      PERFORM public.pdd_add_open_po_lines_to_parcel(v_parcel.id);
    END IF;
  END LOOP;

  -- 2. Hydrate any open POs matching v_code that don't have a parcel yet
  FOR v_po IN
    SELECT po.*
    FROM public.purchase_orders po
    WHERE po.status NOT IN ('received', 'cancelled', 'staff_draft', 'STAFF_DRAFT')
      AND (
        lower(trim(coalesce(po.tracking_no, ''))) = lower(v_code)
        OR lower(trim(coalesce(po.platform_order_no, ''))) = lower(v_code)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.inbound_parcels ip
        WHERE ip.po_id = po.id
          AND (
            lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
            OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
          )
      )
    ORDER BY po.created_at DESC
  LOOP
    v_any_matched := true;
    v_any_bound := true;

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
    RETURNING id INTO v_new_parcel_id;

    PERFORM public.pdd_add_open_po_lines_to_parcel(v_new_parcel_id);

    INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
    VALUES (
      v_po.id,
      'note',
      'Linked via inner-box scan to PH bag ' || v_pkg.ph_tracking_no,
      COALESCE(p_staff_name, 'Inventory Staff')
    );
  END LOOP;

  IF NOT v_any_matched THEN
    IF v_opened_bag IS NOT NULL THEN
      RAISE EXCEPTION 'This box is already in bag % (opened). Open that bag to count it.', v_opened_bag;
    END IF;
    RETURN jsonb_build_object(
      'outcome', 'not_found',
      'parcel_id', NULL,
      'po_id', NULL,
      'china_tracking_no', v_code
    );
  END IF;

  PERFORM public.pdd_sync_pending_bag_lines(p_package_id);

  -- Prefer returning the parcel that actually has open items to count
  SELECT ip.id, ip.po_id, COALESCE(ip.china_tracking_no, v_code)
  INTO v_best_parcel_id, v_best_po_id, v_best_tracking
  FROM public.inbound_parcels ip
  WHERE ip.package_id = p_package_id
    AND (
      lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
      OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
    )
  ORDER BY
    EXISTS (SELECT 1 FROM public.inbound_parcel_items ipi WHERE ipi.parcel_id = ip.id) DESC,
    ip.created_at ASC
  LIMIT 1;

  RETURN jsonb_build_object(
    'outcome', CASE WHEN v_any_bound THEN 'auto_bound' ELSE 'in_bag' END,
    'parcel_id', v_best_parcel_id,
    'po_id', v_best_po_id,
    'china_tracking_no', COALESCE(v_best_tracking, v_code)
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
