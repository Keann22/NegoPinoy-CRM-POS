-- Atomic same-customer pre-shipping order merge (2026-12-09).
-- 1. Allow merge_orders() to bypass trg_shelf_sync_order() via transaction-local
--    app.merging_orders = 'true' so moving order_items and cancelling absorbed
--    orders never emits fake put_back movements or put-back tasks.
-- 2. Create public.merge_orders(...) RPC (service_role only).

CREATE OR REPLACE FUNCTION public.trg_shelf_sync_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if current_setting('app.merging_orders', true) = 'true' then
    return null;
  end if;
  if not shelf_stock_is_live() then
    return null;
  end if;
  if TG_TABLE_NAME = 'orders' then
    perform sync_order_shelf_picks(new.id, 'orders');
  elsif TG_OP = 'INSERT' then
    perform sync_order_shelf_picks(new.order_id, TG_TABLE_NAME);
  elsif TG_OP = 'DELETE' then
    perform sync_order_shelf_picks(old.order_id, TG_TABLE_NAME);
  else
    perform sync_order_shelf_picks(old.order_id, TG_TABLE_NAME);
    if new.order_id is distinct from old.order_id then
      perform sync_order_shelf_picks(new.order_id, TG_TABLE_NAME);
    end if;
  end if;
  return null;
