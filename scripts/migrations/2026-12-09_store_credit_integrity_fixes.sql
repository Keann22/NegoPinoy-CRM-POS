-- Store Credit Integrity Fixes (2026-12-09)
-- 1. Atomic, 2-decimal-rounded store credit adjustment + ledger RPC (bypasses insert RLS safely for staff)
-- 2. Fix process_order_transaction edit path: cap effectivePaid at LEAST(old_paid, old_total) so prior
--    overpayments are never re-credited, cap orders.amount_paid at total_amount, serialize via FOR UPDATE,
--    log to store_credit_entries, and stop inserting duplicate Customer Store Credit Liability expenses.
-- 3. Fix settle_installment_order similarly.

CREATE OR REPLACE FUNCTION public.adjust_customer_store_credit(
  p_customer_id uuid,
  p_delta numeric,
  p_reason text,
  p_order_id uuid DEFAULT NULL,
  p_payment_id uuid DEFAULT NULL,
  p_created_by_name text DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_delta numeric := ROUND(COALESCE(p_delta, 0), 2);
  v_before numeric := 0;
  v_after numeric := 0;
  v_applied numeric := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND jsonb_array_length(COALESCE(auth.jwt()->'app_metadata'->'roles', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF p_customer_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT ROUND(COALESCE(store_credit, 0), 2)
  INTO v_before
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer % not found', p_customer_id;
  END IF;

  IF ABS(v_delta) < 0.005 THEN
    RETURN v_before;
  END IF;

  v_after := ROUND(GREATEST(0, v_before + v_delta), 2);
  v_applied := ROUND(v_after - v_before, 2);

  UPDATE public.customers
  SET store_credit = v_after
  WHERE id = p_customer_id;

  IF ABS(v_applied) >= 0.005 THEN
    INSERT INTO public.store_credit_entries (
      customer_id,
      amount,
      balance_after,
      reason,
      order_id,
      payment_id,
      created_by_name
    ) VALUES (
      p_customer_id,
      v_applied,
      v_after,
      COALESCE(NULLIF(TRIM(p_reason), ''), 'manual'),
      p_order_id,
      p_payment_id,
      NULLIF(TRIM(p_created_by_name), '')
    );
  END IF;

  RETURN v_after;
END;
$function$;

REVOKE ALL ON FUNCTION public.adjust_customer_store_credit(uuid, numeric, text, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_customer_store_credit(uuid, numeric, text, uuid, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.process_order_transaction(payload jsonb)
RETURNS uuid
LANGUAGE plpgsql
AS $function$
DECLARE
  v_order_id uuid;
  v_customer_id uuid;
  v_status text;
  v_total_amount numeric;
  v_payment_method text;
  v_notes text;
  v_installment_months integer;
  v_monthly_payment numeric;
  v_order_date timestamptz;
  v_subtotal numeric;
  v_total_discount numeric;
  v_insurance_fee numeric;
  v_balance_due numeric;
  v_sales_person_id uuid;
  v_sales_person_name text;
  v_platform_fees numeric;
  v_tracking_number text;
  v_amount_paid numeric;
  v_proof_url text;
  v_actor_name text;

  v_item jsonb;
  v_item_product_id uuid;
  v_item_qty integer;
  v_item_price numeric;
  v_item_discount numeric;

  v_is_edit boolean;
  v_was_old_order boolean;
  v_is_old_order boolean;
  v_old_status text;
  v_old_total numeric := 0;
  v_old_paid numeric := 0;
  v_effective_paid numeric := 0;

  v_product RECORD;
  v_comp jsonb;
  v_movement_qty integer;
  v_actual_cost numeric;

  v_overpayment numeric := 0;
BEGIN
  v_order_id := (payload->>'orderId')::uuid;
  v_customer_id := (payload->>'customerId')::uuid;
  v_status := payload->>'orderStatus';
  v_total_amount := (payload->>'totalAmount')::numeric;
  v_payment_method := payload->>'paymentType';
  v_notes := payload->>'shippingDetails';
  v_installment_months := (payload->>'installmentMonths')::integer;
  v_monthly_payment := (payload->>'monthlyPayment')::numeric;
  v_order_date := (payload->>'orderDate')::timestamptz;
  v_subtotal := (payload->>'subtotal')::numeric;
  v_total_discount := (payload->>'totalDiscount')::numeric;
  v_insurance_fee := (payload->>'insuranceFee')::numeric;
  v_balance_due := (payload->>'balanceDue')::numeric;
  v_sales_person_id := (payload->>'salesPersonId')::uuid;
  v_sales_person_name := payload->>'salesPersonName';
  v_platform_fees := (payload->>'platformFees')::numeric;
  v_tracking_number := payload->>'trackingNumber';
  v_amount_paid := (payload->>'amountPaid')::numeric;
  v_proof_url := payload->>'proofUrl';
  v_actor_name := NULLIF(TRIM(payload->>'actorName'), '');

  v_is_edit := COALESCE((payload->>'isEdit')::boolean, false);
  v_was_old_order := COALESCE((payload->>'wasOldOrder')::boolean, false);
  v_is_old_order := COALESCE(v_order_date < '2026-06-01T00:00:00+08:00'::timestamptz, false);

  IF v_is_edit THEN
    SELECT status, COALESCE(total_amount, 0), COALESCE(amount_paid, 0)
    INTO v_old_status, v_old_total, v_old_paid
    FROM orders
    WHERE id = v_order_id
    FOR UPDATE;

    -- Recompute/cap payment & overpayment atomically so prior overpayments are never re-credited
    -- and repeat edits or double-clicks cannot stack phantom store credit.
    v_total_amount := ROUND(COALESCE(v_total_amount, 0), 2);
    v_effective_paid := ROUND(LEAST(GREATEST(0, v_old_paid), GREATEST(0, v_old_total)), 2);
    v_overpayment := ROUND(GREATEST(0, v_effective_paid - v_total_amount), 2);
    v_amount_paid := ROUND(LEAST(v_effective_paid, v_total_amount), 2);
    v_balance_due := ROUND(GREATEST(0, v_total_amount - v_amount_paid), 2);

    -- A cancelled order's stock was already restored when it was cancelled.
    IF NOT v_was_old_order AND v_old_status IS DISTINCT FROM 'Cancelled' THEN
      FOR v_item IN SELECT * FROM jsonb_array_elements(payload->'originalOrderItems')
      LOOP
        v_item_product_id := NULLIF(v_item->>'productId', '')::uuid;
        v_item_qty := (v_item->>'quantity')::integer;

        -- Part-only lines (no product) never took stock, so there is nothing to reverse.
        IF v_item_product_id IS NOT NULL THEN
          SELECT * INTO v_product FROM products WHERE id = v_item_product_id;

          IF jsonb_array_length(to_jsonb(v_product.assembly_recipe)) > 0 THEN
            FOR v_comp IN SELECT * FROM jsonb_array_elements(to_jsonb(v_product.assembly_recipe))
            LOOP
              v_movement_qty := v_item_qty * (v_comp->>'quantity')::integer;
              PERFORM increment_stock((v_comp->>'productId')::uuid, v_movement_qty);
              INSERT INTO inventory_movements (product_id, quantity_change, movement_type, timestamp, reason, unit_cost)
              VALUES ((v_comp->>'productId')::uuid, v_movement_qty, 'adjustment', now(), 'Order Edit Reversal for ' || v_order_id, 0);
            END LOOP;
          ELSE
            PERFORM increment_stock(v_item_product_id, v_item_qty);
            INSERT INTO inventory_movements (product_id, quantity_change, movement_type, timestamp, reason, unit_cost)
            VALUES (v_item_product_id, v_item_qty, 'adjustment', now(), 'Order Edit Reversal for ' || v_order_id, 0);
          END IF;
        END IF;
      END LOOP;
    END IF;

    DELETE FROM order_items WHERE order_id = v_order_id;

    UPDATE orders SET
      customer_id = v_customer_id,
      status = v_status,
      total_amount = v_total_amount,
      payment_method = v_payment_method,
      notes = v_notes,
      installment_months = v_installment_months,
      monthly_payment = v_monthly_payment,
      subtotal = v_subtotal,
      total_discount = v_total_discount,
      insurance_fee = v_insurance_fee,
      balance_due = v_balance_due,
      tracking_number = v_tracking_number,
      amount_paid = v_amount_paid
    WHERE id = v_order_id;

  ELSE
    INSERT INTO orders (
      customer_id, status, total_amount, payment_method, notes,
      installment_months, monthly_payment, order_date, subtotal,
      total_discount, insurance_fee, balance_due, sales_person_id,
      sales_person_name, platform_fees, tracking_number, amount_paid
    ) VALUES (
      v_customer_id, v_status, v_total_amount, v_payment_method, v_notes,
      v_installment_months, v_monthly_payment, v_order_date, v_subtotal,
      v_total_discount, v_insurance_fee, v_balance_due, v_sales_person_id,
      v_sales_person_name, v_platform_fees, v_tracking_number, v_amount_paid
    ) RETURNING id INTO v_order_id;

    IF COALESCE(v_amount_paid, 0) > 0 THEN
      INSERT INTO payments (
        order_id, payment_date, amount, payment_method, proof_url, notes
      ) VALUES (
        v_order_id, v_order_date, v_amount_paid,
        CASE WHEN v_payment_method = 'Full Payment' THEN 'Full Payment' ELSE 'Downpayment' END,
        v_proof_url, 'Initial Order Payment'
      );
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(payload->'orderItems')
  LOOP
    v_item_product_id := NULLIF(v_item->>'productId', '')::uuid;
    v_item_qty := (v_item->>'quantity')::integer;
    v_item_price := COALESCE((v_item->>'sellingPriceAtSale')::numeric, 0);
    v_item_discount := COALESCE((v_item->>'discount')::numeric, 0);
    v_actual_cost := 0;

    -- Part-only replacement lines (no product): saved on the order, no stock taken.
    IF v_item_product_id IS NOT NULL THEN
      SELECT * INTO v_product FROM products WHERE id = v_item_product_id;

      IF jsonb_array_length(to_jsonb(v_product.assembly_recipe)) > 0 THEN
        FOR v_comp IN SELECT * FROM jsonb_array_elements(to_jsonb(v_product.assembly_recipe))
        LOOP
          v_movement_qty := v_item_qty * (v_comp->>'quantity')::integer;
          v_actual_cost := v_actual_cost + (COALESCE((SELECT initial_unit_cost FROM products WHERE id = (v_comp->>'productId')::uuid), 0) * (v_comp->>'quantity')::integer);
          IF NOT v_is_old_order AND v_status IS DISTINCT FROM 'Cancelled' THEN
            PERFORM increment_stock((v_comp->>'productId')::uuid, -v_movement_qty);
            INSERT INTO inventory_movements (product_id, quantity_change, movement_type, timestamp, reason, unit_cost)
            VALUES ((v_comp->>'productId')::uuid, -v_movement_qty, 'sale', now(),
              CASE WHEN v_is_edit THEN 'Order Edited ' ELSE 'Order ' END || v_order_id || ' (Bundle: ' || v_product.name || ')',
              COALESCE((SELECT initial_unit_cost FROM products WHERE id = (v_comp->>'productId')::uuid), 0));
          END IF;
        END LOOP;
      ELSE
        v_actual_cost := COALESCE(v_product.initial_unit_cost, 0);
        IF NOT v_is_old_order AND v_status IS DISTINCT FROM 'Cancelled' THEN
          PERFORM increment_stock(v_item_product_id, -v_item_qty);
          INSERT INTO inventory_movements (product_id, quantity_change, movement_type, timestamp, reason, unit_cost)
          VALUES (v_item_product_id, -v_item_qty, 'sale', now(),
            CASE WHEN v_is_edit THEN 'Order Edited ' ELSE 'Order ' END || v_order_id,
            v_actual_cost);
        END IF;
      END IF;
    END IF;

    INSERT INTO order_items (
      order_id, product_id, product_name, quantity, unit_price,
      cost_price_at_sale, selling_price_at_sale, discount
    ) VALUES (
      v_order_id, v_item_product_id, v_item->>'productName', COALESCE(v_item_qty, 0),
      v_item_price, v_actual_cost, v_item_price, v_item_discount
    );
  END LOOP;

  IF v_is_edit THEN
    IF v_overpayment > 0.004 AND v_customer_id IS NOT NULL THEN
      PERFORM public.adjust_customer_store_credit(
        v_customer_id,
        v_overpayment,
        'edit_refund',
        v_order_id,
        NULL,
        v_actor_name
      );
    END IF;
  ELSE
    v_overpayment := ROUND(COALESCE((payload->>'overpayment')::numeric, 0), 2);
    IF v_overpayment > 0.004 AND v_customer_id IS NOT NULL THEN
      PERFORM public.adjust_customer_store_credit(
        v_customer_id,
        -v_overpayment,
        'used_on_order',
        v_order_id,
        NULL,
        v_actor_name
      );
    END IF;
  END IF;

  RETURN v_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_installment_order(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $function$
DECLARE
  v_order_id uuid := (payload->>'orderId')::uuid;
  v_settlement_total numeric := ROUND((payload->>'settlementTotal')::numeric, 2);
  v_payment_date timestamptz := COALESCE((payload->>'paymentDate')::timestamptz, now());
  v_payment_method text := COALESCE(payload->>'paymentMethod', 'Cash');
  v_proof_url text := payload->>'proofUrl';
  v_staff_notes text := NULLIF(trim(payload->>'notes'), '');
  v_actor_name text := COALESCE(NULLIF(trim(payload->>'actorName'), ''), 'Early Settlement');

  v_order RECORD;
  v_paid_before numeric;
  v_effective_paid numeric;
  v_payment_now numeric;
  v_excess numeric;
  v_waived numeric;
  v_plan_desc text;
  v_note text;
  v_payment_id uuid;
BEGIN
  IF v_order_id IS NULL OR v_settlement_total IS NULL OR v_settlement_total < 0 THEN
    RAISE EXCEPTION 'Invalid settlement payload';
  END IF;

  SELECT * INTO v_order FROM orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', v_order_id;
  END IF;
  IF v_order.payment_method IS DISTINCT FROM 'Installment' THEN
    RAISE EXCEPTION 'Order % is not an installment order', v_order_id;
  END IF;

  v_paid_before := COALESCE(v_order.amount_paid, 0);
  v_effective_paid := ROUND(LEAST(GREATEST(0, v_paid_before), GREATEST(0, COALESCE(v_order.total_amount, v_paid_before))), 2);
  v_payment_now := ROUND(GREATEST(0, v_settlement_total - v_effective_paid), 2);
  v_excess := ROUND(GREATEST(0, v_effective_paid - v_settlement_total), 2);
  v_waived := ROUND(GREATEST(0, COALESCE(v_order.total_amount, 0) - v_settlement_total), 2);

  IF v_payment_now > 0 THEN
    v_plan_desc := CASE
      WHEN v_order.installment_months IS NOT NULL AND v_order.monthly_payment IS NOT NULL
        THEN v_order.installment_months || ' mo x ' || round(v_order.monthly_payment, 2)
      ELSE 'installment plan'
    END;
    v_note := 'Early settlement of ' || v_plan_desc || '. Interest waived: ' || round(v_waived, 2) || '.';
    IF v_staff_notes IS NOT NULL THEN
      v_note := v_note || ' ' || v_staff_notes;
    END IF;

    INSERT INTO payments (order_id, payment_date, amount, payment_method, proof_url, notes)
    VALUES (v_order_id, v_payment_date, v_payment_now, v_payment_method, v_proof_url, v_note)
    RETURNING id INTO v_payment_id;
  END IF;

  UPDATE orders SET
    payment_method = 'Full Payment',
    installment_months = NULL,
    monthly_payment = NULL,
    total_amount = v_settlement_total,
    amount_paid = v_settlement_total,
    balance_due = 0,
    status = 'Completed',
    completed_at = now()
  WHERE id = v_order_id;

  IF v_excess > 0.004 AND v_order.customer_id IS NOT NULL THEN
    PERFORM public.adjust_customer_store_credit(
      v_order.customer_id,
      v_excess,
      'early_settlement',
      v_order_id,
      v_payment_id,
      v_actor_name
    );
  END IF;

  RETURN jsonb_build_object(
    'paymentId', v_payment_id,
    'paymentAmount', v_payment_now,
    'interestWaived', v_waived,
    'excessToCredit', v_excess
  );
END;
$function$;
