-- PDD Phase 1.2: Direct product search & receive for unrecognized inner China boxes (2026-12-03)

CREATE OR REPLACE FUNCTION public.add_unlinked_product_to_package(
  p_package_id uuid,
  p_china_tracking_no text DEFAULT NULL::text,
  p_product_id uuid DEFAULT NULL::uuid,
  p_qty integer DEFAULT 1,
  p_warehouse_id uuid DEFAULT NULL::uuid,
  p_label_photo_path text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text,
  p_staff_id uuid DEFAULT NULL::uuid,
  p_staff_name text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := NULLIF(trim(coalesce(p_china_tracking_no, '')), '');
  v_parcel public.inbound_parcels%ROWTYPE;
  v_item public.inbound_parcel_items%ROWTYPE;
  v_item_id uuid;
  v_target_qty integer;
  v_note text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'Product is required';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR p_qty > 10000 THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 10000';
  END IF;
  IF v_code IS NOT NULL AND (
    v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4
  ) THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan or enter a valid tracking number.', v_code;
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products p
    WHERE p.id = p_product_id
      AND COALESCE(p.name, '') NOT LIKE '[DELETED]%'
  ) THEN
    RAISE EXCEPTION 'Product not found or deleted';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.products c
    WHERE c.parent_id = p_product_id
      AND COALESCE(c.name, '') NOT LIKE '[DELETED]%'
  ) THEN
    RAISE EXCEPTION 'Product has variants — please select a specific variant';
  END IF;

  v_note := COALESCE(
    NULLIF(trim(coalesce(p_notes, '')), ''),
    'Direct product entry during unbox (no matched PO)'
  );

  IF v_code IS NOT NULL THEN
    SELECT * INTO v_parcel
    FROM public.inbound_parcels
    WHERE package_id = p_package_id
      AND lower(trim(coalesce(china_tracking_no, ''))) = lower(v_code)
    ORDER BY created_at ASC
    LIMIT 1;
  END IF;

  IF v_parcel.id IS NOT NULL THEN
    UPDATE public.inbound_parcels
    SET scanned_at = COALESCE(scanned_at, now()),
        label_photo_path = COALESCE(p_label_photo_path, label_photo_path),
        extra_notes = COALESCE(NULLIF(trim(coalesce(p_notes, '')), ''), extra_notes),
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
      'in_bag',
      p_label_photo_path,
      now(),
      true,
      v_note
    )
    RETURNING * INTO v_parcel;
  END IF;

  SELECT * INTO v_item
  FROM public.inbound_parcel_items
  WHERE parcel_id = v_parcel.id
    AND product_id = p_product_id
    AND po_item_id IS NULL
  LIMIT 1;

  IF v_item.id IS NOT NULL THEN
    v_item_id := v_item.id;
    v_target_qty := v_item.received_qty + p_qty;
    UPDATE public.inbound_parcel_items
    SET expected_qty = expected_qty + p_qty,
        updated_at = now()
    WHERE id = v_item_id;
  ELSE
    INSERT INTO public.inbound_parcel_items (
      parcel_id,
      po_item_id,
      product_id,
      expected_qty,
      received_qty,
      condition
    )
    VALUES (
      v_parcel.id,
      NULL,
      p_product_id,
      p_qty,
      0,
      'pending'
    )
    RETURNING id INTO v_item_id;
    v_target_qty := p_qty;
  END IF;

  PERFORM public.reconcile_parcel_item(
    v_item_id,
    v_target_qty,
    0,
    0,
    false,
    CASE WHEN p_label_photo_path IS NOT NULL THEN ARRAY[p_label_photo_path] ELSE NULL END,
    v_note,
    COALESCE(p_warehouse_id, v_pkg.warehouse_id),
    p_staff_id,
    p_staff_name
  );

  RETURN jsonb_build_object(
    'parcel_id', v_parcel.id,
    'parcel_item_id', v_item_id,
    'product_id', p_product_id,
    'received_qty', v_target_qty,
    'china_tracking_no', v_parcel.china_tracking_no
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.add_unlinked_product_to_package(uuid, text, uuid, integer, uuid, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_unlinked_product_to_package(uuid, text, uuid, integer, uuid, text, text, uuid, text) TO authenticated, service_role;
