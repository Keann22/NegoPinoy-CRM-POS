-- Phase 1.5: Default-to-4A Unboxing + 1-Tap 4A -> 3C Bag Handoff
-- Date: 2026-12-02

ALTER TABLE public.inbound_packages
  ADD COLUMN IF NOT EXISTS handoff_status text NOT NULL DEFAULT 'none'
    CHECK (handoff_status IN ('none', 'ready_for_3c', 'transferred_to_3c')),
  ADD COLUMN IF NOT EXISTS transferred_to_3c_at timestamptz,
  ADD COLUMN IF NOT EXISTS transferred_to_3c_by_name text,
  ADD COLUMN IF NOT EXISTS stock_transfer_id uuid REFERENCES public.stock_transfers(id) ON DELETE SET NULL;

-- Update complete_package_unbox so bags unboxed in UNIT2 (4A) with good pieces
-- are marked handoff_status = 'ready_for_3c' automatically.
CREATE OR REPLACE FUNCTION public.complete_package_unbox(
  p_package_id uuid,
  p_staff_name text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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

  FOR v_missing_parcel IN
    SELECT ip.*
    FROM public.inbound_parcels ip
    WHERE ip.package_id = p_package_id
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
        platform_order_no, china_tracking_no, ph_tracking_no,
        claim_type, fault_party, expected_qty, received_qty, affected_qty,
        estimated_loss_php, proof_photo_paths, delivered_at, dispute_deadline_at,
        status, dispute_notes, created_by_name
      )
      VALUES (
        v_issue_id, v_missing_parcel.po_id, v_missing_item.po_item_id, v_missing_parcel.id, v_missing_item.id, p_package_id, v_missing_item.product_id,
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
    'created_claim_ids', to_jsonb(v_claim_ids)
  );
END;
$$;

-- Atomic 1-tap transfer of a bag's verified good pieces from 4A (UNIT2) to 3C (UNIT1).
CREATE OR REPLACE FUNCTION public.transfer_package_4a_to_3c(
  p_package_id uuid,
  p_staff_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_u1_id uuid;
  v_u2_id uuid;
  v_items jsonb;
  v_item_count integer := 0;
  v_total_pieces integer := 0;
  v_transfer_id uuid;
  v_actor text := COALESCE(NULLIF(trim(p_staff_name), ''), 'Inventory Staff');
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id FOR UPDATE;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;
  IF v_pkg.handoff_status = 'transferred_to_3c' OR v_pkg.stock_transfer_id IS NOT NULL THEN
    RAISE EXCEPTION 'This bag was already transferred to 3C';
  END IF;

  SELECT id INTO v_u1_id FROM public.warehouses WHERE code = 'UNIT1' LIMIT 1;
  SELECT id INTO v_u2_id FROM public.warehouses WHERE code = 'UNIT2' LIMIT 1;
  IF v_u1_id IS NULL OR v_u2_id IS NULL THEN
    RAISE EXCEPTION 'Warehouses 3C / 4A not found';
  END IF;
  IF v_pkg.warehouse_id IS DISTINCT FROM v_u2_id THEN
    RAISE EXCEPTION 'Package is not currently assigned to 4A';
  END IF;

  SELECT
    COALESCE(jsonb_agg(jsonb_build_object('productId', product_id, 'quantity', total_qty)), '[]'::jsonb),
    COUNT(*)::int,
    COALESCE(SUM(total_qty), 0)::int
  INTO v_items, v_item_count, v_total_pieces
  FROM (
    SELECT ipi.product_id, SUM(ipi.received_qty)::int AS total_qty
    FROM public.inbound_parcel_items ipi
    JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
    WHERE ip.package_id = p_package_id
      AND ipi.received_qty > 0
    GROUP BY ipi.product_id
  ) agg;

  IF v_total_pieces > 0 THEN
    v_transfer_id := public.execute_stock_transfer(
      v_u2_id,
      v_u1_id,
      v_items,
      'PDD Bag ' || v_pkg.ph_tracking_no || ' (4A -> 3C)',
      v_actor
    );
  END IF;

  UPDATE public.inbound_packages
  SET warehouse_id = v_u1_id,
      handoff_status = 'transferred_to_3c',
      transferred_to_3c_at = now(),
      transferred_to_3c_by_name = v_actor,
      stock_transfer_id = v_transfer_id,
      updated_at = now()
  WHERE id = p_package_id;

  RETURN jsonb_build_object(
    'package_id', p_package_id,
    'transfer_id', v_transfer_id,
    'total_pieces', v_total_pieces,
    'item_count', v_item_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_package_4a_to_3c(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_package_4a_to_3c(uuid, text) TO authenticated, service_role;
