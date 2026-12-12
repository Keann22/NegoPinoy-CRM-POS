-- Move Payment between orders — Build-audit fixes (2026-12-13):
-- 1. Cap overpaid source amount_paid at total_amount (LEAST(amount_paid, total_amount)) so
--    excess already credited to customers.store_credit cannot be double-spent.
-- 2. Gate COD -> Full Payment switch strictly on v_tgt.payment_method = 'COD' AND v_new_tgt_balance <= 0.009.
-- 3. Exclude SPX Shipping Fee Store Credit rows and legacy "[Tip / Keep the change" rows from movable payments.
-- 4. Block source orders already assigned to a bus shipment (bus_shipment_orders).
-- 5. Align customer_returns check with isBlockingOpenReturn and check target order open returns too.
-- 6. Lock source payments rows FOR UPDATE to prevent concurrent edit/reject races.

CREATE OR REPLACE FUNCTION public.move_order_payment(
  p_source_order_id uuid,
  p_target_order_id uuid,
  p_amount numeric,
  p_actor_name text,
  p_target_payment_method text DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor text := COALESCE(NULLIF(TRIM(p_actor_name), ''), 'Staff');
  v_note text := NULLIF(TRIM(COALESCE(p_note, '')), '');
  v_tgt_method_param text := NULLIF(TRIM(COALESCE(p_target_payment_method, '')), '');
  v_src RECORD;
  v_tgt RECORD;
  v_src_short text;
  v_tgt_short text;
  v_allowed_src text[] := ARRAY[
    'Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold',
    'Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping'
  ];
  v_blocked_tgt text[] := ARRAY['Cancelled', 'Returned', 'Completed', 'Payment Received (COD)'];
  v_has_box_tracking boolean := false;

  v_src_total numeric := 0;
  v_src_paid numeric := 0;
  v_effective_src_paid numeric := 0;
  v_backed numeric := 0;
  v_movable numeric := 0;
  v_tgt_paid numeric := 0;
  v_tgt_balance numeric := 0;
  v_move numeric := 0;
  v_max_move numeric := 0;

  v_left numeric := 0;
  v_pay RECORD;
  v_take numeric := 0;
  v_transfer uuid;
  v_transfer_amt numeric := 0;
  v_moved_rows integer := 0;
  v_split_rows integer := 0;

  v_new_src_paid numeric := 0;
  v_new_src_balance numeric := 0;
  v_src_paid_ship_type boolean := false;
  v_reset_src_ship boolean := false;

  v_new_tgt_paid numeric := 0;
  v_new_tgt_balance numeric := 0;
  v_eff_tgt_method text;
  v_new_tgt_status text;
BEGIN
  IF p_source_order_id IS NULL OR p_target_order_id IS NULL THEN
    RAISE EXCEPTION 'Source and target orders are required.';
  END IF;
  IF p_source_order_id = p_target_order_id THEN
    RAISE EXCEPTION 'Pick a different target order.';
  END IF;
  IF v_tgt_method_param IS NOT NULL AND v_tgt_method_param NOT IN ('COD', 'Lay-away', 'Full Payment', 'Installment') THEN
    RAISE EXCEPTION 'Invalid target payment method: %', v_tgt_method_param;
  END IF;

  -- Lock both orders in deterministic UUID order to prevent deadlocks.
  PERFORM 1
    FROM public.orders
   WHERE id IN (p_source_order_id, p_target_order_id)
   ORDER BY id ASC
   FOR UPDATE;

  SELECT * INTO v_src FROM public.orders WHERE id = p_source_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source order not found.';
  END IF;

  SELECT * INTO v_tgt FROM public.orders WHERE id = p_target_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target order not found.';
  END IF;

  v_src_short := upper(left(v_src.id::text, 7));
  v_tgt_short := upper(left(v_tgt.id::text, 7));

  IF v_src.customer_id IS NULL OR v_src.customer_id <> v_tgt.customer_id THEN
    RAISE EXCEPTION 'Payments can only be moved between orders of the same customer.';
  END IF;

  -- Lock active source payment rows in deterministic order before reading/splitting.
  PERFORM 1
    FROM public.payments
   WHERE order_id = v_src.id
     AND COALESCE(status, '') <> 'Rejected'
     AND COALESCE(amount, 0) > 0
   ORDER BY id ASC
   FOR UPDATE;

  -- ---------- Source order guards ----------
  IF NOT (v_src.status = ANY(v_allowed_src)) THEN
    RAISE EXCEPTION 'Order #% is "%" and cannot move payments out.', v_src_short, v_src.status;
  END IF;

  IF NULLIF(TRIM(COALESCE(v_src.tracking_number, '')), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Order #% already has a tracking number (%).', v_src_short, v_src.tracking_number;
  END IF;

  IF jsonb_typeof(v_src.boxes_config) = 'array' THEN
    SELECT EXISTS (
      SELECT 1
        FROM jsonb_array_elements(v_src.boxes_config) b
       WHERE NULLIF(TRIM(COALESCE(b->>'tracking_number', '')), '') IS NOT NULL
    ) INTO v_has_box_tracking;
    IF v_has_box_tracking THEN
      RAISE EXCEPTION 'Order #% already has box tracking numbers.', v_src_short;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.bus_shipment_orders WHERE order_id = v_src.id) THEN
    RAISE EXCEPTION 'Order #% is already on a bus shipment.', v_src_short;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.customer_returns cr
     WHERE cr.order_id = v_src.id
       AND lower(COALESCE(cr.status, 'open')) NOT IN ('closed', 'cancelled')
       AND NOT (
         COALESCE(cr.source, '') = 'rts'
         AND NOT COALESCE(cr.partial, false)
         AND COALESCE(cr.outcome, '') = 'reship'
         AND cr.outcome_done_at IS NOT NULL
         AND cr.replacement_order_id IS NULL
       )
  ) THEN
    RAISE EXCEPTION 'Order #% has an open return case.', v_src_short;
  END IF;

  v_src_total := ROUND(GREATEST(0, COALESCE(v_src.total_amount, 0)), 2);
  v_src_paid := ROUND(GREATEST(0, COALESCE(v_src.amount_paid, 0)), 2);
  v_effective_src_paid := ROUND(LEAST(v_src_paid, v_src_total), 2);
  IF v_src_paid <= 0.009 THEN
    RAISE EXCEPTION 'Order #% has ₱0 paid to move.', v_src_short;
  END IF;

  SELECT ROUND(COALESCE(SUM(amount), 0), 2),
         ROUND(COALESCE(SUM(
           CASE
             WHEN COALESCE(payment_method, '') = 'SPX COD Remittance' THEN 0
             WHEN COALESCE(notes, '') ILIKE '%[SPX Shipping Fee covered by Store Credit:%' THEN 0
             WHEN COALESCE(notes, '') ILIKE '%[Tip / Keep the change%' THEN 0
             WHEN fee_type IS NOT NULL AND COALESCE(fee_amount, 0) <= 0 THEN 0
             ELSE GREATEST(0, amount - COALESCE(fee_amount, 0))
           END
         ), 0), 2)
    INTO v_backed, v_movable
    FROM public.payments
   WHERE order_id = v_src.id
     AND COALESCE(status, '') <> 'Rejected'
     AND COALESCE(amount, 0) > 0;

  IF v_src_paid > v_backed + 1.00 THEN
    RAISE EXCEPTION 'Order #% shows ₱% paid, but its payments add up to ₱%. Fix the payments first (Payment & Remittance Audit → Unlogged Paid).',
      v_src_short, v_src_paid, v_backed;
  END IF;

  IF v_effective_src_paid <= 0.009 THEN
    RAISE EXCEPTION 'Order #% has ₱0 movable paid balance (overpayment above total is already in store credit).', v_src_short;
  END IF;

  IF v_movable <= 0.009 THEN
    RAISE EXCEPTION 'No movable item payments on #% (fee-only or remittance payments cannot move).', v_src_short;
  END IF;

  -- ---------- Target order guards ----------
  IF v_tgt.status = ANY(v_blocked_tgt) THEN
    RAISE EXCEPTION 'Order #% is "%" and cannot receive payments.', v_tgt_short, v_tgt.status;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.customer_returns cr
     WHERE cr.order_id = v_tgt.id
       AND lower(COALESCE(cr.status, 'open')) NOT IN ('closed', 'cancelled')
       AND NOT (
         COALESCE(cr.source, '') = 'rts'
         AND NOT COALESCE(cr.partial, false)
         AND COALESCE(cr.outcome, '') = 'reship'
         AND cr.outcome_done_at IS NOT NULL
         AND cr.replacement_order_id IS NULL
       )
  ) THEN
    RAISE EXCEPTION 'Order #% has an open return case.', v_tgt_short;
  END IF;

  v_tgt_paid := ROUND(GREATEST(0, COALESCE(v_tgt.amount_paid, 0)), 2);
  v_tgt_balance := ROUND(GREATEST(0, COALESCE(v_tgt.total_amount, 0) - v_tgt_paid), 2);
  IF v_tgt_balance <= 0.009 THEN
    RAISE EXCEPTION 'Order #% already has ₱0 balance due.', v_tgt_short;
  END IF;

  -- ---------- Amount validation ----------
  v_move := ROUND(COALESCE(p_amount, 0), 2);
  IF v_move <= 0.009 THEN
    RAISE EXCEPTION 'Amount to move must be greater than ₱0.';
  END IF;

  v_max_move := ROUND(LEAST(v_effective_src_paid, v_movable, v_tgt_balance), 2);
  IF v_move > v_max_move + 0.009 THEN
    RAISE EXCEPTION 'You can move up to ₱% from #% to #%.', v_max_move, v_src_short, v_tgt_short;
  END IF;
  v_move := LEAST(v_move, v_max_move);

  -- ---------- Move / split payments, newest first ----------
  v_left := v_move;
  FOR v_pay IN
    SELECT p.*,
           CASE
             WHEN p.fee_type IS NOT NULL AND COALESCE(p.fee_amount, 0) <= 0 THEN 0
             ELSE ROUND(GREATEST(0, p.amount - COALESCE(p.fee_amount, 0)), 2)
           END AS movable,
           (p.fee_type IS NOT NULL OR COALESCE(p.fee_amount, 0) <> 0) AS has_fee
      FROM public.payments p
     WHERE p.order_id = v_src.id
       AND COALESCE(p.status, '') <> 'Rejected'
       AND COALESCE(p.amount, 0) > 0
       AND COALESCE(p.payment_method, '') <> 'SPX COD Remittance'
       AND COALESCE(p.notes, '') NOT ILIKE '%[SPX Shipping Fee covered by Store Credit:%'
       AND COALESCE(p.notes, '') NOT ILIKE '%[Tip / Keep the change%'
     ORDER BY p.payment_date DESC NULLS LAST, p.created_at DESC
  LOOP
    EXIT WHEN v_left <= 0.009;
    CONTINUE WHEN v_pay.movable <= 0.009;

    IF NOT v_pay.has_fee AND v_pay.amount <= v_left + 0.009 THEN
      UPDATE public.payments
         SET order_id = v_tgt.id,
             notes = trim(both E'\n' from COALESCE(notes, '') || E'\n[Moved from #' || v_src_short
               || CASE WHEN v_note IS NOT NULL THEN ': ' || v_note ELSE '' END || ']')
       WHERE id = v_pay.id;
      v_left := ROUND(v_left - v_pay.amount, 2);
      v_moved_rows := v_moved_rows + 1;
    ELSE
      v_take := ROUND(LEAST(v_left, v_pay.movable), 2);
      v_transfer := COALESCE(v_pay.transfer_id, gen_random_uuid());
      v_transfer_amt := COALESCE(v_pay.transfer_amount, v_pay.amount);

      UPDATE public.payments
         SET amount = ROUND(amount - v_take, 2),
             transfer_id = v_transfer,
             transfer_amount = v_transfer_amt,
             notes = trim(both E'\n' from COALESCE(notes, '') || E'\n[Moved ₱' || v_take || ' to #' || v_tgt_short
               || CASE WHEN v_note IS NOT NULL THEN ': ' || v_note ELSE '' END || ']')
       WHERE id = v_pay.id;

      INSERT INTO public.payments (
        order_id, amount, payment_date, payment_method, notes, proof_url, status, reference_number,
        ocr_amount, transfer_id, transfer_amount, ocr_payment_date, ocr_payment_time,
        receiver_check_status, receiver_matched_account, receiver_detected_value,
        cashier_status, cashier_confirmed_by, cashier_confirmed_by_name, cashier_confirmed_at, cash_turnover_id,
        fee_type, fee_amount
      ) VALUES (
        v_tgt.id, v_take, v_pay.payment_date, v_pay.payment_method,
        '[Moved from #' || v_src_short || CASE WHEN v_note IS NOT NULL THEN ': ' || v_note ELSE '' END || ']',
        v_pay.proof_url, v_pay.status, v_pay.reference_number,
        v_pay.ocr_amount, v_transfer, v_transfer_amt,
        v_pay.ocr_payment_date, v_pay.ocr_payment_time,
        v_pay.receiver_check_status, v_pay.receiver_matched_account, v_pay.receiver_detected_value,
        v_pay.cashier_status, v_pay.cashier_confirmed_by, v_pay.cashier_confirmed_by_name,
        v_pay.cashier_confirmed_at, v_pay.cash_turnover_id, NULL, 0
      );
      v_left := ROUND(v_left - v_take, 2);
      v_split_rows := v_split_rows + 1;
    END IF;
  END LOOP;

  IF v_left > 0.01 THEN
    RAISE EXCEPTION 'Only ₱% of payments on #% can be moved.', ROUND(v_move - v_left, 2), v_src_short;
  END IF;

  -- ---------- Update both orders (bypass redundant shelf sync trigger) ----------
  PERFORM set_config('app.merging_orders', 'true', true);

  v_new_src_paid := ROUND(GREATEST(0, v_effective_src_paid - v_move), 2);
  v_new_src_balance := ROUND(GREATEST(0, v_src_total - v_new_src_paid), 2);
  v_src_paid_ship_type := lower(trim(COALESCE(v_src.shipping_payment_type, ''))) IN ('free shipping', 'paid items, sf only');
  v_reset_src_ship := (v_new_src_balance > 0.009) AND (COALESCE(v_src.shipping_verified, false) OR v_src_paid_ship_type);

  UPDATE public.orders
     SET amount_paid = v_new_src_paid,
         balance_due = v_new_src_balance,
         shipping_verified = CASE WHEN v_reset_src_ship THEN false ELSE shipping_verified END,
         shipping_payment_type = CASE WHEN v_reset_src_ship AND v_src_paid_ship_type THEN NULL ELSE shipping_payment_type END
   WHERE id = v_src.id;

  v_new_tgt_paid := ROUND(v_tgt_paid + v_move, 2);
  v_new_tgt_balance := ROUND(GREATEST(0, COALESCE(v_tgt.total_amount, 0) - v_new_tgt_paid), 2);
  v_eff_tgt_method := CASE
    WHEN v_tgt_method_param = 'Full Payment'
     AND v_tgt.payment_method = 'COD'
     AND v_new_tgt_balance <= 0.009
    THEN 'Full Payment'
    ELSE v_tgt.payment_method
  END;
  v_new_tgt_status := CASE
    WHEN v_new_tgt_balance <= 0.009 AND v_tgt.status IN ('Shipped', 'For Pick-up') THEN
      CASE WHEN v_eff_tgt_method = 'COD' THEN 'Payment Received (COD)' ELSE 'Completed' END
    ELSE v_tgt.status
  END;

  UPDATE public.orders
     SET amount_paid = v_new_tgt_paid,
         balance_due = v_new_tgt_balance,
         payment_method = v_eff_tgt_method,
         status = v_new_tgt_status,
         completed_at = CASE
           WHEN v_new_tgt_status IN ('Completed', 'Payment Received (COD)')
            AND v_tgt.status NOT IN ('Completed', 'Payment Received (COD)')
           THEN COALESCE(completed_at, now())
           ELSE completed_at
         END
   WHERE id = v_tgt.id;

  PERFORM set_config('app.merging_orders', 'false', true);

  -- ---------- Order logs on both orders ----------
  INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data) VALUES
  (v_src.id, 'Payment Moved Out', v_actor, jsonb_build_object(
    'via', 'move_order_payment',
    'target_order_id', v_tgt.id,
    'target_short_code', v_tgt_short,
    'moved_amount', v_move,
    'previous_amount_paid', v_src_paid,
    'effective_previous_amount_paid', v_effective_src_paid,
    'amount_paid', v_new_src_paid,
    'previous_balance_due', ROUND(GREATEST(0, v_src_total - v_effective_src_paid), 2),
    'balance_due', v_new_src_balance,
    'reset_shipping_verified', v_reset_src_ship,
    'note', v_note,
    'summary', 'Moved ₱' || v_move || ' of payment to #' || v_tgt_short
      || CASE WHEN v_note IS NOT NULL THEN ' (' || v_note || ')' ELSE '' END
  )),
  (v_tgt.id, 'Payment Moved In', v_actor, jsonb_build_object(
    'via', 'move_order_payment',
    'source_order_id', v_src.id,
    'source_short_code', v_src_short,
    'moved_amount', v_move,
    'previous_amount_paid', v_tgt_paid,
    'amount_paid', v_new_tgt_paid,
    'previous_balance_due', v_tgt_balance,
    'balance_due', v_new_tgt_balance,
    'previous_payment_method', v_tgt.payment_method,
    'payment_method', v_eff_tgt_method,
    'previous_status', v_tgt.status,
    'status', v_new_tgt_status,
    'note', v_note,
    'summary', 'Received ₱' || v_move || ' payment moved from #' || v_src_short
      || CASE WHEN v_note IS NOT NULL THEN ' (' || v_note || ')' ELSE '' END
  ));

  RETURN jsonb_build_object(
    'sourceOrderId', v_src.id,
    'sourceShortCode', v_src_short,
    'sourceAmountPaid', v_new_src_paid,
    'sourceBalanceDue', v_new_src_balance,
    'resetSourceShippingVerified', v_reset_src_ship,
    'targetOrderId', v_tgt.id,
    'targetShortCode', v_tgt_short,
    'targetAmountPaid', v_new_tgt_paid,
    'targetBalanceDue', v_new_tgt_balance,
    'targetPaymentMethod', v_eff_tgt_method,
    'targetStatus', v_new_tgt_status,
    'movedAmount', v_move,
    'movedRowCount', v_moved_rows,
    'splitRowCount', v_split_rows
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.move_order_payment(uuid, uuid, numeric, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_order_payment(uuid, uuid, numeric, text, text, text) TO service_role;
