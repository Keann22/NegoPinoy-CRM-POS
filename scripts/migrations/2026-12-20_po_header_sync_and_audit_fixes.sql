-- Unified PO-header status sync, reconcile_parcel_item downgrade/timestamp fixes,
-- and scan_inner_parcel_in_package closed-PO bind guard (2026-12-20 build-audit fixes).

-- 1. Unified helper to keep purchase_orders.status in sync with purchase_order_items
CREATE OR REPLACE FUNCTION public.sync_purchase_order_header_status(
  p_po_id uuid,
  p_mark_delivered boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_po public.purchase_orders%ROWTYPE;
  v_total_lines integer := 0;
  v_open_lines integer := 0;
  v_received_lines integer := 0;
BEGIN
  IF p_po_id IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_po FROM public.purchase_orders WHERE id = p_po_id;
  IF v_po.id IS NULL OR COALESCE(v_po.notes, '') = 'STAFF_DRAFT' THEN
    RETURN;
  END IF;

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE status = 'pending_receipt')::int,
    count(*) FILTER (WHERE COALESCE(received_qty, 0) > 0)::int
  INTO v_total_lines, v_open_lines, v_received_lines
  FROM public.purchase_order_items
  WHERE po_id = p_po_id;

  IF v_total_lines = 0 THEN
    RETURN;
  END IF;

  IF v_open_lines = 0 THEN
    UPDATE public.purchase_orders
    SET status = 'received',
        tracking_stage = CASE
          WHEN p_mark_delivered AND tracking_route IS NOT NULL THEN 'delivered'
          ELSE tracking_stage
        END,
        tracking_stage_at = CASE
          WHEN p_mark_delivered AND tracking_route IS NOT NULL THEN
            CASE WHEN tracking_stage = 'delivered' THEN COALESCE(tracking_stage_at, now()) ELSE now() END
          ELSE tracking_stage_at
        END
    WHERE id = p_po_id
      AND (
        status <> 'received'
        OR (p_mark_delivered AND tracking_route IS NOT NULL AND COALESCE(tracking_stage, '') <> 'delivered')
      );
  ELSIF v_received_lines > 0 THEN
    UPDATE public.purchase_orders
    SET status = 'partially_received'
    WHERE id = p_po_id
      AND status <> 'partially_received';
  ELSE
    UPDATE public.purchase_orders
    SET status = 'pending_receipt'
    WHERE id = p_po_id
      AND status <> 'pending_receipt';
  END IF;
END;
$function$;

-- 2. Trigger on purchase_order_items so regular Receiving, Delivery Slips,
--    Close Short, and Receipt Corrections also keep purchase_orders.status in sync.
CREATE OR REPLACE FUNCTION public.trg_sync_po_header_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.sync_purchase_order_header_status(COALESCE(NEW.po_id, OLD.po_id), false);
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS trg_purchase_order_items_sync_header ON public.purchase_order_items;
CREATE TRIGGER trg_purchase_order_items_sync_header
AFTER UPDATE OF status, received_qty OR DELETE ON public.purchase_order_items
FOR EACH ROW
EXECUTE FUNCTION public.trg_sync_po_header_status();

-- 3. Update reconcile_parcel_item to delegate header sync (handling upgrades, downgrades,
--    0-item guard, and fresh tracking_stage_at when transitioning to 'delivered').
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
    SELECT EXISTS (
      SELECT 1 FROM public.purchase_order_items WHERE po_id = v_parcel.po_id
    ) AND NOT EXISTS (
      SELECT 1 FROM public.purchase_order_items
      WHERE po_id = v_parcel.po_id AND status = 'pending_receipt'
    ) INTO v_po_all_received;

    PERFORM public.sync_purchase_order_header_status(v_parcel.po_id, true);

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

-- 4. Guard scan_inner_parcel_in_package against auto-binding stale parcels from already-received POs
--    into a new bag (while still allowing Live Test Samples where po_id IS NULL and same-bag scans).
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
  --    (skip cross-bag binding for parcels whose parent PO is already received)
  FOR v_parcel IN
    SELECT ip.*
    FROM public.inbound_parcels ip
    WHERE (
        lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
        OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
      )
      AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) < 3
      AND (
        ip.package_id IS NOT DISTINCT FROM p_package_id
        OR ip.po_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.purchase_orders po
          WHERE po.id = ip.po_id AND po.status <> 'received'
        )
      )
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
