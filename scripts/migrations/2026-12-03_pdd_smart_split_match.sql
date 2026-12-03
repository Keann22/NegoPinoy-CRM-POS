-- PDD Phase 1.3: Smart split-box & open-PO auto-match for unrecognized inner China boxes (2026-12-03)

CREATE OR REPLACE FUNCTION public.receive_split_box_onto_bag_item(
  p_parcel_item_id uuid,
  p_china_tracking_no text DEFAULT NULL::text,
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
  v_item public.inbound_parcel_items%ROWTYPE;
  v_parcel public.inbound_parcels%ROWTYPE;
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := NULLIF(trim(coalesce(p_china_tracking_no, '')), '');
  v_new_qty integer;
  v_note_part text;
  v_note text;
  v_photos text[];
  v_rec jsonb;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR p_qty > 10000 THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 10000';
  END IF;
  IF v_code IS NOT NULL AND (
    v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4
  ) THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan or enter a valid tracking number.', v_code;
  END IF;

  SELECT * INTO v_item FROM public.inbound_parcel_items WHERE id = p_parcel_item_id FOR UPDATE;
  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Parcel item not found';
  END IF;

  SELECT * INTO v_parcel FROM public.inbound_parcels WHERE id = v_item.parcel_id;
  IF v_parcel.package_id IS NOT NULL THEN
    SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = v_parcel.package_id;
  END IF;

  v_new_qty := COALESCE(v_item.received_qty, 0) + p_qty;

  v_note_part := 'Split box'
    || CASE WHEN v_code IS NOT NULL THEN ' (' || v_code || ')' ELSE '' END
    || ': +' || p_qty || ' pcs'
    || CASE WHEN NULLIF(trim(coalesce(p_notes, '')), '') IS NOT NULL THEN ' — ' || trim(p_notes) ELSE '' END;

  v_note := CASE
    WHEN NULLIF(trim(coalesce(v_item.notes, '')), '') IS NOT NULL THEN trim(v_item.notes) || '; ' || v_note_part
    ELSE v_note_part
  END;

  v_photos := COALESCE(v_item.unbox_photo_paths, '{}'::text[]);
  IF p_label_photo_path IS NOT NULL AND NOT (p_label_photo_path = ANY(v_photos)) THEN
    v_photos := array_append(v_photos, p_label_photo_path);
  END IF;

  v_rec := public.reconcile_parcel_item(
    p_parcel_item_id,
    v_new_qty,
    COALESCE(v_item.damaged_qty, 0),
    COALESCE(v_item.wrong_item_qty, 0),
    false,
    v_photos,
    v_note,
    COALESCE(p_warehouse_id, v_pkg.warehouse_id),
    p_staff_id,
    p_staff_name
  );

  RETURN jsonb_build_object(
    'parcel_id', v_item.parcel_id,
    'parcel_item_id', v_item.id,
    'received_qty', v_new_qty,
    'expected_qty', v_item.expected_qty,
    'condition', v_rec->>'condition',
    'china_tracking_no', v_code
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.receive_product_onto_open_po(
  p_package_id uuid,
  p_po_item_id uuid,
  p_china_tracking_no text DEFAULT NULL::text,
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
  v_po_item public.purchase_order_items%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_code text := NULLIF(trim(coalesce(p_china_tracking_no, '')), '');
  v_existing_bag_item_id uuid;
  v_parcel public.inbound_parcels%ROWTYPE;
  v_item_id uuid;
  v_cur_rec integer := 0;
  v_target_qty integer;
  v_note text;
  v_rec jsonb;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_po_item_id IS NULL THEN
    RAISE EXCEPTION 'PO item is required';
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

  SELECT * INTO v_po_item FROM public.purchase_order_items WHERE id = p_po_item_id;
  IF v_po_item.id IS NULL OR v_po_item.status <> 'pending_receipt' OR v_po_item.product_id IS NULL THEN
    RAISE EXCEPTION 'Open PO item not found or already received';
  END IF;

  SELECT * INTO v_po FROM public.purchase_orders WHERE id = v_po_item.po_id;
  IF v_po.id IS NULL THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.products c
    WHERE c.parent_id = v_po_item.product_id
      AND COALESCE(c.name, '') NOT LIKE '[DELETED]%'
  ) THEN
    RAISE EXCEPTION 'Product has variants — please select a specific variant';
  END IF;

  SELECT ipi.id INTO v_existing_bag_item_id
  FROM public.inbound_parcel_items ipi
  JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
  WHERE ip.package_id = p_package_id
    AND ipi.po_item_id = p_po_item_id
  LIMIT 1;

  IF v_existing_bag_item_id IS NOT NULL THEN
    RETURN public.receive_split_box_onto_bag_item(
      v_existing_bag_item_id,
      v_code,
      p_qty,
      p_warehouse_id,
      p_label_photo_path,
      p_notes,
      p_staff_id,
      p_staff_name
    );
  END IF;

  IF v_code IS NOT NULL THEN
    SELECT * INTO v_parcel
    FROM public.inbound_parcels
    WHERE package_id = p_package_id
      AND po_id = v_po.id
      AND lower(trim(coalesce(china_tracking_no, ''))) = lower(v_code)
    LIMIT 1;
  END IF;

  IF v_parcel.id IS NULL THEN
    INSERT INTO public.inbound_parcels (
      china_tracking_no,
      platform,
      platform_order_no,
      po_id,
      supplier_id,
      package_id,
      status,
      label_photo_path,
      scanned_at
    )
    VALUES (
      v_code,
      'Pinduoduo',
      NULLIF(trim(v_po.platform_order_no), ''),
      v_po.id,
      v_po_item.supplier_id,
      p_package_id,
      'in_bag',
      p_label_photo_path,
      now()
    )
    RETURNING * INTO v_parcel;
  END IF;

  SELECT id, received_qty INTO v_item_id, v_cur_rec
  FROM public.inbound_parcel_items
  WHERE parcel_id = v_parcel.id
    AND po_item_id = v_po_item.id
  LIMIT 1;

  IF v_item_id IS NOT NULL THEN
    v_target_qty := COALESCE(v_cur_rec, 0) + p_qty;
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
      v_po_item.id,
      v_po_item.product_id,
      p_qty,
      0,
      'pending'
    )
    RETURNING id INTO v_item_id;
    v_target_qty := p_qty;
  END IF;

  v_note := COALESCE(
    NULLIF(trim(coalesce(p_notes, '')), ''),
    'Matched to open PO via inner-box scan' || CASE WHEN v_code IS NOT NULL THEN ' (' || v_code || ')' ELSE '' END
  );

  v_rec := public.reconcile_parcel_item(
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
    'po_id', v_po.id,
    'po_item_id', v_po_item.id,
    'received_qty', v_target_qty,
    'china_tracking_no', v_parcel.china_tracking_no,
    'condition', v_rec->>'condition'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.receive_split_box_onto_bag_item(uuid, text, integer, uuid, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_split_box_onto_bag_item(uuid, text, integer, uuid, text, text, uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.receive_product_onto_open_po(uuid, uuid, text, integer, uuid, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_product_onto_open_po(uuid, uuid, text, integer, uuid, text, text, uuid, text) TO authenticated, service_role;
