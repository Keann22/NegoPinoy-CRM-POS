-- Split Items audit, part 3 (2026-12-10), replacing 2026-12-10c_split_order_bus_hold.sql:
-- D. A "Picked" order stays Picked. Some Picked orders still carry packing data from an
--    earlier pack (boxes_config / packed_at / shipping_verified, e.g. #FA740D4); the split
--    clears that data but used to move the original to Photo, skipping the photo check.
-- E. Missing (OS) reports move with the pieces whatever the order's status (2 live orders had
--    open OS reports while On-Hold / Photo); before, only "Picked (with issue)" moved them, so
--    a report could stay on an order that no longer has the product.
-- (Same signature as part 2: CREATE OR REPLACE.)
--
-- Split Items audit, part 2 (2026-12-10), replacing 2026-12-10b_split_order_fixes.sql:
-- A. Bus marks and ship holds: p_copy_bus marks the new order for the same bus + station
--    (bus_ship_requests + "BUS SHIPPING: …"); p_copy_hold gives it the original's hold
--    (same group for "Ship with other orders", whose "Ships with …" texts are rebuilt).
--    Both default false so the previous 9-argument call keeps working during the deploy.
-- B. Installment monthly: the original's monthly is shared by each order's part of the total
--    (same number of months). Before, the balance was divided by the whole term, but the
--    balance can still include the unpaid half down payment.
-- C. An order with a discount on the whole order (not on any item, e.g. a return waiver
--    "Take it off what they owe") is refused: the split rebuilds totals from item discounts
--    and would drop it.
--
-- Earlier fixes (2026-12-10b), kept:
-- 1. The item part of a payment that also paid a fee can move. #467E0D8 was paid by one
--    ₱2,151 GCash tagged with ₱464.30 SF (fee_type/fee_amount); the split skipped any tagged
--    payment, so it couldn't move the items' share: it went to store credit and the new order
--    looked unpaid (rider would collect again). Now amount - fee_amount moves (the row is
--    split, the fee part stays on the original with the SF).
--    Also refused: amount_paid higher than all payments (store credit nobody paid for).
-- 2. "free shipping" / "paid items, sf only" are not copied to the new order: its shipping
--    fee is ₱0 (the SF stays on the original), so the SPX file would tell the rider not to
--    collect an SF nobody paid. The new order starts blank and is decided at Verify Shipping.
--
-- Split Items: move some pieces of an order (and optionally part of what was paid)
-- into a new order, in ONE transaction. Replaces the step-by-step client version
-- (review 2026-12-10): a failure half-way could leave items deleted from the original.
--
-- Rules (docs/BUSINESS_WORKFLOW.md, "Splitting an order"):
-- * Only pre-shipping orders: unpicked (Pending Payment, Processing, Waiting for Stock,
--   On-Hold) or picked (Picked, Picked (with issue), Photo, Packed, For Shipping, packed On-Hold).
--   No tracking # (order or box), no bus shipment, no open return case.
-- * order_items.discount is PER UNIT (total discount = discount x quantity).
-- * Store credit used when the order was made (total lower than its items) stays on the original.
-- * Picked (with issue): the missing (OS) pieces move first, with their order_issues row.
-- * Packed / For Shipping (or boxed) orders go back to Photo, boxes cleared, so they are re-boxed.
-- * Shelf: picks follow the pieces (no fake put-back / pick), then both orders are re-synced.
-- * Payments move newest first (a row is split when needed, linked by transfer_id).
--   The fee part of a payment (SF / penalty) stays. What stays paid can't exceed what stays owed:
--   the caller must move at least that much; any leftover goes to store credit.

DROP FUNCTION IF EXISTS public.split_order(uuid, jsonb, boolean, numeric, text, jsonb, text, text, text);