exception when others then
  begin
    insert into shelf_stock_errors (context, message) values ('trigger ' || TG_TABLE_NAME, SQLERRM);
  exception when others then null;
  end;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.merge_orders(
  p_target_order_id uuid,
  p_source_order_ids uuid[],
  p_payment_method text,
  p_actor_name text,
  p_installment_months integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_source_ids uuid[];
  v_all_ids uuid[];
  v_orders_count integer := 0;
  v_distinct_customers integer := 0;
  v_customer_id uuid;
  v_target_rec RECORD;
  v_rec RECORD;
  v_unpicked_statuses text[] := ARRAY['Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold'];
  v_picked_statuses text[] := ARRAY['Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping'];
  v_has_unpicked boolean := false;
  v_has_picked boolean := false;
  v_all_pending_payment boolean := true;
  v_has_only_picked boolean := false;
  v_reverted_from_packed boolean := false;
  v_needs_reprint_alert boolean := false;
  v_stage_group text;
  v_new_status text;

  v_target_short text;
  v_source_shorts_csv text;
  v_actor text := COALESCE(NULLIF(TRIM(p_actor_name), ''), 'Staff');

  v_new_subtotal numeric := 0;
  v_new_discount numeric := 0;
  v_new_insurance numeric := 0;
  v_new_shipping_fee numeric := 0;
  v_new_platform_fees numeric := 0;
  v_new_total numeric := 0;
  v_combined_paid numeric := 0;
  v_new_amount_paid numeric := 0;
  v_new_balance_due numeric := 0;
  v_new_inst_months integer := NULL;
  v_new_monthly numeric := NULL;
  v_merged_notes text;

  v_moved_payments integer := 0;
  v_moved_items integer := 0;
  v_open_issues_count integer := 0;

  v_dup RECORD;
  v_issue RECORD;
  v_hold_group_ids uuid[];
  v_gid uuid;
  v_rem_count integer;
  v_rem_order_id uuid;
  v_sib RECORD;
  v_other_shorts text;
  v_new_reason text;
  v_bus_src_id uuid;
BEGIN
  IF p_target_order_id IS NULL THEN
    RAISE EXCEPTION 'Target order is required.';
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(COALESCE(p_source_order_ids, ARRAY[]::uuid[])) AS x
    WHERE x IS NOT NULL AND x <> p_target_order_id
    ORDER BY x
  ) INTO v_source_ids;

  IF COALESCE(array_length(v_source_ids, 1), 0) < 1 THEN
    RAISE EXCEPTION 'Select at least one other order to merge into the target order.';
  END IF;

  IF p_payment_method NOT IN ('COD', 'Lay-away', 'Full Payment', 'Installment') THEN
    RAISE EXCEPTION 'Invalid payment method: %', COALESCE(p_payment_method, 'NULL');
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(v_source_ids || ARRAY[p_target_order_id]) AS x
    ORDER BY x
  ) INTO v_all_ids;

  -- Lock all involved orders in deterministic order to prevent deadlocks / concurrent edits.
  FOR v_rec IN
    SELECT *
    FROM public.orders
    WHERE id = ANY(v_all_ids)
    ORDER BY id
    FOR UPDATE
  LOOP
    v_orders_count := v_orders_count + 1;
    IF v_rec.id = p_target_order_id THEN
      v_target_rec := v_rec;
    END IF;
    IF TRIM(COALESCE(v_rec.tracking_number, '')) <> '' THEN
      RAISE EXCEPTION 'Order #% already has tracking number (%) and cannot be merged.', upper(left(v_rec.id::text, 7)), v_rec.tracking_number;
    END IF;
    IF v_rec.status = ANY(v_unpicked_statuses) THEN
      v_has_unpicked := true;
    ELSIF v_rec.status = ANY(v_picked_statuses) THEN
      v_has_picked := true;
    ELSE
      RAISE EXCEPTION 'Order #% is in status "%" and cannot be merged.', upper(left(v_rec.id::text, 7)), v_rec.status;
    END IF;
    IF v_rec.status <> 'Pending Payment' THEN
      v_all_pending_payment := false;
    END IF;
    IF v_rec.status = 'Picked' THEN
      v_has_only_picked := true;
    END IF;
    IF v_rec.status IN ('Packed', 'For Shipping') THEN
      v_reverted_from_packed := true;
    END IF;
    IF COALESCE(v_rec.is_printed, false) THEN
      v_needs_reprint_alert := true;
    END IF;
  END LOOP;

  IF v_orders_count <> array_length(v_all_ids, 1) OR v_target_rec.id IS NULL THEN
    RAISE EXCEPTION 'One or more selected orders were not found.';
  END IF;

  IF v_has_unpicked AND v_has_picked THEN
    RAISE EXCEPTION 'Cannot merge unpicked orders with already-picked/packed orders. Pick the unpicked order first or merge within the same stage.';
  END IF;

  v_stage_group := CASE WHEN v_has_picked THEN 'picked' ELSE 'unpicked' END;
  IF v_stage_group = 'picked' THEN
    v_needs_reprint_alert := true;
  END IF;

  SELECT COUNT(DISTINCT customer_id), MIN(customer_id::text)::uuid
  INTO v_distinct_customers, v_customer_id
  FROM public.orders
  WHERE id = ANY(v_all_ids);

  IF v_customer_id IS NULL OR v_distinct_customers <> 1 THEN
    RAISE EXCEPTION 'All merged orders must belong to the same customer.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.bus_shipment_orders WHERE order_id = ANY(v_all_ids)) THEN
    RAISE EXCEPTION 'One or more orders are already assigned to a bus shipment.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.customer_returns
    WHERE order_id = ANY(v_all_ids)
      AND COALESCE(status, 'open') NOT IN ('closed', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'One or more orders have an open return case and cannot be merged.';
  END IF;

  v_target_short := upper(left(p_target_order_id::text, 7));
  SELECT string_agg('#' || upper(left(x::text, 7)), ', ' ORDER BY x)
  INTO v_source_shorts_csv
  FROM unnest(v_source_ids) AS x;

  -- Bypass shelf sync trigger while folding items & cancelling absorbed orders.
  PERFORM set_config('app.merging_orders', 'true', true);

  -- 1) Move order_items onto target and clear is_packed so combined items pack together.
  UPDATE public.order_items
  SET order_id = p_target_order_id,
      is_packed = false
  WHERE order_id = ANY(v_source_ids);
  GET DIAGNOSTICS v_moved_items = ROW_COUNT;

  UPDATE public.order_items
  SET is_packed = false
  WHERE order_id = p_target_order_id AND is_packed = true;

  -- Combine duplicate lines sharing (product_id, selling_price_at_sale, discount, price_type).
  FOR v_dup IN
    SELECT
      (array_agg(id ORDER BY id))[1] AS keep_id,
      array_agg(id ORDER BY id) AS all_ids,
      SUM(COALESCE(quantity, 0))::integer AS total_qty,
      ROUND(
        SUM(COALESCE(quantity, 0) * COALESCE(cost_price_at_sale, 0))
        / NULLIF(SUM(COALESCE(quantity, 0)), 0),
        2
      ) AS avg_cost
    FROM public.order_items
    WHERE order_id = p_target_order_id
      AND product_id IS NOT NULL
    GROUP BY product_id, COALESCE(selling_price_at_sale, 0), COALESCE(discount, 0), COALESCE(price_type, '')
    HAVING COUNT(*) > 1
  LOOP
    UPDATE public.order_items
    SET quantity = v_dup.total_qty,
        cost_price_at_sale = COALESCE(v_dup.avg_cost, 0)
    WHERE id = v_dup.keep_id;

    DELETE FROM public.order_items
    WHERE id = ANY(v_dup.all_ids) AND id <> v_dup.keep_id;
  END LOOP;

  -- 2) Fold shelf_stock_order_picks from sources onto target so shelf_stock never drifts.
  INSERT INTO public.shelf_stock_order_picks (order_id, product_id, picked_qty, updated_at)
  SELECT p_target_order_id, product_id, SUM(picked_qty)::integer, now()
  FROM public.shelf_stock_order_picks
  WHERE order_id = ANY(v_source_ids)
  GROUP BY product_id
  ON CONFLICT (order_id, product_id)
  DO UPDATE SET
    picked_qty = public.shelf_stock_order_picks.picked_qty + excluded.picked_qty,
    updated_at = now();

  DELETE FROM public.shelf_stock_order_picks
  WHERE order_id = ANY(v_source_ids);

  -- 3) Consolidate open order_issues (combine duplicate open OS product_ids).
  FOR v_issue IN
    SELECT id, product_id, out_of_stock_qty
    FROM public.order_issues
    WHERE order_id = ANY(v_source_ids) AND status = 'open'
    ORDER BY created_at
  LOOP
    IF v_issue.product_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.order_issues
      WHERE order_id = p_target_order_id AND status = 'open' AND product_id = v_issue.product_id
    ) THEN
      UPDATE public.order_issues
      SET out_of_stock_qty = COALESCE(out_of_stock_qty, 1) + COALESCE(v_issue.out_of_stock_qty, 1),
          updated_at = now()
      WHERE id = (
        SELECT id FROM public.order_issues
        WHERE order_id = p_target_order_id AND status = 'open' AND product_id = v_issue.product_id
        ORDER BY created_at
        LIMIT 1
      );
      DELETE FROM public.order_issues WHERE id = v_issue.id;
    ELSE
      UPDATE public.order_issues
      SET order_id = p_target_order_id,
          updated_at = now()
      WHERE id = v_issue.id;
    END IF;
  END LOOP;

  -- 4) Move non-Rejected payments directly onto target (no Store Credit bounce).
  UPDATE public.payments
  SET order_id = p_target_order_id,
      notes = trim(both E'\n' from coalesce(notes, '') || E'\n[Merged from #' || upper(left(order_id::text, 7)) || ']')
  WHERE order_id = ANY(v_source_ids)
    AND COALESCE(status, '') <> 'Rejected';
  GET DIAGNOSTICS v_moved_payments = ROW_COUNT;

  -- 5) Move procurement sources, borrows, supplier flag answers, and bus_ship_requests BEFORE cancelling sources.
  UPDATE public.procurement_request_sources
  SET order_id = p_target_order_id
  WHERE order_id = ANY(v_source_ids);

  UPDATE public.order_borrows
  SET from_order_id = p_target_order_id
  WHERE from_order_id = ANY(v_source_ids);

  UPDATE public.order_borrows
  SET to_order_id = p_target_order_id
  WHERE to_order_id = ANY(v_source_ids);

  DELETE FROM public.order_borrows
  WHERE from_order_id = to_order_id;

  UPDATE public.supplier_flag_answers sfa
  SET order_id = p_target_order_id
  WHERE sfa.order_id = ANY(v_source_ids)
    AND NOT EXISTS (
      SELECT 1 FROM public.supplier_flag_answers ex
      WHERE ex.flag_id = sfa.flag_id AND ex.order_id = p_target_order_id
    );
  DELETE FROM public.supplier_flag_answers WHERE order_id = ANY(v_source_ids);

  IF NOT EXISTS (SELECT 1 FROM public.bus_ship_requests WHERE order_id = p_target_order_id) THEN
    SELECT order_id INTO v_bus_src_id
    FROM public.bus_ship_requests
    WHERE order_id = ANY(v_source_ids)
    ORDER BY requested_at ASC
    LIMIT 1;
    IF v_bus_src_id IS NOT NULL THEN
      UPDATE public.bus_ship_requests SET order_id = p_target_order_id WHERE order_id = v_bus_src_id;
    END IF;
  END IF;
  DELETE FROM public.bus_ship_requests WHERE order_id = ANY(v_source_ids);

  -- 6) Release ship holds on sources cleanly BEFORE cancelling sources so trg_release_ship_hold does not corrupt target's hold.
  SELECT ARRAY(
    SELECT DISTINCT group_id
    FROM public.order_ship_holds
    WHERE order_id = ANY(v_all_ids) AND released_at IS NULL AND group_id IS NOT NULL
  ) INTO v_hold_group_ids;

  UPDATE public.order_ship_holds
  SET released_at = now(),
      released_by_name = v_actor,
      release_reason = 'merged',
      updated_by_name = v_actor,
      updated_at = now()
  WHERE order_id = ANY(v_source_ids) AND released_at IS NULL;

  IF v_hold_group_ids IS NOT NULL THEN
    FOREACH v_gid IN ARRAY v_hold_group_ids LOOP
      SELECT COUNT(*), MIN(order_id::text)::uuid
      INTO v_rem_count, v_rem_order_id
      FROM public.order_ship_holds
      WHERE group_id = v_gid AND released_at IS NULL;

      IF v_rem_count = 1 AND v_rem_order_id = p_target_order_id THEN
        UPDATE public.order_ship_holds
        SET released_at = now(),
            released_by_name = v_actor,
            release_reason = 'merged',
            updated_by_name = v_actor,
            updated_at = now()
        WHERE group_id = v_gid AND order_id = p_target_order_id AND released_at IS NULL;

        UPDATE public.orders
        SET not_for_shipping_reason = NULL
        WHERE id = p_target_order_id;
      ELSIF v_rem_count >= 1 THEN
        FOR v_sib IN
          SELECT h.id, h.order_id, h.ship_via, h.note
          FROM public.order_ship_holds h
          WHERE h.group_id = v_gid AND h.released_at IS NULL
        LOOP
          SELECT string_agg('#' || upper(left(h2.order_id::text, 7)), ', ' ORDER BY h2.created_at)
          INTO v_other_shorts
          FROM public.order_ship_holds h2
          WHERE h2.group_id = v_gid AND h2.released_at IS NULL AND h2.order_id <> v_sib.order_id;

          IF COALESCE(v_other_shorts, '') <> '' THEN
            v_new_reason := 'Ships with ' || v_other_shorts
              || CASE WHEN v_sib.ship_via = 'bus' THEN ' (bus)' ELSE '' END
              || CASE WHEN COALESCE(v_sib.note, '') <> '' THEN ': ' || v_sib.note ELSE '' END;

            UPDATE public.orders
            SET not_for_shipping_reason = v_new_reason
            WHERE id = v_sib.order_id;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END IF;

  -- 7) Compute resulting status & combined financials.
  SELECT COUNT(*) INTO v_open_issues_count
  FROM public.order_issues
  WHERE order_id = p_target_order_id AND status = 'open';

  IF v_stage_group = 'unpicked' THEN
    v_new_status := CASE WHEN v_all_pending_payment THEN 'Pending Payment' ELSE 'Processing' END;
  ELSE
    IF v_open_issues_count > 0 THEN
      v_new_status := 'Picked (with issue)';
    ELSIF v_has_only_picked THEN
      v_new_status := 'Picked';
    ELSE
      v_new_status := 'Photo';
    END IF;
  END IF;

  SELECT
    ROUND(COALESCE(SUM(COALESCE(subtotal, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(total_discount, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(insurance_fee, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(shipping_fee, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(platform_fees, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(total_amount, 0)), 0), 2),
    ROUND(COALESCE(SUM(LEAST(GREATEST(0, COALESCE(amount_paid, 0)), GREATEST(0, COALESCE(total_amount, 0)))), 0), 2)
  INTO
    v_new_subtotal,
    v_new_discount,
    v_new_insurance,
    v_new_shipping_fee,
    v_new_platform_fees,
    v_new_total,
    v_combined_paid
  FROM public.orders
  WHERE id = ANY(v_all_ids);

  v_new_amount_paid := ROUND(LEAST(v_combined_paid, v_new_total), 2);
  v_new_balance_due := ROUND(GREATEST(0, v_new_total - v_new_amount_paid), 2);

  IF p_payment_method = 'Installment' THEN
    v_new_inst_months := COALESCE(NULLIF(p_installment_months, 0), v_target_rec.installment_months, 3);
    v_new_monthly := CASE
      WHEN COALESCE(v_new_inst_months, 0) > 0 THEN ROUND(v_new_balance_due / v_new_inst_months, 2)
      ELSE v_target_rec.monthly_payment
    END;
  END IF;

  SELECT string_agg(distinct_note, E'\n')
  INTO v_merged_notes
  FROM (
    SELECT DISTINCT NULLIF(TRIM(notes), '') AS distinct_note
    FROM public.orders
    WHERE id = ANY(v_all_ids)
      AND NULLIF(TRIM(notes), '') IS NOT NULL
  ) s;

  v_merged_notes := trim(both E'\n' from coalesce(v_merged_notes, '') || E'\n[Merged orders: ' || v_source_shorts_csv || ' by ' || v_actor || ']');

  -- 8) Update target order row.
  UPDATE public.orders
  SET status = v_new_status,
      payment_method = p_payment_method,
      installment_months = v_new_inst_months,
      monthly_payment = v_new_monthly,
      subtotal = v_new_subtotal,
      total_discount = v_new_discount,
      insurance_fee = v_new_insurance,
      shipping_fee = v_new_shipping_fee,
      platform_fees = v_new_platform_fees,
      total_amount = v_new_total,
      amount_paid = v_new_amount_paid,
      balance_due = v_new_balance_due,
      notes = v_merged_notes,
      boxes_config = CASE WHEN v_reverted_from_packed THEN NULL ELSE boxes_config END,
      package_length = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_length END,
      package_width = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_width END,
      package_height = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_height END,
      package_weight = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_weight END,
      packed_at = CASE WHEN v_reverted_from_packed THEN NULL ELSE packed_at END,
      shipping_verified = CASE WHEN v_reverted_from_packed THEN false ELSE shipping_verified END
  WHERE id = p_target_order_id;

  -- 9) Log and cancel absorbed source orders (zeroing financials after snapshotting).
  FOR v_rec IN
    SELECT * FROM public.orders WHERE id = ANY(v_source_ids) ORDER BY id
  LOOP
    INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data)
    VALUES (
      v_rec.id,
      'Cancelled',
      v_actor,
      jsonb_build_object(
        'from_status', v_rec.status,
        'reason', 'Merged into #' || v_target_short,
        'merged_into', p_target_order_id,
        'original_total', v_rec.total_amount,
        'original_amount_paid', v_rec.amount_paid,
        'via', 'merge_orders'
      )
    );

    UPDATE public.orders
    SET status = 'Cancelled',
        total_amount = 0,
        subtotal = 0,
        total_discount = 0,
        insurance_fee = 0,
        shipping_fee = 0,
        platform_fees = 0,
        amount_paid = 0,
        balance_due = 0,
        completed_at = NULL,
        not_for_shipping_reason = NULL,
        boxes_config = NULL,
        shipping_verified = false,
        notes = trim(both E'\n' from coalesce(notes, '') || E'\n[Merged into #' || v_target_short || ']')
    WHERE id = v_rec.id;
  END LOOP;

  -- 10) Log merge event on target order.
  INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data)
  VALUES (
    p_target_order_id,
    'Orders Merged',
    v_actor,
    jsonb_build_object(
      'target_order_id', p_target_order_id,
      'source_order_ids', v_source_ids,
      'previous_status', v_target_rec.status,
      'new_status', v_new_status,
      'payment_method', p_payment_method,
      'total_amount', v_new_total,
      'amount_paid', v_new_amount_paid,
      'balance_due', v_new_balance_due,
      'moved_items', v_moved_items,
      'moved_payments', v_moved_payments,
      'reverted_from_packed', v_reverted_from_packed
    )
  );

  -- Re-enable shelf sync and run exact reconciliation on target.
  PERFORM set_config('app.merging_orders', 'false', true);
  PERFORM public.sync_order_shelf_picks(p_target_order_id, 'merge');

  RETURN jsonb_build_object(
    'targetOrderId', p_target_order_id,
    'targetShortId', v_target_short,
    'sourceOrderIds', v_source_ids,
    'newStatus', v_new_status,
    'paymentMethod', p_payment_method,
    'totalAmount', v_new_total,
    'amountPaid', v_new_amount_paid,
    'balanceDue', v_new_balance_due,
    'movedItems', v_moved_items,
    'movedPayments', v_moved_payments,
    'revertedFromPacked', v_reverted_from_packed,
    'needsReprintAlert', v_needs_reprint_alert
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_orders(uuid, uuid[], text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_orders(uuid, uuid[], text, text, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
