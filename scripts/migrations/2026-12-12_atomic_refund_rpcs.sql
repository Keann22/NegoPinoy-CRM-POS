-- Atomic Refund RPCs (2026-12-12)
-- 1. public.refund_customer_store_credit: locks customer FOR UPDATE, enforces store_credit >= amount
--    (no zero-clamping), deducts balance, writes store_credit_entries, expenses, and audit_logs atomically.
-- 2. public.record_cancelled_order_refund: locks order FOR UPDATE, checks Cancelled status,
--    blocks already_handled and already-credited orders, prevents duplicate Ref: payouts,
--    and writes expenses, order_logs, and audit_logs atomically.

CREATE OR REPLACE FUNCTION public.refund_customer_store_credit(
  p_customer_id uuid,
  p_amount numeric,
  p_method text,
  p_reference_number text,
  p_note text DEFAULT NULL,
  p_actor_name text DEFAULT NULL,
  p_actor_id text DEFAULT NULL,
  p_actor_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_amount numeric := ROUND(COALESCE(p_amount, 0), 2);
  v_ref text := TRIM(COALESCE(p_reference_number, ''));
  v_note text := NULLIF(TRIM(COALESCE(p_note, '')), '');
  v_actor text := COALESCE(
    NULLIF(TRIM(COALESCE(p_actor_name, '')), ''),
    NULLIF(TRIM(COALESCE(p_actor_email, '')), ''),
    'Owner'
  );
  v_cust RECORD;
  v_applied numeric;
  v_after numeric;
  v_desc text;
  v_expense_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.jwt_staff_roles() && ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owners and Admins can refund store credit.';
  END IF;

  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT: Customer ID is required.';
  END IF;

  IF p_method IS NULL OR NOT (p_method = ANY(ARRAY['GCash', 'Maya', 'Bank Transfer', 'Cash', 'Other'])) THEN
    RAISE EXCEPTION 'INVALID_INPUT: Invalid refund method "%". Choose GCash, Maya, Bank Transfer, Cash, or Other.', COALESCE(p_method, '');
  END IF;

  IF v_ref = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: Reference number or payout receipt is required.';
  END IF;

  IF v_amount < 0.01 THEN
    RAISE EXCEPTION 'INVALID_INPUT: Refund amount must be at least ₱0.01.';
  END IF;

  SELECT id, full_name, ROUND(COALESCE(store_credit, 0), 2) AS store_credit
  INTO v_cust
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_NOT_FOUND: Customer not found.';
  END IF;

  IF v_cust.store_credit <= 0.009 THEN
    RAISE EXCEPTION 'CONFLICT_CREDIT: Customer has no store credit balance to refund.';
  END IF;

  IF v_amount > v_cust.store_credit + 0.009 THEN
    RAISE EXCEPTION 'CONFLICT_CREDIT: Refund amount (₱%) exceeds customer store credit balance (₱%).',
      TO_CHAR(v_amount, 'FM999999990.00'),
      TO_CHAR(v_cust.store_credit, 'FM999999990.00');
  END IF;

  v_applied := ROUND(LEAST(v_amount, v_cust.store_credit), 2);
  v_after := ROUND(GREATEST(0, v_cust.store_credit - v_applied), 2);

  UPDATE public.customers
  SET store_credit = v_after
  WHERE id = p_customer_id;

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
    -v_applied,
    v_after,
    'store_credit_refund',
    NULL,
    NULL,
    v_actor
  );

  v_desc := 'Store credit cash-out refund for '
    || COALESCE(NULLIF(TRIM(v_cust.full_name), ''), 'Customer')
    || ' via ' || p_method || ' Ref: ' || v_ref
    || CASE WHEN v_note IS NOT NULL THEN ' — ' || v_note ELSE '' END
    || ' (by ' || v_actor || ')';

  INSERT INTO public.expenses (expense_date, category, amount, description)
  VALUES (NOW(), 'Customer Refund (store credit cash-out)', v_applied, v_desc)
  RETURNING id INTO v_expense_id;

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    user_id,
    user_email,
    action,
    old_values,
    new_values
  ) VALUES (
    'customers',
    p_customer_id::text,
    NULLIF(TRIM(COALESCE(p_actor_id, '')), ''),
    COALESCE(NULLIF(TRIM(COALESCE(p_actor_email, '')), ''), v_actor),
    'store_credit_refund',
    jsonb_build_object('store_credit', v_cust.store_credit),
    jsonb_build_object(
      'amount', v_applied,
      'method', p_method,
      'reference_number', v_ref,
      'expense_id', v_expense_id,
      'store_credit', v_after,
      'note', v_note
    )
  );

  RETURN jsonb_build_object(
    'expenseId', v_expense_id,
    'customerId', p_customer_id,
    'amount', v_applied,
    'creditLeft', v_after
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.refund_customer_store_credit(uuid, numeric, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refund_customer_store_credit(uuid, numeric, text, text, text, text, text, text) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.record_cancelled_order_refund(
  p_order_id uuid,
  p_amount numeric,
  p_method text,
  p_reference_number text,
  p_note text DEFAULT NULL,
  p_actor_name text DEFAULT NULL,
  p_actor_id text DEFAULT NULL,
  p_actor_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_amount numeric := ROUND(COALESCE(p_amount, 0), 2);
  v_ref text := TRIM(COALESCE(p_reference_number, ''));
  v_note text := NULLIF(TRIM(COALESCE(p_note, '')), '');
  v_actor text := COALESCE(
    NULLIF(TRIM(COALESCE(p_actor_name, '')), ''),
    NULLIF(TRIM(COALESCE(p_actor_email, '')), ''),
    'Owner'
  );
  v_order RECORD;
  v_already_handled boolean := false;
  v_order_no text;
  v_already_refunded numeric := 0;
  v_already_credited numeric := 0;
  v_remaining_before numeric := 0;
  v_applied numeric;
  v_remaining_after numeric;
  v_total_refunded numeric;
  v_desc text;
  v_expense_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.jwt_staff_roles() && ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owners and Admins can record refunds.';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT: Order ID is required.';
  END IF;

  IF p_method IS NULL OR NOT (p_method = ANY(ARRAY['GCash', 'Maya', 'Bank Transfer', 'Cash', 'Other'])) THEN
    RAISE EXCEPTION 'INVALID_INPUT: Invalid refund method "%". Choose GCash, Maya, Bank Transfer, Cash, or Other.', COALESCE(p_method, '');
  END IF;

  IF v_ref = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: Reference number or payout receipt is required.';
  END IF;

  IF v_amount < 0.01 THEN
    RAISE EXCEPTION 'INVALID_INPUT: Refund amount must be at least ₱0.01.';
  END IF;

  SELECT
    o.id,
    o.status,
    ROUND(COALESCE(o.amount_paid, 0), 2) AS amount_paid,
    o.customer_id,
    COALESCE(NULLIF(TRIM(c.full_name), ''), 'Customer') AS customer_name
  INTO v_order
  FROM public.orders o
  LEFT JOIN public.customers c ON c.id = o.customer_id
  WHERE o.id = p_order_id
  FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order not found.';
  END IF;

  IF v_order.status IS DISTINCT FROM 'Cancelled' THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only Cancelled orders can record a cancelled-order refund (current status: %).', COALESCE(v_order.status, 'unknown');
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.order_logs
    WHERE order_id = p_order_id
      AND status = 'Cancelled'
      AND snapshot_data->>'paidDisposition' = 'already_handled'
  ) INTO v_already_handled;

  IF v_already_handled THEN
    RAISE EXCEPTION 'ALREADY_HANDLED: This cancelled order was already marked as handled/transferred when cancelled.';
  END IF;

  v_order_no := UPPER(LEFT(p_order_id::text, 7));

  SELECT ROUND(COALESCE(SUM(amount), 0), 2)
  INTO v_already_refunded
  FROM public.expenses
  WHERE description ILIKE '%#' || v_order_no || '%'
    AND category IN (
      'Customer Refund (cancelled order)',
      'Customer Refund',
      'Customer Refund (returned order)'
    );

  SELECT ROUND(COALESCE(SUM(amount), 0), 2)
  INTO v_already_credited
  FROM public.store_credit_entries
  WHERE order_id = p_order_id
    AND reason IN ('cancelled_order', 'returned_on_cancel')
    AND amount > 0;

  v_remaining_before := ROUND(GREATEST(0, v_order.amount_paid - v_already_refunded - v_already_credited), 2);

  IF v_remaining_before <= 0.009 THEN
    IF v_already_credited > 0.009 THEN
      RAISE EXCEPTION 'ALREADY_CREDITED: This cancelled order''s paid amount was already issued as store credit (₱%). Refund from the customer''s Store Credit instead.',
        TO_CHAR(v_already_credited, 'FM999999990.00');
    END IF;
    RAISE EXCEPTION 'NO_REFUNDABLE_BALANCE: This order has no remaining paid balance left to refund.';
  END IF;

  IF v_amount > v_remaining_before + 0.009 THEN
    RAISE EXCEPTION 'EXCEEDS_REFUNDABLE: Refund amount (₱%) exceeds remaining refundable paid amount (₱%).',
      TO_CHAR(v_amount, 'FM999999990.00'),
      TO_CHAR(v_remaining_before, 'FM999999990.00');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.expenses
    WHERE category = 'Customer Refund (cancelled order)'
      AND description ILIKE '%#' || v_order_no || '%'
      AND description ILIKE '%Ref: ' || v_ref || '%'
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_REFUND_REF: A refund with reference "%" is already recorded for order #%.', v_ref, v_order_no;
  END IF;

  v_applied := ROUND(LEAST(v_amount, v_remaining_before), 2);
  v_remaining_after := ROUND(GREATEST(0, v_remaining_before - v_applied), 2);
  v_total_refunded := ROUND(v_already_refunded + v_applied, 2);

  v_desc := 'Refund for cancelled order #' || v_order_no
    || ' (' || v_order.customer_name || ') via ' || p_method || ' Ref: ' || v_ref
    || CASE WHEN v_note IS NOT NULL THEN ' — ' || v_note ELSE '' END
    || ' (by ' || v_actor || ')';

  INSERT INTO public.expenses (expense_date, category, amount, description)
  VALUES (NOW(), 'Customer Refund (cancelled order)', v_applied, v_desc)
  RETURNING id INTO v_expense_id;

  INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data)
  VALUES (
    p_order_id,
    'Refund Recorded',
    v_actor,
    jsonb_build_object(
      'amount', v_applied,
      'method', p_method,
      'reference_number', v_ref,
      'note', v_note,
      'expense_id', v_expense_id
    )
  );

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    user_id,
    user_email,
    action,
    old_values,
    new_values
  ) VALUES (
    'orders',
    p_order_id::text,
    NULLIF(TRIM(COALESCE(p_actor_id, '')), ''),
    COALESCE(NULLIF(TRIM(COALESCE(p_actor_email, '')), ''), v_actor),
    'cancelled_order_refund',
    jsonb_build_object('already_refunded', v_already_refunded, 'already_credited', v_already_credited),
    jsonb_build_object(
      'amount', v_applied,
      'method', p_method,
      'reference_number', v_ref,
      'expense_id', v_expense_id,
      'total_refunded', v_total_refunded,
      'remaining_refundable', v_remaining_after,
      'note', v_note
    )
  );

  RETURN jsonb_build_object(
    'expenseId', v_expense_id,
    'orderId', p_order_id,
    'amount', v_applied,
    'totalRefunded', v_total_refunded,
    'remainingRefundable', v_remaining_after
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_cancelled_order_refund(uuid, numeric, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_cancelled_order_refund(uuid, numeric, text, text, text, text, text, text) TO authenticated, service_role;