CREATE OR REPLACE FUNCTION public.split_order(
  p_source_order_id uuid,
  p_items jsonb,
  p_include_insurance boolean,
  p_move_amount numeric,
  p_payment_method text,
  p_shipping jsonb,
  p_sales_person_id text,
  p_sales_person_name text,
  p_actor_name text,
  p_copy_bus boolean DEFAULT false,
  p_copy_hold boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_src RECORD;
  v_actor text := COALESCE(NULLIF(TRIM(p_actor_name), ''), 'Staff');
  v_unpicked text[] := ARRAY['Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold'];
  v_picked text[] := ARRAY['Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping'];
  v_stage text;
  v_reverted_from_packed boolean := false;
  v_has_box_tracking boolean := false;
  v_items_cnt integer;
  v_packed_cnt integer;
  v_picks_cnt integer;

  v_sel jsonb;
  v_moved_by_product jsonb;
  v_line RECORD;
  v_bad_ids integer;
  v_moved_pieces integer := 0;
  v_remaining_pieces integer := 0;

  v_new_sub numeric := 0;
  v_new_disc numeric := 0;
  v_new_ins numeric := 0;
  v_new_total numeric := 0;
  v_rem_sub numeric := 0;
  v_rem_disc numeric := 0;
  v_rem_ins numeric := 0;
  v_rem_total numeric := 0;
  v_sf numeric := 0;
  v_credit_gap numeric := 0;

  v_src_paid numeric := 0;
  v_backed numeric := 0;
  v_pool numeric := 0;
  v_max_move numeric := 0;
  v_min_move numeric := 0;
  v_move numeric := 0;
  v_left numeric := 0;
  v_pay RECORD;
  v_take numeric;
  v_transfer uuid;
  v_rem_paid numeric := 0;
  v_excess numeric := 0;
  v_rem_balance numeric := 0;
  v_new_balance numeric := 0;

  v_sale_type text;
  v_months integer;
  v_new_monthly numeric;
  v_rem_monthly numeric;
  v_months_left integer;

  v_bus RECORD;
  v_hold RECORD;
  v_new_reason text;
  v_copied_bus boolean := false;
  v_copied_hold boolean := false;
  v_member RECORD;
  v_others text;

  v_new_id uuid;
  v_src_short text;
  v_new_short text;
  v_new_status text;
  v_rem_status text;

  v_os RECORD;
  v_moved_os integer;
  v_issue_cnt integer;
  v_tgt RECORD;
  v_src_pick integer;
  v_take_pick integer;
BEGIN
  IF p_source_order_id IS NULL THEN
    RAISE EXCEPTION 'Order is required.';
  END IF;

  SELECT * INTO v_src FROM public.orders WHERE id = p_source_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;
  v_src_short := upper(left(v_src.id::text, 7));

  -- ---------- 1. Can this order be split? ----------
  IF jsonb_typeof(v_src.boxes_config) = 'array' THEN
    SELECT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_src.boxes_config) b
      WHERE TRIM(COALESCE(b->>'tracking_number', '')) <> ''
    ) INTO v_has_box_tracking;
  END IF;
  IF TRIM(COALESCE(v_src.tracking_number, '')) <> '' OR v_has_box_tracking THEN
    RAISE EXCEPTION 'Order #% already has a tracking number and cannot be split.', v_src_short;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bus_shipment_orders WHERE order_id = v_src.id) THEN
    RAISE EXCEPTION 'Order #% is already on a bus shipment.', v_src_short;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.customer_returns
    WHERE order_id = v_src.id AND COALESCE(status, 'open') NOT IN ('closed', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'Order #% has an open return case.', v_src_short;
  END IF;

  IF v_src.status = ANY(v_unpicked) THEN
    SELECT COUNT(*)::integer, COUNT(*) FILTER (WHERE COALESCE(is_packed, false))::integer
      INTO v_items_cnt, v_packed_cnt
      FROM public.order_items WHERE order_id = v_src.id;
    SELECT COUNT(*)::integer INTO v_picks_cnt
      FROM public.shelf_stock_order_picks WHERE order_id = v_src.id AND COALESCE(picked_qty, 0) > 0;
    IF (v_packed_cnt > 0 OR v_picks_cnt > 0) AND (v_items_cnt = 0 OR v_packed_cnt < v_items_cnt) THEN
      RAISE EXCEPTION 'Order #% is % with only some items packed. Move it to Picked/Photo before splitting.',
        v_src_short, v_src.status;
    ELSIF v_packed_cnt > 0 OR v_picks_cnt > 0 THEN
      v_stage := 'picked';           -- packed On-Hold
      v_reverted_from_packed := true;
    ELSE
      v_stage := 'unpicked';
    END IF;
  ELSIF v_src.status = ANY(v_picked) THEN
    v_stage := 'picked';
  ELSE
    RAISE EXCEPTION 'Order #% is "%" and cannot be split.', v_src_short, v_src.status;
  END IF;

  IF v_stage = 'picked' AND (
    v_src.status IN ('Packed', 'For Shipping')
    OR (jsonb_typeof(v_src.boxes_config) = 'array' AND jsonb_array_length(v_src.boxes_config) > 0)
    OR v_src.packed_at IS NOT NULL
    OR COALESCE(v_src.shipping_verified, false)
  ) THEN
    v_reverted_from_packed := true;
  END IF;

  -- ---------- 2. Selected pieces ----------
  -- (jsonb maps, not temp tables: the function runs on pooled connections)
  SELECT COALESCE(jsonb_object_agg(item_id, qty), '{}'::jsonb) INTO v_sel
  FROM (
    SELECT e->>'order_item_id' AS item_id, SUM(FLOOR((e->>'quantity')::numeric))::integer AS qty
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) e
    WHERE COALESCE((e->>'quantity')::numeric, 0) >= 1
    GROUP BY 1
  ) x;

  SELECT COUNT(*) INTO v_bad_ids
  FROM jsonb_object_keys(v_sel) k
  LEFT JOIN public.order_items i ON i.id::text = k AND i.order_id = v_src.id
  WHERE i.id IS NULL;
  IF v_bad_ids > 0 THEN
    RAISE EXCEPTION 'Some selected items are no longer on order #%. Reload the order and try again.', v_src_short;
  END IF;

  SELECT COALESCE(jsonb_object_agg(product_id, qty), '{}'::jsonb) INTO v_moved_by_product
  FROM (
    SELECT i.product_id::text AS product_id, SUM((v_sel->>i.id::text)::integer)::integer AS qty
    FROM public.order_items i
    WHERE i.order_id = v_src.id AND i.product_id IS NOT NULL AND v_sel ? i.id::text
    GROUP BY 1
  ) x;

  FOR v_line IN
    SELECT i.*, COALESCE((v_sel->>i.id::text)::integer, 0) AS move_qty
    FROM public.order_items i WHERE i.order_id = v_src.id
  LOOP
    IF v_line.move_qty > COALESCE(v_line.quantity, 0) THEN
      RAISE EXCEPTION 'Only % of "%" are on the order.', COALESCE(v_line.quantity, 0), v_line.product_name;
    END IF;
    v_moved_pieces := v_moved_pieces + v_line.move_qty;
    v_remaining_pieces := v_remaining_pieces + (COALESCE(v_line.quantity, 0) - v_line.move_qty);
    v_new_sub := v_new_sub + COALESCE(v_line.selling_price_at_sale, 0) * v_line.move_qty;
    v_new_disc := v_new_disc + COALESCE(v_line.discount, 0) * v_line.move_qty;
    v_rem_sub := v_rem_sub + COALESCE(v_line.selling_price_at_sale, 0) * (COALESCE(v_line.quantity, 0) - v_line.move_qty);
    v_rem_disc := v_rem_disc + COALESCE(v_line.discount, 0) * (COALESCE(v_line.quantity, 0) - v_line.move_qty);
  END LOOP;

  IF v_moved_pieces = 0 THEN
    RAISE EXCEPTION 'Pick at least 1 item to move to the new order.';
  END IF;
  IF v_remaining_pieces = 0 THEN
    RAISE EXCEPTION 'At least 1 item must stay on #%. To move everything, edit the order instead.', v_src_short;
  END IF;
  -- Totals are rebuilt from per-item discounts: a discount on the whole order would be lost.
  IF ABS(COALESCE(v_src.total_discount, 0) - (v_new_disc + v_rem_disc)) > 0.5 THEN
    RAISE EXCEPTION 'Order #% has a ₱% discount on the whole order (not on its items), so it can''t be split without losing it. Ask the owners.',
      v_src_short, ROUND(COALESCE(v_src.total_discount, 0) - (v_new_disc + v_rem_disc), 2);
  END IF;

  -- ---------- 3. Money ----------
  v_sf := COALESCE(v_src.shipping_fee, 0);
  v_credit_gap := ROUND(
    COALESCE(v_src.subtotal, 0) - COALESCE(v_src.total_discount, 0) + COALESCE(v_src.insurance_fee, 0)
    + v_sf - COALESCE(v_src.total_amount, 0), 2);
  IF v_credit_gap < 0.01 THEN v_credit_gap := 0; END IF;

  v_new_sub := ROUND(v_new_sub, 2);
  v_new_disc := ROUND(v_new_disc, 2);
  v_new_ins := CASE WHEN p_include_insurance THEN ROUND(GREATEST(0, v_new_sub - v_new_disc) * 0.01, 2) ELSE 0 END;
  v_new_total := ROUND(GREATEST(0, v_new_sub - v_new_disc) + v_new_ins, 2);

  v_rem_sub := ROUND(v_rem_sub, 2);
  v_rem_disc := ROUND(v_rem_disc, 2);
  v_rem_ins := CASE WHEN COALESCE(v_src.insurance_fee, 0) > 0
                    THEN ROUND(GREATEST(0, v_rem_sub - v_rem_disc) * 0.01, 2) ELSE 0 END;
  v_rem_total := ROUND(GREATEST(0, v_rem_sub - v_rem_disc) + v_rem_ins + v_sf - v_credit_gap, 2);
  IF v_rem_total < 0 THEN
    RAISE EXCEPTION 'Store credit of ₱% was used on #% when it was made, more than what would stay on it. Move fewer items.',
      v_credit_gap, v_src_short;
  END IF;

  v_src_paid := ROUND(GREATEST(0, COALESCE(v_src.amount_paid, 0)), 2);

  -- What was paid must be backed by payments (fee payments count: they raise amount_paid).
  -- Otherwise the unbacked part would end up as store credit nobody paid for.
  SELECT ROUND(COALESCE(SUM(amount), 0), 2) INTO v_backed
  FROM public.payments
  WHERE order_id = v_src.id
    AND COALESCE(status, '') <> 'Rejected'
    AND COALESCE(amount, 0) > 0;
  IF v_src_paid > v_backed + 1 THEN
    RAISE EXCEPTION 'Order #% shows ₱% paid but its payments add up to ₱%. Fix the payments first (Payment & Remittance Audit → Unlogged Paid), then split.',
      v_src_short, v_src_paid, v_backed;
  END IF;

  -- Movable = the item part of each payment. A payment that also covered a fee (SF / late
  -- penalty: fee_type + fee_amount, e.g. #467E0D8's ₱2,151 GCash with ₱464.30 SF) keeps the fee
  -- part on the original; only amount - fee_amount can move. Before, such a payment couldn't
  -- move at all, so the paid items went to store credit and the new order looked unpaid.
  SELECT ROUND(COALESCE(SUM(
           CASE WHEN fee_type IS NOT NULL AND COALESCE(fee_amount, 0) <= 0 THEN 0
                ELSE GREATEST(0, amount - COALESCE(fee_amount, 0)) END), 0), 2) INTO v_pool
  FROM public.payments
  WHERE order_id = v_src.id
    AND COALESCE(status, '') <> 'Rejected'
    AND COALESCE(amount, 0) > 0;

  v_max_move := ROUND(LEAST(v_src_paid, v_new_total, v_pool), 2);
  v_min_move := ROUND(LEAST(v_max_move, GREATEST(0, v_src_paid - v_rem_total)), 2);
  v_move := ROUND(COALESCE(p_move_amount, 0), 2);

  IF v_move < 0 OR v_move > v_max_move + 0.009 THEN
    RAISE EXCEPTION 'You can move up to ₱% of the payment.', v_max_move;
  END IF;
  IF v_move < v_min_move - 0.009 THEN
    RAISE EXCEPTION 'Move at least ₱%: what stays on #% only costs ₱%, so the rest of the payment belongs to the new order.',
      v_min_move, v_src_short, v_rem_total;
  END IF;
  v_move := LEAST(v_move, v_max_move);

  v_rem_paid := ROUND(v_src_paid - v_move, 2);
  v_excess := ROUND(GREATEST(0, v_rem_paid - v_rem_total), 2);
  v_rem_paid := ROUND(LEAST(v_rem_paid, v_rem_total), 2);
  v_rem_balance := ROUND(GREATEST(0, v_rem_total - v_rem_paid), 2);
  v_new_balance := ROUND(GREATEST(0, v_new_total - v_move), 2);

  v_sale_type := COALESCE(NULLIF(TRIM(p_payment_method), ''), v_src.payment_method, 'COD');
  IF v_sale_type NOT IN ('COD', 'Lay-away', 'Full Payment', 'Installment') THEN
    RAISE EXCEPTION 'Invalid payment type for the new order: %', v_sale_type;
  END IF;
  -- Installment monthly: the original's monthly is shared by each order's part of the total,
  -- so the number of months stays the same. (The balance can still hold the unpaid half down
  -- payment, e.g. #FB8F4A7: balance ₱3,080.50, ₱510 x 3 months, so balance / months is wrong.)
  v_months := COALESCE(NULLIF(v_src.installment_months, 0), 3);
  v_months_left := CASE WHEN v_src.payment_method = 'Installment' AND COALESCE(v_src.monthly_payment, 0) > 0
                             AND COALESCE(v_src.total_amount, 0) > 0 THEN 1 ELSE 0 END;   -- 1 = share the monthly
  IF v_sale_type = 'Installment' THEN
    IF v_months_left = 1 THEN
      v_new_monthly := ROUND(v_src.monthly_payment * v_new_total / v_src.total_amount, 2);
    ELSE
      -- New installment: half down, the rest monthly (what isn't paid of the second half).
      v_new_monthly := ROUND(LEAST(v_new_balance, v_new_total / 2) / v_months, 2);
    END IF;
  END IF;
  IF v_months_left = 1 THEN
    v_rem_monthly := ROUND(v_src.monthly_payment * v_rem_total / v_src.total_amount, 2);
  ELSE
    v_rem_monthly := v_src.monthly_payment;
  END IF;

  -- ---------- 4. New order ----------
  PERFORM set_config('app.merging_orders', 'true', true);   -- shelf sync off until the end

  INSERT INTO public.orders (
    customer_id, order_date, status, payment_method, installment_months, monthly_payment, next_due_date,
    subtotal, total_discount, insurance_fee, shipping_fee, platform_fees, total_amount, amount_paid, balance_due,
    sales_person_id, sales_person_name, shipping_payment_type, shipping_amount,
    shipping_name, shipping_phone, shipping_address, delivery_instructions, notes, is_printed
  ) VALUES (
    v_src.customer_id,
    v_src.order_date,              -- keeps its place in line (paid first, then oldest)
    'Processing',                  -- set below
    v_sale_type,
    CASE WHEN v_sale_type = 'Installment' THEN v_months ELSE NULL END,
    COALESCE(v_new_monthly, 0),
    CASE WHEN v_sale_type IN ('Installment', 'Lay-away') THEN v_src.next_due_date ELSE NULL END,
    v_new_sub, v_new_disc, v_new_ins, 0, 0, v_new_total, v_move, v_new_balance,
    COALESCE(NULLIF(TRIM(p_sales_person_id), ''), v_src.sales_person_id),
    COALESCE(NULLIF(TRIM(p_sales_person_name), ''), v_src.sales_person_name),
    -- Its SF is ₱0 (the SF stays on the original): never say it's already paid.
    CASE WHEN lower(trim(COALESCE(v_src.shipping_payment_type, ''))) IN ('free shipping', 'paid items, sf only')
         THEN NULL ELSE v_src.shipping_payment_type END,
    v_src.shipping_amount,
    COALESCE(NULLIF(TRIM(p_shipping->>'name'), ''), v_src.shipping_name),
    COALESCE(NULLIF(TRIM(p_shipping->>'phone'), ''), v_src.shipping_phone),
    CASE WHEN jsonb_typeof(p_shipping->'address') = 'object' THEN p_shipping->'address' ELSE v_src.shipping_address END,
    CASE WHEN p_shipping ? 'delivery_instructions' THEN NULLIF(TRIM(p_shipping->>'delivery_instructions'), '')
         ELSE v_src.delivery_instructions END,
    '[Split from #' || v_src_short || ' by ' || v_actor || ']',
    false
  )
  RETURNING id INTO v_new_id;
  v_new_short := upper(left(v_new_id::text, 7));

  -- ---------- 5. Items (discount stays per unit) ----------
  FOR v_line IN
    SELECT i.*, (v_sel->>i.id::text)::integer AS move_qty
    FROM public.order_items i WHERE i.order_id = v_src.id AND v_sel ? i.id::text
  LOOP
    IF v_line.move_qty = COALESCE(v_line.quantity, 0) THEN
      UPDATE public.order_items SET order_id = v_new_id, is_packed = false WHERE id = v_line.id;
    ELSE
      UPDATE public.order_items SET quantity = quantity - v_line.move_qty WHERE id = v_line.id;
      INSERT INTO public.order_items (
        order_id, product_name, quantity, unit_price, product_id, cost_price_at_sale,
        selling_price_at_sale, discount, is_packed, price_type, price_override_reason, price_override_by
      ) VALUES (
        v_new_id, v_line.product_name, v_line.move_qty, v_line.unit_price, v_line.product_id,
        v_line.cost_price_at_sale, v_line.selling_price_at_sale, v_line.discount, false,
        v_line.price_type, v_line.price_override_reason, v_line.price_override_by
      );
    END IF;
  END LOOP;

  IF v_reverted_from_packed THEN
    UPDATE public.order_items SET is_packed = false WHERE order_id = v_src.id AND COALESCE(is_packed, false);
  END IF;

  -- ---------- 6. Missing (OS) pieces move first (any status with open OS reports) ----------
  IF EXISTS (SELECT 1 FROM public.order_issues
              WHERE order_id = v_src.id AND status = 'open' AND product_id IS NOT NULL) THEN
    FOR v_os IN
      SELECT i.product_id,
             MAX(COALESCE(NULLIF(i.out_of_stock_qty, 0), 1))::integer AS os_qty,
             COALESCE((v_moved_by_product->>i.product_id::text)::integer, 0) AS moved_qty
      FROM public.order_issues i
      WHERE i.order_id = v_src.id AND i.status = 'open' AND i.product_id IS NOT NULL
      GROUP BY i.product_id
    LOOP
      v_moved_os := LEAST(v_os.os_qty, v_os.moved_qty);
      CONTINUE WHEN v_moved_os <= 0;
      IF v_moved_os >= v_os.os_qty THEN
        UPDATE public.order_issues
           SET order_id = v_new_id, out_of_stock_qty = v_moved_os, updated_at = now()
         WHERE order_id = v_src.id AND status = 'open' AND product_id = v_os.product_id;
      ELSE
        INSERT INTO public.order_issues (order_id, product_id, status, reported_by_name, out_of_stock_qty, issue_type, po_id)
        SELECT v_new_id, product_id, 'open', reported_by_name, v_moved_os, issue_type, po_id
          FROM public.order_issues
         WHERE order_id = v_src.id AND status = 'open' AND product_id = v_os.product_id
         ORDER BY created_at ASC
         LIMIT 1;
        UPDATE public.order_issues
           SET out_of_stock_qty = v_os.os_qty - v_moved_os, updated_at = now()
         WHERE order_id = v_src.id AND status = 'open' AND product_id = v_os.product_id;
      END IF;
    END LOOP;
  END IF;

  -- ---------- 7. Statuses ----------
  IF v_stage = 'unpicked' THEN
    v_new_status := CASE WHEN v_src.status = 'On-Hold' THEN 'Processing' ELSE v_src.status END;
    v_rem_status := v_src.status;
  ELSE
    SELECT COUNT(*) INTO v_issue_cnt FROM public.order_issues
     WHERE order_id = v_new_id AND status = 'open' AND product_id IS NOT NULL;
    v_new_status := CASE
      WHEN v_issue_cnt > 0 THEN 'Picked (with issue)'
      WHEN v_src.status IN ('Picked', 'Picked (with issue)') THEN 'Picked'
      ELSE 'Photo'
    END;

    SELECT COUNT(*) INTO v_issue_cnt FROM public.order_issues
     WHERE order_id = v_src.id AND status = 'open' AND product_id IS NOT NULL;
    v_rem_status := CASE
      WHEN v_src.status = 'Picked (with issue)' AND v_issue_cnt = 0 THEN 'Picked'
      -- Only orders already at Photo or later go back to Photo; a Picked order with old
      -- packing data hasn't had its photo check yet.
      WHEN v_reverted_from_packed AND v_issue_cnt = 0 AND v_src.status <> 'Picked' THEN 'Photo'
      ELSE v_src.status
    END;
  END IF;

  UPDATE public.orders SET status = v_new_status WHERE id = v_new_id;

  -- ---------- 7b. Bus mark and ship hold (only when asked) ----------
  -- After the status update above: the hold-release trigger clears holds of an order with no
  -- not_for_shipping_reason, so the hold rows and the reason are written last.
  IF COALESCE(p_copy_bus, false) THEN
    SELECT * INTO v_bus FROM public.bus_ship_requests WHERE order_id = v_src.id;
    IF FOUND THEN
      INSERT INTO public.bus_ship_requests (order_id, customer_id, bus_company, destination, note, requested_by_name, requested_at)
      VALUES (v_new_id, v_src.customer_id, v_bus.bus_company, v_bus.destination, v_bus.note, v_actor, now())
      ON CONFLICT (order_id) DO NOTHING;
      v_new_reason := 'BUS SHIPPING: ' || v_bus.bus_company || ' — ' || v_bus.destination;
      v_copied_bus := true;
    END IF;
  END IF;

  IF COALESCE(p_copy_hold, false) THEN
    SELECT * INTO v_hold FROM public.order_ship_holds
     WHERE order_id = v_src.id AND released_at IS NULL
     ORDER BY created_at DESC LIMIT 1;
    IF FOUND THEN
      INSERT INTO public.order_ship_holds (order_id, group_id, kind, ship_via, note, check_on, created_by_name, created_at)
      VALUES (v_new_id, v_hold.group_id, v_hold.kind, v_hold.ship_via, v_hold.note, v_hold.check_on, v_actor, now());
      v_copied_hold := true;
      -- A typed hold reason wins over the bus line (same rule as Mark for bus).
      v_new_reason := COALESCE(NULLIF(TRIM(v_src.not_for_shipping_reason), ''), v_new_reason);
      IF v_hold.group_id IS NOT NULL THEN
        -- "Ships with …" lists every other order of the group, the new one included.
        FOR v_member IN
          SELECT h.order_id, h.ship_via, h.note FROM public.order_ship_holds h
           WHERE h.group_id = v_hold.group_id AND h.released_at IS NULL
        LOOP
          SELECT string_agg('#' || upper(left(h2.order_id::text, 7)), ', ' ORDER BY h2.created_at) INTO v_others
            FROM public.order_ship_holds h2
           WHERE h2.group_id = v_hold.group_id AND h2.released_at IS NULL AND h2.order_id <> v_member.order_id;
          UPDATE public.orders
             SET not_for_shipping_reason = 'Ships with ' || COALESCE(v_others, '')
                   || CASE WHEN v_member.ship_via = 'bus' THEN ' (bus)' ELSE '' END
                   || CASE WHEN COALESCE(TRIM(v_member.note), '') <> '' THEN ': ' || TRIM(v_member.note) ELSE '' END
           WHERE id = v_member.order_id
             AND (v_member.order_id <> v_src.id OR NOT COALESCE(v_src.not_for_shipping_reason, '') ILIKE 'BUS SHIPPING:%');
        END LOOP;
        v_new_reason := NULL;   -- set by the loop above
      END IF;
    END IF;
  END IF;

  IF v_new_reason IS NOT NULL THEN
    UPDATE public.orders SET not_for_shipping_reason = v_new_reason WHERE id = v_new_id;
  END IF;
  IF v_copied_bus THEN
    INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data)
    VALUES (v_new_id, 'Marked for bus shipping', v_actor,
            jsonb_build_object('bus_company', v_bus.bus_company, 'destination', v_bus.destination, 'note', v_bus.note,
                               'via', 'split_order'));
  END IF;

  -- ---------- 8. Shelf picks follow the pieces ----------
  FOR v_tgt IN SELECT product_id, qty FROM public.shelf_order_targets(v_new_id) WHERE qty > 0 LOOP
    SELECT COALESCE(picked_qty, 0) INTO v_src_pick
      FROM public.shelf_stock_order_picks WHERE order_id = v_src.id AND product_id = v_tgt.product_id;
    v_take_pick := LEAST(v_tgt.qty, COALESCE(v_src_pick, 0));
    CONTINUE WHEN v_take_pick <= 0;
    UPDATE public.shelf_stock_order_picks
       SET picked_qty = picked_qty - v_take_pick, updated_at = now()
     WHERE order_id = v_src.id AND product_id = v_tgt.product_id;
    INSERT INTO public.shelf_stock_order_picks (order_id, product_id, picked_qty, updated_at)
    VALUES (v_new_id, v_tgt.product_id, v_take_pick, now())
    ON CONFLICT (order_id, product_id) DO UPDATE
      SET picked_qty = public.shelf_stock_order_picks.picked_qty + excluded.picked_qty, updated_at = now();
  END LOOP;
  DELETE FROM public.shelf_stock_order_picks WHERE order_id = v_src.id AND COALESCE(picked_qty, 0) <= 0;

  -- ---------- 9. Purchase requests for products that left the original completely ----------
  UPDATE public.procurement_request_sources prs
     SET order_id = v_new_id
    FROM public.purchase_order_items poi
   WHERE prs.order_id = v_src.id
     AND poi.id = prs.purchase_order_item_id
     AND v_moved_by_product ? poi.product_id::text
     AND NOT EXISTS (
       SELECT 1 FROM public.order_items oi WHERE oi.order_id = v_src.id AND oi.product_id = poi.product_id
     );

  -- ---------- 10. Payments, newest first ----------
  v_left := v_move;
  FOR v_pay IN
    SELECT p.*,
           CASE WHEN p.fee_type IS NOT NULL AND COALESCE(p.fee_amount, 0) <= 0 THEN 0
                ELSE ROUND(GREATEST(0, p.amount - COALESCE(p.fee_amount, 0)), 2) END AS movable,
           (p.fee_type IS NOT NULL OR COALESCE(p.fee_amount, 0) <> 0) AS has_fee
      FROM public.payments p
     WHERE p.order_id = v_src.id
       AND COALESCE(p.status, '') <> 'Rejected'
       AND COALESCE(p.amount, 0) > 0
     ORDER BY p.payment_date DESC NULLS LAST, p.created_at DESC
  LOOP
    EXIT WHEN v_left <= 0.009;
    CONTINUE WHEN v_pay.movable <= 0.009;
    -- A plain payment that fits moves whole; otherwise it is split (a fee part never moves).
    IF NOT v_pay.has_fee AND v_pay.amount <= v_left + 0.009 THEN
      UPDATE public.payments
         SET order_id = v_new_id,
             notes = trim(both E'\n' from COALESCE(notes, '') || E'\n[Moved from #' || v_src_short || ' (split)]')
       WHERE id = v_pay.id;
      v_left := ROUND(v_left - v_pay.amount, 2);
    ELSE
      v_take := ROUND(LEAST(v_left, v_pay.movable), 2);
      v_transfer := COALESCE(v_pay.transfer_id, gen_random_uuid());
      UPDATE public.payments
         SET amount = ROUND(amount - v_take, 2),
             transfer_id = v_transfer,
             transfer_amount = COALESCE(transfer_amount, v_pay.amount),
             notes = trim(both E'\n' from COALESCE(notes, '') || E'\n[Split: ₱' || v_take || ' moved to #' || v_new_short || ']')
       WHERE id = v_pay.id;
      INSERT INTO public.payments (
        order_id, amount, payment_date, payment_method, notes, proof_url, status, reference_number,
        ocr_amount, transfer_id, transfer_amount, ocr_payment_date, ocr_payment_time,
        receiver_check_status, receiver_matched_account, receiver_detected_value,
        cashier_status, cashier_confirmed_by, cashier_confirmed_by_name, cashier_confirmed_at, cash_turnover_id,
        fee_type, fee_amount
      ) VALUES (
        v_new_id, v_take, v_pay.payment_date, v_pay.payment_method,
        '[Split from #' || v_src_short || ']', v_pay.proof_url, v_pay.status, v_pay.reference_number,
        v_pay.ocr_amount, v_transfer, COALESCE(v_pay.transfer_amount, v_pay.amount),
        v_pay.ocr_payment_date, v_pay.ocr_payment_time,
        v_pay.receiver_check_status, v_pay.receiver_matched_account, v_pay.receiver_detected_value,
        v_pay.cashier_status, v_pay.cashier_confirmed_by, v_pay.cashier_confirmed_by_name,
        v_pay.cashier_confirmed_at, v_pay.cash_turnover_id, NULL, 0
      );
      v_left := ROUND(v_left - v_take, 2);
    END IF;
  END LOOP;
  IF v_left > 0.01 THEN
    RAISE EXCEPTION 'Only ₱% of payments on #% can be moved.', ROUND(v_move - v_left, 2), v_src_short;
  END IF;

  -- ---------- 11. Original order ----------
  UPDATE public.orders
     SET status = v_rem_status,
         subtotal = v_rem_sub,
         total_discount = v_rem_disc,
         insurance_fee = v_rem_ins,
         total_amount = v_rem_total,
         amount_paid = v_rem_paid,
         balance_due = v_rem_balance,
         monthly_payment = COALESCE(v_rem_monthly, monthly_payment),
         boxes_config = CASE WHEN v_reverted_from_packed THEN NULL ELSE boxes_config END,
         package_length = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_length END,
         package_width = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_width END,
         package_height = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_height END,
         package_weight = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_weight END,
         packed_at = CASE WHEN v_reverted_from_packed THEN NULL ELSE packed_at END,
         shipping_verified = CASE WHEN v_reverted_from_packed THEN false ELSE shipping_verified END
   WHERE id = v_src.id;

  IF v_excess > 0.009 AND v_src.customer_id IS NOT NULL THEN
    PERFORM public.adjust_customer_store_credit(
      v_src.customer_id, v_excess, 'overpayment', v_src.id, NULL, v_actor);
  END IF;

  -- ---------- 12. History ----------
  INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data) VALUES
  (v_src.id, 'Order Split', v_actor, jsonb_build_object(
     'via', 'split_order', 'new_order_id', v_new_id, 'moved_pieces', v_moved_pieces,
     'moved_payment', v_move, 'previous_status', v_src.status, 'new_status', v_rem_status,
     'previous_total', v_src.total_amount, 'total_amount', v_rem_total,
     'previous_amount_paid', v_src.amount_paid, 'amount_paid', v_rem_paid,
     'store_credit_added', v_excess, 'reverted_from_packed', v_reverted_from_packed,
     'copied_bus', v_copied_bus, 'copied_hold', v_copied_hold,
     'summary', 'Split ' || v_moved_pieces || ' pc(s) to #' || v_new_short
       || CASE WHEN v_move > 0 THEN ' with ₱' || v_move || ' of the payment' ELSE '' END)),
  (v_new_id, 'Order Split', v_actor, jsonb_build_object(
     'via', 'split_order', 'source_order_id', v_src.id, 'moved_pieces', v_moved_pieces,
     'moved_payment', v_move, 'new_status', v_new_status, 'total_amount', v_new_total,
     'summary', 'Split from #' || v_src_short || ' (' || v_moved_pieces || ' pc(s))'));

  -- ---------- 13. Shelf sync back on; reconcile both ----------
  PERFORM set_config('app.merging_orders', 'false', true);
  PERFORM public.sync_order_shelf_picks(v_src.id, 'split');
  PERFORM public.sync_order_shelf_picks(v_new_id, 'split');

  RETURN jsonb_build_object(
    'sourceOrderId', v_src.id,
    'sourceShortCode', v_src_short,
    'sourceStatus', v_rem_status,
    'sourceOrderTotal', v_rem_total,
    'sourceOrderBalanceDue', v_rem_balance,
    'newOrderId', v_new_id,
    'newShortCode', v_new_short,
    'newStatus', v_new_status,
    'newOrderTotal', v_new_total,
    'newOrderBalanceDue', v_new_balance,
    'movedPieceCount', v_moved_pieces,
    'movedPaymentAmount', v_move,
    'storeCreditAdded', v_excess,
    'revertedFromPacked', v_reverted_from_packed,
    'wasPrinted', COALESCE(v_src.is_printed, false),
    'stage', v_stage,
    'copiedBus', v_copied_bus,
    'copiedHold', v_copied_hold
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.split_order(uuid, jsonb, boolean, numeric, text, jsonb, text, text, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.split_order(uuid, jsonb, boolean, numeric, text, jsonb, text, text, text, boolean, boolean) TO service_role;
