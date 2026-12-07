-- Allow bind_parcel_to_package(p_po_id, p_tracking_or_order) to add a split China box
-- onto a PO that already has a different China box # without overwriting or hijacking box #1 (2026-12-07).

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
  v_is_china_box boolean := v_code IS NOT NULL AND v_code !~ '^[0-9]{6}-[0-9]{12,18}$';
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
    IF v_is_china_box THEN
      -- Check if this exact China box on this PO is already locked in another opened bag
      SELECT pkg.ph_tracking_no INTO v_other_bag
      FROM public.inbound_parcels ip
      JOIN public.inbound_packages pkg ON pkg.id = ip.package_id
      WHERE ip.po_id = p_po_id
        AND lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
        AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) = 3
      LIMIT 1;

      IF v_other_bag IS NOT NULL THEN
        RAISE EXCEPTION 'This box is already in bag % (opened). Open that bag to count it, or use Receive Product.', v_other_bag;
      END IF;

      SELECT ip.* INTO v_parcel
      FROM public.inbound_parcels ip
      WHERE ip.po_id = p_po_id
        AND (
          lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
          OR ip.china_tracking_no IS NULL
        )
        AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) < 3
      ORDER BY
        (lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)) DESC,
        public.pdd_parcel_bag_priority(ip.package_id, p_package_id),
        ip.created_at ASC
      LIMIT 1;
    ELSE
      SELECT ip.* INTO v_parcel
      FROM public.inbound_parcels ip
      WHERE ip.po_id = p_po_id
        AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) < 3
      ORDER BY public.pdd_parcel_bag_priority(ip.package_id, p_package_id), ip.created_at ASC
      LIMIT 1;
    END IF;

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
        CASE WHEN v_is_china_box THEN v_code ELSE COALESCE(v_code, NULLIF(trim(v_po.tracking_no), '')) END,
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

NOTIFY pgrst, 'reload schema';
